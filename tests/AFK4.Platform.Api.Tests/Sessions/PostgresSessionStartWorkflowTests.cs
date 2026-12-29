using System.Runtime.CompilerServices;
using AFK4.Platform.Api.Data;
using AFK4.Platform.Api.Sessions;
using AFK4.Platform.Api.Platform.Entitlements;
using AFK4.Shared.Contracts.Billing;
using AFK4.Shared.Contracts.Sessions;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Diagnostics;
using Npgsql;

namespace AFK4.Platform.Api.Tests.Sessions;

public sealed class PostgresSessionStartWorkflowTests
{
    [PostgresSessionFact]
    public async Task StartFailureAfterDependencySave_RollsBackEveryEffectAndNotifiesNobody()
    {
        await using var database = await SessionStartPostgresFixture.CreateAsync(
            Environment.GetEnvironmentVariable(PostgresSessionFactAttribute.EnvironmentVariable)!);
        await database.SeedAsync();
        await using var db = database.CreateDbContext();
        var dispatcher = new SavingCommandDispatchService(db);
        var billing = new TrackingSessionBillingService(db, database.OrganizationId, database.BranchId);
        var lifecycle = new RecordingLifecycleNotifier();
        var timeProvider = new FixedTimeProvider(database.Now);
        var innerWorkflow = new EfSessionStartWorkflow(
            db,
            dispatcher,
            new FakeSessionLeaseSigner(),
            timeProvider,
            billing,
            lifecycle,
            new EfPlanLimitGuard(db));
        var failingWorkflow = new FailAfterStageWorkflow(innerWorkflow, db);
        var service = new EfSessionCommandService(
            db,
            dispatcher,
            new FakeSessionLeaseSigner(),
            timeProvider,
            billing,
            lifecycle,
            failingWorkflow);
        var request = new StartGuestSessionRequest(
            database.OrganizationId,
            database.SeatId,
            TariffRuleVersionId: "postgres-rollback",
            IdempotencyKey: "postgres-start-rollback",
            DurationMode: SessionDurationModes.Fixed,
            DurationMinutes: 60,
            PlayerAccountId: database.PlayerAccountId,
            BillingMode: BillingModeNames.PrepaidWallet);

        var exception = await Assert.ThrowsAsync<ForcedStageFailureException>(() =>
            service.StartGuestSessionAsync(
                database.BranchId,
                database.StaffUserId,
                request,
                SessionOriginNames.Operator,
                CancellationToken.None));

        Assert.Equal("forced failure after dependency save", exception.Message);
        Assert.True(failingWorkflow.DependencySaveObserved);
        Assert.Empty(dispatcher.Notifications);
        Assert.Empty(lifecycle.Events);

        await using var verification = database.CreateDbContext();
        Assert.Empty(await verification.Sessions.AsNoTracking().ToListAsync());
        Assert.Empty(await verification.SessionLeases.AsNoTracking().ToListAsync());
        Assert.Empty(await verification.SessionEvents.AsNoTracking().ToListAsync());
        Assert.Empty(await verification.LedgerEntries.AsNoTracking().ToListAsync());
        Assert.Empty(await verification.DeviceCommands.AsNoTracking().ToListAsync());
        Assert.Empty(await verification.SessionCommandIdempotency.AsNoTracking().ToListAsync());
    }

