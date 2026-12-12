using AFK4.Platform.Api.Data;
using AFK4.Platform.Api.Devices;
using AFK4.Shared.Contracts.Devices;
using AFK4.Shared.Contracts.Install;
using AFK4.Shared.Contracts.Sessions;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;

namespace AFK4.Platform.Api.Tests.Devices;

/// <summary>Сверка ПК с облаком без HTTP: что служба решает и что при этом отправляет на ПК.</summary>
public sealed class DeviceSessionReconciliationServiceTests
{
    [Fact]
    public async Task ReconcileAsync_NoSessionAnywhere_ContinuesWithoutCommand()
    {
        await using var factory = new PlatformApiFactory();
        await SeedDeviceAsync(factory);

        var result = await ReconcileAsync(factory, activeSessionId: null);

        Assert.Equal(DeviceSessionReconciliationStatus.Reconciled, result.Status);
        Assert.Equal("continue", result.Response!.Action);
        Assert.Equal("no-active-session", result.Response.Reason);
        Assert.Equal(0, await CountCommandsAsync(factory));
    }

    [Fact]
    public async Task ReconcileAsync_UnknownLocalSession_LocksOnceEvenWhenAskedAgain()
    {
        await using var factory = new PlatformApiFactory();
        await SeedDeviceAsync(factory);
        var localSessionId = Guid.NewGuid();

        var first = await ReconcileAsync(factory, localSessionId);
        var repeat = await ReconcileAsync(factory, localSessionId);

        Assert.Equal("lock", first.Response!.Action);
        Assert.Equal("unknown-local-session", first.Response.Reason);
        Assert.Equal(localSessionId, first.Response.SessionId);
        Assert.Equal("lock", repeat.Response!.Action);
        Assert.Equal(1, await CountCommandsAsync(factory));
    }

    // Находка аудита 41: ПК вернулся в сеть раньше, чем Панель дослала журнал. Гость сидит по офлайн-аренде
    // Панели, сервер о сессии ещё не знает: запирать нельзя, пока аренда не кончилась. Кончилась или чужая
    // аренда: прежний «запереть».
    [Fact]
    public async Task ReconcileAsync_LocalOfflineLeaseNotYetInTheCloud_ContinuesWithoutCommand()
    {
        await using var factory = new PlatformApiFactory();
        await SeedDeviceAsync(factory);
        var lease = OfflineLease(DateTimeOffset.UtcNow.AddMinutes(30));

        var result = await ReconcileAsync(factory, lease.SessionId, lease);

        Assert.Equal(DeviceSessionReconciliationStatus.Reconciled, result.Status);
        Assert.Equal("continue", result.Response!.Action);
        Assert.Equal("local-offline-lease", result.Response.Reason);
        Assert.Equal(0, await CountCommandsAsync(factory));
    }

    [Fact]
    public async Task ReconcileAsync_ExpiredOrForeignOrPlatformLocalLease_StillLocks()
    {
        await using var factory = new PlatformApiFactory();
        await SeedDeviceAsync(factory);

        var expired = OfflineLease(DateTimeOffset.UtcNow.AddMinutes(-1));
        Assert.Equal("lock", (await ReconcileAsync(factory, expired.SessionId, expired)).Response!.Action);

        var otherDevice = OfflineLease(DateTimeOffset.UtcNow.AddMinutes(30)) with { DeviceId = Guid.NewGuid() };
        Assert.Equal("lock", (await ReconcileAsync(factory, otherDevice.SessionId, otherDevice)).Response!.Action);

        // Журнал уже дошёл, и сессия на сервере закончена: «конец» ПК не получил, но слово за сервером.
        var synced = OfflineLease(DateTimeOffset.UtcNow.AddMinutes(30));
        await using (var scope = factory.Services.CreateAsyncScope())
        {
            var dbContext = scope.ServiceProvider.GetRequiredService<PlatformDbContext>();
            dbContext.Sessions.Add(new SessionEntity
            {
                SessionId = synced.SessionId,
                OrganizationId = TestIds.OrganizationId,
                BranchId = TestIds.BranchId,
                SeatId = synced.SeatId,
                DeviceId = TestIds.DeviceId,
                State = SessionStateNames.Ended,
                RequestedAtUtc = DateTimeOffset.UtcNow.AddMinutes(-20)
            });
            await dbContext.SaveChangesAsync();
        }

        Assert.Equal("lock", (await ReconcileAsync(factory, synced.SessionId, synced)).Response!.Action);

        var platformSigned = OfflineLease(DateTimeOffset.UtcNow.AddMinutes(30)) with { SignatureAlgorithm = "ECDSA-P256-SHA256" };
        Assert.Equal("lock", (await ReconcileAsync(factory, platformSigned.SessionId, platformSigned)).Response!.Action);
    }

