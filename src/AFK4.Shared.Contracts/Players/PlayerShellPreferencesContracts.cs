namespace AFK4.Shared.Contracts.Players;

/// <summary>
/// «Мои настройки» игрока: живут у аккаунта AFK4 и применяются на любом ПК любого клуба сети
/// (docs/design/2026-12-20-player-shell-journey.md, §2). Пустое поле — «как у клуба»: оболочка его
/// не трогает. Когда игрок уходит, хост возвращает каждую тронутую настройку к той, что была до входа.
/// </summary>
public sealed record PlayerShellPreferencesDto(
    /// Скорость указателя Windows, 1–20 (10 — середина). Пусто — как у клуба.
    int? MouseSpeed,
    /// «Повышенная точность установки указателя» (ускорение мыши). Игроки в шутеры обычно выключают.
    bool? MouseAcceleration,
    /// Левша: основная кнопка — правая.
    bool? MouseSwapButtons,
    /// Скорость двойного щелчка, мс (200–900).
    int? DoubleClickMs,
    /// Громкость в начале сессии, 0–100.
    int? Volume,
    bool? MicMuted,
    /// Раскладка в начале сессии — одно из ShellKeyboardLayoutNames.
    string? KeyboardLayout,
    /// Язык оболочки — ru, en, tg.
    string? Locale,
    /// Избранные игры: CatalogGameId игры из каталога (в любом клубе одна и та же) или AppId своей игры клуба.
    IReadOnlyList<string> FavoriteGames,
    /// Последние запущенные, новые первыми, те же ключи.
    IReadOnlyList<string> RecentGames,
    /// Игрок согласился, чтобы его вход в лаунчеры (Steam) хранился зашифрованным за аккаунтом и
    /// возвращался на ПК клубов после его входа. Выключение стирает всё сохранённое сразу.
    bool RememberLauncherSignIns,
    DateTimeOffset? UpdatedAtUtc);

/// <summary>Сохранить «Мои настройки» целиком: что не прислано — сбрасывается к «как у клуба».</summary>
public sealed record UpdatePlayerShellPreferencesRequest(
    int? MouseSpeed,
    bool? MouseAcceleration,
    bool? MouseSwapButtons,
    int? DoubleClickMs,
    int? Volume,
    bool? MicMuted,
    string? KeyboardLayout,
    string? Locale,
    IReadOnlyList<string>? FavoriteGames,
    IReadOnlyList<string>? RecentGames,
    bool RememberLauncherSignIns);

public static class PlayerShellPreferencesLimits
{
    public const int MinMouseSpeed = 1;
    public const int MaxMouseSpeed = 20;
    public const int MinDoubleClickMs = 200;
    public const int MaxDoubleClickMs = 900;
    public const int MaxVolume = 100;
    public const int MaxFavoriteGames = 60;
    public const int MaxRecentGames = 12;
    public const int MaxGameKeyLength = 64;
}

public static class PlayerShellPreferencesErrorCodeNames
{
    public const string InvalidPreferences = "invalid_shell_preferences";
}

public static class PlayerShellPreferencesRoutes
{
    public const string Preferences = "/api/me/shell-preferences";
}
