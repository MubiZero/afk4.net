using AFK4.Platform.Api.Data;
using AFK4.Platform.Api.Devices;
using AFK4.Platform.Api.Sessions;
using AFK4.Platform.Api.Tests.Sessions;
using AFK4.Shared.Contracts.Devices;
using AFK4.Shared.Contracts.Sessions;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Logging.Abstractions;

namespace AFK4.Platform.Api.Tests.Devices;

/// <summary>Свет дали — все ПК включаются разом: время возвращается каждому, а не тому, кто успел первым.</summary>
public sealed class PowerOutagePostgresTests
{
    private const int PcCount = 8;

    [PostgresSessionFact]
    public async Task WhenEveryPcReportsAtOnce_EveryGuestGetsTheDowntimeBack_Once()
    {
        await using var database = await SessionStartPostgresFixture.CreateAsync(
            Environment.GetEnvironmentVariable(PostgresSessionFactAttribute.EnvironmentVariable)!);
        await database.SeedAsync();
        var now = DateTimeOffset.FromUnixTimeSeconds(DateTimeOffset.UtcNow.ToUnixTimeSeconds());
        var outage = now.AddMinutes(-11);
        var pcs = await SeedSessionsAsync(database, outage);

        for (var round = 0; round < 2; round++)
        {
            await Task.WhenAll(pcs.Select(pc => Task.Run(() => ReportAsync(database, pc.DeviceId, outage, uptimeSeconds: 45 + round))));
        }

        await using var db = database.CreateDbContext();
        var sessions = await db.Sessions.AsNoTracking().ToListAsync();
        Assert.All(sessions, session => Assert.InRange(
            session.EndsAtUtc!.Value - outage.AddMinutes(60), TimeSpan.FromMinutes(10), TimeSpan.FromMinutes(11)));
        var losses = await db.DevicePowerLosses.AsNoTracking().ToListAsync();
        Assert.Equal(PcCount, losses.Count);
        Assert.All(losses, loss => Assert.True(loss.Compensated && loss.ReturnedMinutes > 0));
        Assert.Equal(PcCount, await db.DeviceCommands.CountAsync(command => command.Type == DeviceCommandTypeNames.Unlock));
    }

    // Возврат не прошёл (сервер перезапустили, база отказала) — запись не помечена, и фоновый проход добирает её.
    [PostgresSessionFact]
    public async Task ALossLeftUnreturned_IsPickedUpByTheSweep()
    {
        await using var database = await SessionStartPostgresFixture.CreateAsync(
            Environment.GetEnvironmentVariable(PostgresSessionFactAttribute.EnvironmentVariable)!);
        await database.SeedAsync();
        var now = DateTimeOffset.FromUnixTimeSeconds(DateTimeOffset.UtcNow.ToUnixTimeSeconds());
        var outage = now.AddMinutes(-11);
        var pcs = await SeedSessionsAsync(database, outage);
        await using (var db = database.CreateDbContext())
        {
            db.DevicePowerLosses.AddRange(pcs.Take(2).Select(pc => new DevicePowerLossEntity
            {
                DevicePowerLossId = Guid.NewGuid(), OrganizationId = database.OrganizationId, BranchId = database.BranchId,
                DeviceId = pc.DeviceId, FromUtc = outage, ToUtc = outage.AddMinutes(10), ReportedAtUtc = now
            }));
            await db.SaveChangesAsync();
        }

        await using (var db = database.CreateDbContext())
        {
            await PowerOutageFor(db).SweepAsync(CancellationToken.None);
        }

        await using var check = database.CreateDbContext();
        Assert.Equal(2, await check.Sessions.CountAsync(session => session.EndsAtUtc == outage.AddMinutes(70)));
        Assert.True(await check.DevicePowerLosses.AllAsync(loss => loss.Compensated));
    }

    private static PowerOutage PowerOutageFor(PlatformDbContext db)
    {
        var dispatcher = new SavingCommandDispatchService(db);
        var sessions = new EfSessionCommandService(
            db, dispatcher, new FakeSessionLeaseSigner(), TimeProvider.System,
            new TrackingSessionBillingService(db, Guid.Empty, Guid.Empty), new RecordingLifecycleNotifier(), null!);
        return new PowerOutage(db, sessions, TimeProvider.System, NullLogger<PowerOutage>.Instance);
    }

    private static async Task ReportAsync(SessionStartPostgresFixture database, Guid deviceId, DateTimeOffset outage, long uptimeSeconds)
    {
        await using var db = database.CreateDbContext();
        var device = await db.Devices.SingleAsync(row => row.DeviceId == deviceId);
        await PowerOutageFor(db).RecordAsync(device, new DeviceHeartbeatRequest(
            database.OrganizationId, database.BranchId, deviceId, device.MachineName, "0.1.0", "0.1.0",
            DateTimeOffset.UtcNow, IsLocked: true, ActiveSessionId: null, ActiveSessionLeaseExpiresAtUtc: null, ActiveSessionLeaseSequence: null,
            PowerLostFromUtc: outage, UptimeSeconds: uptimeSeconds), CancellationToken.None);
    }

    private static async Task<IReadOnlyList<(Guid DeviceId, Guid SessionId)>> SeedSessionsAsync(
        SessionStartPostgresFixture database, DateTimeOffset outage)
    {
        await using var db = database.CreateDbContext();
        var pcs = new List<(Guid, Guid)>();
        for (var index = 1; index <= PcCount; index++)
        {
            var (deviceId, seatId, sessionId) = (Guid.NewGuid(), Guid.NewGuid(), Guid.NewGuid());
            db.Seats.Add(new SeatEntity
            {
                SeatId = seatId, OrganizationId = database.OrganizationId, BranchId = database.BranchId, ZoneId = database.ZoneId,
                Name = $"VIP-{index}", SortOrder = 10 + index, CreatedAtUtc = outage
            });
            db.Devices.Add(new DeviceEntity
            {
                DeviceId = deviceId, OrganizationId = database.OrganizationId, BranchId = database.BranchId,
                MachineName = $"VIP-{index}", DisplayName = $"VIP-{index}", EnrolledAtUtc = outage, IsLocked = true
            });
            db.Sessions.Add(new SessionEntity
            {
                SessionId = sessionId, OrganizationId = database.OrganizationId, BranchId = database.BranchId,
                SeatId = seatId, DeviceId = deviceId, PlayerKind = "guest", TariffRuleVersionId = "tariff",
                BillingMode = "prepaid_cash", State = SessionStateNames.Active,
                RequestedAtUtc = outage.AddMinutes(-10), StartedAtUtc = outage.AddMinutes(-10),
                EndsAtUtc = outage.AddMinutes(60), UpdatedAtUtc = outage.AddMinutes(-10), Version = 1
            });
            pcs.Add((deviceId, sessionId));
        }

        await db.SaveChangesAsync();
        return pcs;
    }
}