    [Fact]
    public async Task ReconcileAsync_ActiveCloudSessionWithoutLease_IsConflictWithoutCommand()
    {
        await using var factory = new PlatformApiFactory();
        await SeedDeviceAsync(factory);
        await using (var scope = factory.Services.CreateAsyncScope())
        {
            var dbContext = scope.ServiceProvider.GetRequiredService<PlatformDbContext>();
            dbContext.Sessions.Add(new SessionEntity
            {
                SessionId = Guid.NewGuid(),
                OrganizationId = TestIds.OrganizationId,
                BranchId = TestIds.BranchId,
                SeatId = Guid.NewGuid(),
                DeviceId = TestIds.DeviceId,
                State = SessionStateNames.Active,
                RequestedAtUtc = DateTimeOffset.Parse("2026-05-13T10:00:00Z")
            });
            await dbContext.SaveChangesAsync();
        }

        var result = await ReconcileAsync(factory, activeSessionId: null);

        Assert.Equal(DeviceSessionReconciliationStatus.Conflict, result.Status);
        Assert.Equal("Active session has no current lease.", result.Error);
        Assert.Equal(0, await CountCommandsAsync(factory));
    }

    private static SessionLeaseDto OfflineLease(DateTimeOffset expiresAtUtc) => new(
        Guid.NewGuid(), TestIds.OrganizationId, TestIds.BranchId, Guid.NewGuid(), TestIds.DeviceId,
        SessionStateNames.Active, 1, DateTimeOffset.UtcNow.AddMinutes(-10), expiresAtUtc,
        OfflineLeaseSigning.Algorithm("desk-1"), "signature");

    private static async Task<DeviceSessionReconciliationResult> ReconcileAsync(
        PlatformApiFactory factory,
        Guid? activeSessionId,
        SessionLeaseDto? activeLease = null)
    {
        await using var scope = factory.Services.CreateAsyncScope();
        var service = scope.ServiceProvider.GetRequiredService<DeviceSessionReconciliationService>();
        return await service.ReconcileAsync(
            new DeviceSessionSnapshotRequest(
                TestIds.OrganizationId,
                TestIds.BranchId,
                TestIds.DeviceId,
                activeSessionId,
                ActiveLease: activeLease,
                IsLocked: false,
                PendingLocalEventCount: 0,
                ObservedAtUtc: DateTimeOffset.Parse("2026-05-13T10:00:00Z")),
            CancellationToken.None);
    }

    private static async Task<int> CountCommandsAsync(PlatformApiFactory factory)
    {
        await using var scope = factory.Services.CreateAsyncScope();
        var dbContext = scope.ServiceProvider.GetRequiredService<PlatformDbContext>();
        return await dbContext.DeviceCommands.CountAsync();
    }

    private static async Task SeedDeviceAsync(PlatformApiFactory factory)
    {
        await using var scope = factory.Services.CreateAsyncScope();
        var dbContext = scope.ServiceProvider.GetRequiredService<PlatformDbContext>();
        dbContext.Devices.Add(new DeviceEntity
        {
            DeviceId = TestIds.DeviceId,
            OrganizationId = TestIds.OrganizationId,
            BranchId = TestIds.BranchId,
            MachineName = "PC-001",
            AgentVersion = "0.1.0",
            ShellVersion = "0.1.0",
            EnrollmentState = DeviceEnrollmentStateNames.Approved,
            EnrolledAtUtc = DateTimeOffset.Parse("2026-05-12T00:00:00Z")
        });
        await dbContext.SaveChangesAsync();
    }
}