    // Аудит 12.2026: повтор старта с тем же ключом, пришедший одновременно с первым, ловил уникальный
    // индекс «место занято» и отвечал 409, хотя первый запрос только что записал именно этот результат.
    [PostgresSessionFact]
    public async Task ParallelStartsWithTheSameKey_AnswerWithTheSameSession_NotSeatOccupied()
    {
        await using var database = await SessionStartPostgresFixture.CreateAsync(
            Environment.GetEnvironmentVariable(PostgresSessionFactAttribute.EnvironmentVariable)!);
        await database.SeedAsync();
        var request = new StartGuestSessionRequest(
            database.OrganizationId,
            database.SeatId,
            TariffRuleVersionId: "postgres-same-key",
            IdempotencyKey: "postgres-start-same-key",
            DurationMode: SessionDurationModes.Fixed,
            DurationMinutes: 60,
            PlayerAccountId: database.PlayerAccountId,
            BillingMode: BillingModeNames.PrepaidWallet);

        var results = await Task.WhenAll(Enumerable.Range(0, 4).Select(async _ =>
        {
            await using var db = database.CreateDbContext();
            var dispatcher = new SavingCommandDispatchService(db);
            var billing = new TrackingSessionBillingService(db, database.OrganizationId, database.BranchId);
            var lifecycle = new RecordingLifecycleNotifier();
            var timeProvider = new FixedTimeProvider(database.Now);
            var workflow = new EfSessionStartWorkflow(
                db, dispatcher, new FakeSessionLeaseSigner(), timeProvider, billing, lifecycle, new EfPlanLimitGuard(db));
            var service = new EfSessionCommandService(
                db, dispatcher, new FakeSessionLeaseSigner(), timeProvider, billing, lifecycle, workflow);
            return await service.StartGuestSessionAsync(
                database.BranchId, database.StaffUserId, request, SessionOriginNames.Operator, CancellationToken.None);
        }));

        Assert.All(results, result => Assert.True(result.Succeeded, result.Code ?? result.Error));
        Assert.Single(results.Select(result => result.Response!.Session.SessionId).Distinct());
        await using var verification = database.CreateDbContext();
        Assert.Single(await verification.Sessions.AsNoTracking().ToListAsync());
    }

    // Тот же повтор, но первый запрос записался после проверки ключа и до транзакции повтора: предпроверка
    // видит занятое место без всякого исключения. Соперник запускается ровно в этом промежутке.
    [PostgresSessionFact]
    public async Task RepeatedStart_WhenFirstCommitsJustBeforeItsTransaction_AnswersWithTheSameSession()
    {
        await using var database = await SessionStartPostgresFixture.CreateAsync(
            Environment.GetEnvironmentVariable(PostgresSessionFactAttribute.EnvironmentVariable)!);
        await database.SeedAsync();
        var request = new StartGuestSessionRequest(
            database.OrganizationId,
            database.SeatId,
            TariffRuleVersionId: "postgres-same-key",
            IdempotencyKey: "postgres-start-late-repeat",
            DurationMode: SessionDurationModes.Fixed,
            DurationMinutes: 60,
            PlayerAccountId: database.PlayerAccountId,
            BillingMode: BillingModeNames.PrepaidWallet);

        async Task<SessionCommandServiceResult> StartAsync(StartGuestSessionRequest start, Func<Task>? beforeStage)
        {
            await using var db = database.CreateDbContext();
            var dispatcher = new SavingCommandDispatchService(db);
            var billing = new TrackingSessionBillingService(db, database.OrganizationId, database.BranchId);
            var lifecycle = new RecordingLifecycleNotifier();
            var timeProvider = new FixedTimeProvider(database.Now);
            ISessionStartWorkflow workflow = new EfSessionStartWorkflow(
                db, dispatcher, new FakeSessionLeaseSigner(), timeProvider, billing, lifecycle, new EfPlanLimitGuard(db));
            if (beforeStage is not null)
            {
                workflow = new RunBeforeStageWorkflow(workflow, beforeStage);
            }

            var service = new EfSessionCommandService(
                db, dispatcher, new FakeSessionLeaseSigner(), timeProvider, billing, lifecycle, workflow);
            return await service.StartGuestSessionAsync(
                database.BranchId, database.StaffUserId, start, SessionOriginNames.Operator, CancellationToken.None);
        }

        SessionCommandServiceResult? first = null;
        var repeat = await StartAsync(request, async () => first = await StartAsync(request, null));

        Assert.True(first!.Succeeded, first.Code ?? first.Error);
        Assert.True(repeat.Succeeded, repeat.Code ?? repeat.Error);
        Assert.Equal(first.Response!.Session.SessionId, repeat.Response!.Session.SessionId);

        // Чужой ключ на занятое место по-прежнему получает честный отказ.
        var other = await StartAsync(request with { IdempotencyKey = "postgres-start-other-key" }, null);
        Assert.Equal(SessionErrorCodeNames.SeatOccupied, other.Code);
        await using var verification = database.CreateDbContext();
        Assert.Single(await verification.Sessions.AsNoTracking().ToListAsync());
    }

