using AFK4.Player.Shell.Configuration;

namespace AFK4.Player.Shell.Tests.Identity;

public sealed class PlayerShellApiTimeoutTests
{
    // Вход и обновление доступа игрока ждут платформу не дольше двадцати секунд: на сто секунд киоск выглядит зависшим.
    [Fact]
    public void TheShellsPlatformRequestsHaveAnExplicitShortTimeout()
    {
        var options = new PlayerShellOptions();

        Assert.Equal(TimeSpan.FromSeconds(20), options.ApiRequestTimeout);
    }
}
