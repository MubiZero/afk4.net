using AFK4.Shared.Contracts.Games;

namespace AFK4.Shared.Contracts.Tests;

/// <summary>
/// Одно правило режима в игре на сервер, агента и Панель (docs/design/2026-12-20-player-shell-journey.md, §5).
/// Главное в нём — граница: окно клуба поверх игры с античитом не рисуется никогда.
/// </summary>
public sealed class InGameAccessTests
{
    [Theory]
    // auto: Steam — оверлей Steam, без античита — окно клуба, с античитом — переключение экрана.
    [InlineData(GameLaunchKindNames.Steam, false, InGameAccessNames.Auto, InGameAccessNames.SteamOverlay)]
    [InlineData(GameLaunchKindNames.Steam, true, InGameAccessNames.Auto, InGameAccessNames.SteamOverlay)]
    [InlineData(GameLaunchKindNames.Executable, false, InGameAccessNames.Auto, InGameAccessNames.ClubOverlay)]
    [InlineData(GameLaunchKindNames.Riot, true, InGameAccessNames.Auto, InGameAccessNames.SwitchScreen)]
    [InlineData(GameLaunchKindNames.Epic, false, InGameAccessNames.Auto, InGameAccessNames.ClubOverlay)]
    // Выбор клуба держится, пока он возможен.
    [InlineData(GameLaunchKindNames.Steam, false, InGameAccessNames.ClubOverlay, InGameAccessNames.ClubOverlay)]
    [InlineData(GameLaunchKindNames.Steam, true, InGameAccessNames.SwitchScreen, InGameAccessNames.SwitchScreen)]
    [InlineData(GameLaunchKindNames.Executable, false, InGameAccessNames.SwitchScreen, InGameAccessNames.SwitchScreen)]
    // Окно клуба поверх игры с античитом — никогда, даже если клуб так выбрал.
    [InlineData(GameLaunchKindNames.Steam, true, InGameAccessNames.ClubOverlay, InGameAccessNames.SwitchScreen)]
    [InlineData(GameLaunchKindNames.Executable, true, InGameAccessNames.ClubOverlay, InGameAccessNames.SwitchScreen)]
    // Оверлей Steam только у игры, которую запускает Steam; иначе решает auto.
    [InlineData(GameLaunchKindNames.Executable, false, InGameAccessNames.SteamOverlay, InGameAccessNames.ClubOverlay)]
    [InlineData(GameLaunchKindNames.BattleNet, true, InGameAccessNames.SteamOverlay, InGameAccessNames.SwitchScreen)]
    // Неизвестное или пустое — как auto.
    [InlineData(GameLaunchKindNames.Executable, false, "overlay", InGameAccessNames.ClubOverlay)]
    [InlineData(GameLaunchKindNames.Steam, false, null, InGameAccessNames.SteamOverlay)]
    public void Resolve_PicksTheMode(string launchKind, bool hasAntiCheat, string? requested, string expected)
    {
        Assert.Equal(expected, InGameAccess.Resolve(launchKind, hasAntiCheat, requested));
    }

    [Fact]
    public void Resolve_NeverAnswersAuto()
    {
        foreach (var kind in GameLaunchKindNames.All)
        {
            foreach (var mode in InGameAccessNames.All)
            {
                Assert.NotEqual(InGameAccessNames.Auto, InGameAccess.Resolve(kind, hasAntiCheat: false, mode));
                Assert.NotEqual(InGameAccessNames.Auto, InGameAccess.Resolve(kind, hasAntiCheat: true, mode));
                Assert.NotEqual(InGameAccessNames.ClubOverlay, InGameAccess.Resolve(kind, hasAntiCheat: true, mode));
            }
        }
    }
}