    private sealed class RunBeforeStageWorkflow(ISessionStartWorkflow inner, Func<Task> beforeStage) : ISessionStartWorkflow
    {
        public async Task<SessionStartStage> StageAsync(
            Guid branchId,
            Guid actorStaffUserId,
            StartGuestSessionRequest request,
            bool actorCanApproveComp,
            string origin,
            CancellationToken cancellationToken)
        {
            await beforeStage();
            return await inner.StageAsync(branchId, actorStaffUserId, request, actorCanApproveComp, origin, cancellationToken);
        }

        public Task NotifyCommittedAsync(SessionStartStage stage, CancellationToken cancellationToken) =>
            inner.NotifyCommittedAsync(stage, cancellationToken);
    }

    private sealed class FailAfterStageWorkflow(
        ISessionStartWorkflow inner,
        PlatformDbContext db) : ISessionStartWorkflow
    {
        public bool DependencySaveObserved { get; private set; }

        public async Task<SessionStartStage> StageAsync(
            Guid branchId,
            Guid actorStaffUserId,
            StartGuestSessionRequest request,
            bool actorCanApproveComp,
            string origin,
            CancellationToken cancellationToken)
        {
            var stage = await inner.StageAsync(
                branchId,
                actorStaffUserId,
                request,
                actorCanApproveComp,
                origin,
                cancellationToken);
            DependencySaveObserved = stage.Result.Succeeded &&
                await db.Sessions.AsNoTracking().AnyAsync(cancellationToken) &&
                await db.SessionLeases.AsNoTracking().AnyAsync(cancellationToken) &&
                await db.SessionEvents.AsNoTracking().AnyAsync(cancellationToken) &&
                await db.LedgerEntries.AsNoTracking().AnyAsync(cancellationToken) &&
                await db.DeviceCommands.AsNoTracking().AnyAsync(cancellationToken);
            throw new ForcedStageFailureException();
        }

        public Task NotifyCommittedAsync(SessionStartStage stage, CancellationToken cancellationToken) =>
            inner.NotifyCommittedAsync(stage, cancellationToken);
    }

    private sealed class ForcedStageFailureException()
        : InvalidOperationException("forced failure after dependency save");

}

public sealed class PostgresSessionFactAttribute : FactAttribute
{
    public const string EnvironmentVariable = "AFK4_RESERVATION_POSTGRES_TEST_CONNECTION_STRING";

    public PostgresSessionFactAttribute(
        [CallerFilePath] string? sourceFilePath = null,
        [CallerLineNumber] int sourceLineNumber = -1)
        : base(sourceFilePath, sourceLineNumber)
    {
        var connectionString = Environment.GetEnvironmentVariable(EnvironmentVariable);
        if (string.IsNullOrWhiteSpace(connectionString) || !IsTestDatabase(connectionString))
        {
            Skip = $"Set {EnvironmentVariable} to a PostgreSQL database whose name ends with _test.";
        }
    }

    private static bool IsTestDatabase(string connectionString)
    {
        try
        {
            return new NpgsqlConnectionStringBuilder(connectionString).Database?
                .EndsWith("_test", StringComparison.OrdinalIgnoreCase) == true;
        }
        catch (ArgumentException)
        {
            return false;
        }
    }
}

internal sealed class SessionStartPostgresFixture : IAsyncDisposable
{
    private readonly string connectionString;
    private readonly string schemaName;

    private SessionStartPostgresFixture(string connectionString, string schemaName)
    {
        this.connectionString = connectionString;
        this.schemaName = schemaName;
    }

    public Guid OrganizationId { get; } = Guid.Parse("71111111-1111-4111-8111-111111111111");
    public Guid BranchId { get; } = Guid.Parse("72222222-2222-4222-8222-222222222222");
    public Guid ZoneId { get; } = Guid.Parse("73333333-3333-4333-8333-333333333333");
    public Guid SeatId { get; } = Guid.Parse("74444444-4444-4444-8444-444444444444");
    public Guid DeviceId { get; } = Guid.Parse("75555555-5555-4555-8555-555555555555");
    public Guid PlayerAccountId { get; } = Guid.Parse("76666666-6666-4666-8666-666666666666");
    public Guid StaffUserId { get; } = Guid.Parse("77777777-7777-4777-8777-777777777777");
    public DateTimeOffset Now { get; } = DateTimeOffset.Parse("2026-07-14T14:00:00Z");

