using AFK4.Platform.Api.Data;
using AFK4.Platform.Api.Devices;
using AFK4.Platform.Api.Identity;
using AFK4.Shared.Contracts.Devices;
using AFK4.Shared.Contracts.Notifications;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;

namespace AFK4.Platform.Api.Tests.Devices;

/// <summary>
/// «Нет связи с ПК» владельцу в Telegram: молчание дольше десяти минут, одно сообщение на молчание, одна группа ПК, пропавших
/// разом, — одно сообщение и не раньше, чем кончится возможное отключение света; выключенные командой и ПК на обслуживании
/// молчат по делу.
/// </summary>
public sealed class DeviceOfflineAlertsTests
{
    [Fact]
    public async Task OnePcSilentForTenMinutes_IsReportedOnce_AndAgainOnlyAfterItCameBack()
    {
        await using var factory = new PlatformApiFactory();
        await SeedAsync(factory);
        var now = DateTimeOffset.UtcNow;
        var pc = Guid.NewGuid();
        await AddPcsAsync(factory, Pc(pc, "PC-07", now.AddMinutes(-7)));

        Assert.Equal(0, await RunAsync(factory));
        await SetHeartbeatAsync(factory, pc, now.AddMinutes(-12));
        Assert.Equal(1, await RunAsync(factory));
        Assert.Equal(0, await RunAsync(factory));

        var rows = await AlertsAsync(factory);
        var row = Assert.Single(rows);
        Assert.Equal("101", row.RecipientAddress);
        Assert.Contains("PC-07", row.BodyHtml, StringComparison.Ordinal);

        // Вернулся (сердцебиение свежее) и пропал снова — это новое молчание, о нём пишут опять.
        await SetHeartbeatAsync(factory, pc, DateTimeOffset.UtcNow);
        await RunAsync(factory);
        await SetHeartbeatAsync(factory, pc, DateTimeOffset.UtcNow.AddMinutes(-11));
        Assert.Equal(1, await RunAsync(factory));
        Assert.Equal(2, (await AlertsAsync(factory)).Count);
    }

    // Все ПК пропали разом: это может быть отключение света, о котором скажет PowerOutage, когда ПК включатся.
    // Поэтому по группе молчим полчаса и пишем один раз про всю группу.
    [Fact]
    public async Task PcsGoneTogether_AreReportedAsOneGroup_AndNotBeforeHalfAnHour()
    {
        await using var factory = new PlatformApiFactory();
        await SeedAsync(factory);
        var now = DateTimeOffset.UtcNow;
        var ids = new[] { Guid.NewGuid(), Guid.NewGuid(), Guid.NewGuid() };
        await AddPcsAsync(factory, ids.Select((id, index) => Pc(id, $"PC-0{index + 1}", now.AddMinutes(-15).AddSeconds(index * 20))).ToArray());

        Assert.Equal(0, await RunAsync(factory));

        foreach (var id in ids.Select((id, index) => (id, index)))
        {
            await SetHeartbeatAsync(factory, id.id, now.AddMinutes(-31).AddSeconds(id.index * 20));
        }

        Assert.Equal(3, await RunAsync(factory));
        var row = Assert.Single(await AlertsAsync(factory));
        Assert.Contains("PC-01, PC-02, PC-03", row.BodyHtml, StringComparison.Ordinal);
    }

    [Fact]
    public async Task ShutdownByCommand_Maintenance_AndLongGonePcs_AreNotReported()
    {
        await using var factory = new PlatformApiFactory();
        await SeedAsync(factory);
        var now = DateTimeOffset.UtcNow;
        var shutDown = Guid.NewGuid();
        var service = Guid.NewGuid();
        var gone = Guid.NewGuid();
        await AddPcsAsync(factory,
            Pc(shutDown, "PC-01", now.AddMinutes(-40)),
            OnMaintenance(Pc(service, "PC-02", now.AddHours(-1)), now.AddHours(-2)),
            Pc(gone, "PC-03", now.AddDays(-30)));
        await using (var scope = factory.Services.CreateAsyncScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<PlatformDbContext>();
            db.DeviceCommands.Add(new DeviceCommandEntity
            {
                CommandId = Guid.NewGuid(), DeviceId = shutDown, Type = DeviceCommandTypeNames.Shutdown, PayloadJson = "{}",
                Status = DeviceCommandStatusNames.Pending, CreatedAtUtc = now.AddMinutes(-41), UpdatedAtUtc = now.AddMinutes(-41)
            });
            await db.SaveChangesAsync();
        }

        Assert.Equal(0, await RunAsync(factory));
        Assert.Empty(await AlertsAsync(factory));
    }

    private static DeviceEntity Pc(Guid deviceId, string name, DateTimeOffset lastHeartbeat) => new()
    {
        DeviceId = deviceId, OrganizationId = TestIds.OrganizationId, BranchId = TestIds.BranchId,
        MachineName = name, AgentVersion = "0.1.0", ShellVersion = "0.1.0", EnrolledAtUtc = lastHeartbeat,
        IsLocked = true, IsOnline = true, LastHeartbeatAtUtc = lastHeartbeat
    };

    private static DeviceEntity OnMaintenance(DeviceEntity device, DateTimeOffset since)
    {
        device.MaintenanceSinceUtc = since;
        return device;
    }

    private static async Task SeedAsync(PlatformApiFactory factory)
    {
        using var client = factory.CreateClient();
        await StaffAuthTestHelper.AuthorizeAsAsync(factory, client, OrganizationRoleNames.OrganizationOwner);
        await using var scope = factory.Services.CreateAsyncScope();
        var db = scope.ServiceProvider.GetRequiredService<PlatformDbContext>();
        (await db.StaffUsers.SingleAsync(row => row.StaffUserId == TestIds.TechnicianStaffUserId)).TelegramChatId = 101;
        await db.SaveChangesAsync();
    }

    private static async Task AddPcsAsync(PlatformApiFactory factory, params DeviceEntity[] pcs)
    {
        await using var scope = factory.Services.CreateAsyncScope();
        var db = scope.ServiceProvider.GetRequiredService<PlatformDbContext>();
        db.Devices.AddRange(pcs);
        await db.SaveChangesAsync();
    }

    private static async Task SetHeartbeatAsync(PlatformApiFactory factory, Guid deviceId, DateTimeOffset at)
    {
        await using var scope = factory.Services.CreateAsyncScope();
        var db = scope.ServiceProvider.GetRequiredService<PlatformDbContext>();
        (await db.Devices.SingleAsync(row => row.DeviceId == deviceId)).LastHeartbeatAtUtc = at;
        await db.SaveChangesAsync();
    }

    private static async Task<int> RunAsync(PlatformApiFactory factory)
    {
        await using var scope = factory.Services.CreateAsyncScope();
        return await scope.ServiceProvider.GetRequiredService<DeviceOfflineAlerts>().RunOnceAsync(CancellationToken.None);
    }

    private static async Task<List<NotificationOutboxEntity>> AlertsAsync(PlatformApiFactory factory)
    {
        await using var scope = factory.Services.CreateAsyncScope();
        return await scope.ServiceProvider.GetRequiredService<PlatformDbContext>().NotificationOutbox
            .Where(row => row.TemplateKey == NotificationTemplateKeys.DeviceOffline && row.Channel == nameof(NotificationChannel.Telegram))
            .ToListAsync();
    }
}
