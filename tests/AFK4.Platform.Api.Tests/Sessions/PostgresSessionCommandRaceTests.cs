using AFK4.Platform.Api.Data;
using AFK4.Platform.Api.Devices;
using AFK4.Platform.Api.Diagnostics;
using AFK4.Platform.Api.Platform.Entitlements;
using AFK4.Platform.Api.Platform.Health;
using AFK4.Platform.Api.Sessions;
using AFK4.Shared.Contracts.Billing;
using AFK4.Shared.Contracts.Sessions;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging.Abstractions;
using Microsoft.Extensions.Options;

namespace AFK4.Platform.Api.Tests.Sessions;

public sealed class PostgresSessionCommandRaceTests
{
    // Двойное нажатие: раньше один запрос получал 200, остальные — «ошибка сервера» (40001, 23505).
    [PostgresSessionFact]
    public async Task ParallelCommandsWithTheSameKey_AllAnswerWithTheRecordedResult()
    {
        await using var database = await CreateAsync();
        var session = (await RunAsync(database, service => service.StartGuestSessionAsync(
            database.BranchId, database.StaffUserId,
            new StartGuestSessionRequest(
                database.OrganizationId, database.SeatId, "race", "race-start", SessionDurationModes.Fixed, 60,
                database.PlayerAccountId, BillingModeNames.PrepaidWallet),
            SessionOriginNames.Operator, CancellationToken.None))).Response!.Session;
        var id = session.SessionId;
        var staff = database.StaffUserId;

        await RaceAsync(database, "extend", service => service.ExtendSessionAsync(
            id, staff, new ExtendSessionRequest(15, "race", "race-extend", ExpectedVersion: 1), CancellationToken.None));
        await RaceAsync(database, "pause", service => service.PauseSessionAsync(
            id, staff, new PauseSessionRequest("r", "race-pause", 2), CancellationToken.None));
        await RaceAsync(database, "resume", service => service.ResumeSessionAsync(
            id, staff, new ResumeSessionRequest("r", "race-resume", 3), CancellationToken.None));
        await RaceAsync(database, "end", service => service.EndSessionAsync(
            id, staff, new EndSessionRequest("r", "race-end", ExpectedVersion: 4), CancellationToken.None));

        await using var verification = database.CreateDbContext();
        Assert.Equal(5, (await verification.Sessions.AsNoTracking().SingleAsync()).Version);
    }

    // Местное время с поясом — тот же момент: раньше Npgsql отказывался его писать и читать по нему.
    [PostgresSessionFact]
    public async Task DatesWithAnOffset_AreStoredAndSearchedAsTheSameMoment()
    {
        await using var database = await CreateAsync();
        var local = database.Now.ToOffset(TimeSpan.FromHours(5));
        await using var db = database.CreateDbContext();

        Assert.Equal(1, await db.Organizations.CountAsync(organization =>
            organization.CreatedAtUtc >= local.AddMinutes(-1) && organization.CreatedAtUtc <= local.AddMinutes(1)));
        (await db.Seats.SingleAsync()).CreatedAtUtc = local;
        await db.SaveChangesAsync();
    }

    [PostgresSessionFact]
    public async Task TooLongName_IsRefusedByName_BeforeTheDatabase()
    {
        await using var database = await CreateAsync();
        await using var db = database.CreateDbContext();
        (await db.Zones.SingleAsync()).Name = new string('я', 121);

        var refusal = await Assert.ThrowsAsync<FieldTooLongException>(() => db.SaveChangesAsync());

        Assert.Equal(("Name", 120), (refusal.Field, refusal.MaxLength));
    }

    [PostgresSessionFact]
    public async Task HealthWatch_DeletesIdempotencyRowsOnlyLongAfterTheyExpired()
    {
        await using var database = await CreateAsync();
        var now = DateTimeOffset.UtcNow;
        await using (var db = database.CreateDbContext())
        {
            foreach (var (operation, expired) in new[] { ("old", now.AddDays(-31)), ("recent", now.AddDays(-2)) })
            {
                db.SessionCommandIdempotency.Add(new SessionCommandIdempotencyEntity
                {
                    SessionCommandIdempotencyId = Guid.NewGuid(), OrganizationId = database.OrganizationId,
                    BranchId = database.BranchId, Operation = operation, IdempotencyKeyHash = operation,
                    RequestHash = "h", ResponseJson = "{}", CreatedAtUtc = expired.AddDays(-1), ExpiresAtUtc = expired
                });
            }

            await db.SaveChangesAsync();
        }

        await using var services = new ServiceCollection().BuildServiceProvider();
        var job = new PlatformHealthWatchJob(
            services, TimeProvider.System, Options.Create(new PlatformHealthOptions()), null!,
            new ServerErrorCounter(TimeProvider.System), NullLogger<PlatformHealthWatchJob>.Instance);
        await using (var db = database.CreateDbContext())
        {
            await job.PruneServiceRowsAsync(db, now, CancellationToken.None);
        }

        await using var verification = database.CreateDbContext();
        Assert.Equal("recent", (await verification.SessionCommandIdempotency.AsNoTracking().SingleAsync()).Operation);
    }

    private static async Task<SessionStartPostgresFixture> CreateAsync()
    {
        var database = await SessionStartPostgresFixture.CreateAsync(
            Environment.GetEnvironmentVariable(PostgresSessionFactAttribute.EnvironmentVariable)!);
        await database.SeedAsync();
        return database;
    }

    private static async Task RaceAsync(
        SessionStartPostgresFixture database, string name, Func<EfSessionCommandService, Task<SessionCommandServiceResult>> command)
    {
        var results = await Task.WhenAll(Enumerable.Range(0, 6).Select(_ => Task.Run(() => RunAsync(database, command))));

        Assert.All(results, result => Assert.True(result.Succeeded, $"{name}: {result.Code ?? result.Error}"));
        Assert.Single(results.Select(result => result.Response!.Session.Version).Distinct());
    }

    private static async Task<SessionCommandServiceResult> RunAsync(
        SessionStartPostgresFixture database, Func<EfSessionCommandService, Task<SessionCommandServiceResult>> command)
    {
        await using var db = database.CreateDbContext();
        var dispatcher = new SavingCommandDispatchService(db);
        var billing = new TrackingSessionBillingService(db, database.OrganizationId, database.BranchId);
        var lifecycle = new RecordingLifecycleNotifier();
        var time = new FixedTimeProvider(database.Now);
        var workflow = new EfSessionStartWorkflow(
            db, dispatcher, new FakeSessionLeaseSigner(), time, billing, lifecycle, new EfPlanLimitGuard(db));
        return await command(new EfSessionCommandService(
            db, dispatcher, new FakeSessionLeaseSigner(), time, billing, lifecycle, workflow));
    }
}