    public static async Task<SessionStartPostgresFixture> CreateAsync(string connectionString)
    {
        var builder = new NpgsqlConnectionStringBuilder(connectionString);
        if (builder.Database?.EndsWith("_test", StringComparison.OrdinalIgnoreCase) != true)
        {
            throw new InvalidOperationException("Session PostgreSQL tests require a database name ending in _test.");
        }

        var schemaName = $"session_start_{Guid.NewGuid():N}";
        await using (var connection = new NpgsqlConnection(builder.ConnectionString))
        {
            await connection.OpenAsync();
            await using var command = connection.CreateCommand();
            command.CommandText = $"CREATE SCHEMA \"{schemaName}\"";
            await command.ExecuteNonQueryAsync();
        }

        builder.SearchPath = schemaName;
        var fixture = new SessionStartPostgresFixture(builder.ConnectionString, schemaName);
        try
        {
            await using var db = fixture.CreateDbContext();
            await db.Database.MigrateAsync();
            return fixture;
        }
        catch
        {
            await fixture.DisposeAsync();
            throw;
        }
    }

    /// <summary>Для тестов маршрутов, которым нужен настоящий Postgres под всем приложением.</summary>
    public string ConnectionString => connectionString;

    public PlatformDbContext CreateDbContext(params IInterceptor[] interceptors)
    {
        var builder = new DbContextOptionsBuilder<PlatformDbContext>()
            .UseNpgsql(connectionString);
        if (interceptors.Length > 0)
        {
            builder.AddInterceptors(interceptors);
        }

        return new PlatformDbContext(builder.Options);
    }

    public async Task SeedAsync()
    {
        await using var db = CreateDbContext();
        db.Organizations.Add(new OrganizationEntity
        {
            OrganizationId = OrganizationId,
            Slug = "postgres-session-start",
            Name = "PostgreSQL Session Start",
            CreatedAtUtc = Now,
            UpdatedAtUtc = Now
        });
        db.Branches.Add(new BranchEntity
        {
            BranchId = BranchId,
            OrganizationId = OrganizationId,
            Slug = "central",
            Name = "Central",
            CreatedAtUtc = Now
        });
        db.Zones.Add(new ZoneEntity
        {
            ZoneId = ZoneId,
            OrganizationId = OrganizationId,
            BranchId = BranchId,
            Name = "Main Hall",
            SortOrder = 1,
            CreatedAtUtc = Now
        });
        db.Seats.Add(new SeatEntity
        {
            SeatId = SeatId,
            OrganizationId = OrganizationId,
            BranchId = BranchId,
            ZoneId = ZoneId,
            Name = "PC-001",
            SortOrder = 1,
            CreatedAtUtc = Now
        });
        db.Devices.Add(new DeviceEntity
        {
            DeviceId = DeviceId,
            OrganizationId = OrganizationId,
            BranchId = BranchId,
            MachineName = "PC-001",
            DisplayName = "PC-001",
            EnrolledAtUtc = Now,
            IsOnline = true,
            IsLocked = true
        });
        db.DeviceSeatAssignments.Add(new DeviceSeatAssignmentEntity
        {
            DeviceSeatAssignmentId = Guid.NewGuid(),
            OrganizationId = OrganizationId,
            BranchId = BranchId,
            SeatId = SeatId,
            DeviceId = DeviceId,
            AttachedAtUtc = Now
        });
        db.PlayerAccounts.Add(new PlayerAccountEntity
        {
            PlayerAccountId = PlayerAccountId,
            OrganizationId = OrganizationId,
            HomeBranchId = BranchId,
            DisplayName = "Rollback Player",
            IsActive = true,
            CreatedAtUtc = Now
        });
        await db.SaveChangesAsync();
    }

    public async ValueTask DisposeAsync()
    {
        var builder = new NpgsqlConnectionStringBuilder(connectionString) { SearchPath = null };
        await using var connection = new NpgsqlConnection(builder.ConnectionString);
        await connection.OpenAsync();
        await using var command = connection.CreateCommand();
        command.CommandText = $"DROP SCHEMA IF EXISTS \"{schemaName}\" CASCADE";
        await command.ExecuteNonQueryAsync();
    }
}
