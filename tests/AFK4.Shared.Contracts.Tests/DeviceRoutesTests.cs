using AFK4.Shared.Contracts.Devices;

namespace AFK4.Shared.Contracts.Tests;

// Пути зашиты в уже установленные агенты: менять их нельзя, и тест держит их буквами.
public sealed class DeviceRoutesTests
{
    private static readonly Guid Device = Guid.Parse("11111111-2222-3333-4444-555555555555");
    private static readonly Guid Other = Guid.Parse("aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee");
    private const string Prefix = "/api/devices/11111111-2222-3333-4444-555555555555/";

    [Fact]
    public void Builders_KeepTheWirePaths()
    {
        Assert.Equal(Prefix + "heartbeat", DeviceRoutes.Heartbeat(Device));
        Assert.Equal(Prefix + "credentials/self-rotate", DeviceRoutes.SelfRotate(Device));
        Assert.Equal(Prefix + "commands/aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee/result", DeviceRoutes.CommandResult(Device, Other));
        Assert.Equal(Prefix + "session-reconciliation", DeviceRoutes.SessionReconciliation(Device));
        Assert.Equal(Prefix + "installed-apps/report", DeviceRoutes.InstalledAppsReport(Device));
        Assert.Equal(Prefix + "assistance-request", DeviceRoutes.AssistanceRequest(Device));
        Assert.Equal(Prefix + "player-sign-in", DeviceRoutes.PlayerSignIn(Device));
        Assert.Equal(Prefix + "sign-in-claims/aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee/redeem", DeviceRoutes.RedeemSignInClaim(Device, Other));
        Assert.Equal(Prefix + "updates/check", DeviceRoutes.UpdatesCheck(Device));
        Assert.Equal(Prefix + "updates/status", DeviceRoutes.UpdatesStatus(Device));
    }
}
