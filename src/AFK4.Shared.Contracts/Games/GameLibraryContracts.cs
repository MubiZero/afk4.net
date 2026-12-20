using System.Globalization;
using System.Text.RegularExpressions;

namespace AFK4.Shared.Contracts.Games;

/// <summary>
/// Чем запускается игра (спека оболочки, §6.6). Путь к лаунчеру на каждом ПК свой — его находит
/// агент; сервер хранит только что запускать.
/// </summary>
public static class GameLaunchKindNames
{
    /// <summary>Через Steam по AppID: <c>steam.exe -applaunch 730</c>.</summary>
    public const string Steam = "steam";

    /// <summary>Через Epic Games Launcher по имени приложения: <c>Fortnite</c>.</summary>
    public const string Epic = "epic";

    /// <summary>Через Riot Client по продукту: <c>league_of_legends</c>, <c>valorant</c>.</summary>
    public const string Riot = "riot";

    /// <summary>Через Battle.net по коду игры: <c>WoW</c>, <c>Pro</c>.</summary>
    public const string BattleNet = "battlenet";

    /// <summary>Своим exe по пути на ПК.</summary>
    public const string Executable = "exe";

    public static readonly IReadOnlyList<string> All = [Steam, Epic, Riot, BattleNet, Executable];
}

/// <summary>
/// Как игрок во время игры добирается до клуба: продлить, бар, позвать администратора
/// (docs/design/2026-12-20-player-shell-journey.md, §5). Хранится у игры; <see cref="Auto"/> решает
/// по лаунчеру и античиту через <see cref="InGameAccess.Resolve"/>.
/// </summary>
public static class InGameAccessNames
{
    /// <summary>Решает правило: Steam — оверлей Steam, без античита — окно клуба, с античитом — переключение.</summary>
    public const string Auto = "auto";

    /// <summary>Страница клуба во встроенном браузере оверлея Steam (Shift+Tab). Античит Steam-оверлей пропускает.</summary>
    public const string SteamOverlay = "steam_overlay";

    /// <summary>Своё окно клуба поверх игры. Только для игр без античита: старые и пиратские сборки, CS 1.6, Generals.</summary>
    public const string ClubOverlay = "club_overlay";

    /// <summary>Поверх игры ничего: сочетание клавиш сворачивает игру и выводит оболочку, как рабочий стол.</summary>
    public const string SwitchScreen = "switch_screen";

    public static readonly IReadOnlyList<string> All = [Auto, SteamOverlay, ClubOverlay, SwitchScreen];
}

/// <summary>Одно правило выбора режима на сервер, агента и Панель.</summary>
public static class InGameAccess
{
    /// <summary>
    /// Действующий режим. Окно клуба поверх игры с античитом не рисуется никогда: даже если клуб так
    /// выбрал, античит может счесть чужое окно поверх игры вмешательством. Оверлей Steam — только у
    /// игр, которые запускает Steam.
    /// </summary>
    public static string Resolve(string launchKind, bool hasAntiCheat, string? requested)
    {
        var mode = InGameAccessNames.All.Contains(requested ?? string.Empty) ? requested! : InGameAccessNames.Auto;
        if (mode == InGameAccessNames.SteamOverlay && launchKind != GameLaunchKindNames.Steam)
        {
            mode = InGameAccessNames.Auto;
        }

        if (mode == InGameAccessNames.ClubOverlay && hasAntiCheat)
        {
            return InGameAccessNames.SwitchScreen;
        }

        if (mode != InGameAccessNames.Auto)
        {
            return mode;
        }

        if (launchKind == GameLaunchKindNames.Steam)
        {
            return InGameAccessNames.SteamOverlay;
        }

        return hasAntiCheat ? InGameAccessNames.SwitchScreen : InGameAccessNames.ClubOverlay;
    }
}

/// <summary>Игра в каталоге платформы — из него клубы добавляют игры себе.</summary>
public sealed record CatalogGameDto(
    Guid CatalogGameId,
    string Name,
    string? Description,
    string? Genre,
    /// Возрастная отметка: 0, 12, 16, 18. Даты рождения у игрока нет — отметка только видна.
    int? MinAge,
    /// Одно из GameLaunchKindNames.
    string LaunchKind,
    /// AppID Steam, имя приложения Epic, продукт Riot, код Battle.net; для exe — путь по умолчанию.
    string? LaunchTarget,
    string? CoverUrl,
    bool IsPublished,
    DateTimeOffset UpdatedAtUtc,
    /// В игре античит (VAC, Easy Anti-Cheat, BattlEye, Vanguard, FACEIT): поверх неё не рисуем своё окно.
    bool HasAntiCheat = false,
    /// Одно из InGameAccessNames: как игрок попадает в оболочку из игры.
    string InGameAccess = InGameAccessNames.Auto);

public sealed record UpsertCatalogGameRequest(
    string Name,
    string? Description,
    string? Genre,
    int? MinAge,
    string LaunchKind,
    string? LaunchTarget,
    string? CoverUrl,
    bool IsPublished,
    bool HasAntiCheat = false,
    string InGameAccess = InGameAccessNames.Auto);

/// <summary>Игра в библиотеке филиала — то, что увидит игрок на ПК.</summary>
public sealed record BranchGameDto(
    Guid BranchGameId,
    /// Из каталога — тогда обложка и возраст берутся оттуда; null — своя игра клуба.
    Guid? CatalogGameId,
    string Name,
    string? Genre,
    int? MinAge,
    string? CoverUrl,
    /// Одно из GameLaunchKindNames.
    string LaunchKind,
    string? LaunchTarget,
    /// Свой путь к exe вместо лаунчера — когда игра стоит не там, где её ищет агент.
    string? ExecutablePath,
    string? Arguments,
    /// Запускается и без сессии: лаунчер для пополнения Steam, например.
    bool AvailableWithoutSession,
    bool IsEnabled,
    int SortOrder,
    /// Запускается сам в начале сессии: Discord, клиент Steam.
    bool LaunchOnSessionStart = false,
    /// У игры из каталога — каталожный признак; у своей игры клуба — свой.
    bool HasAntiCheat = false,
    /// Выбор клуба (одно из InGameAccessNames); auto у игры из каталога берёт выбор каталога.
    string InGameAccess = InGameAccessNames.Auto,
    /// Что на самом деле будет на ПК — InGameAccess.Resolve, без auto. Панель показывает его рядом с выбором.
    string EffectiveInGameAccess = InGameAccessNames.ClubOverlay);

public sealed record UpsertBranchGameRequest(
    Guid OrganizationId,
    Guid? CatalogGameId,
    string Name,
    string? Genre,
    int? MinAge,
    string LaunchKind,
    string? LaunchTarget,
    string? ExecutablePath,
    string? Arguments,
    bool AvailableWithoutSession,
    bool IsEnabled,
    bool LaunchOnSessionStart = false,
    /// Только для своей игры клуба: у игры из каталога признак каталожный.
    bool HasAntiCheat = false,
    string InGameAccess = InGameAccessNames.Auto);

/// <summary>Порядок игр в библиотеке: все игры филиала в новом порядке.</summary>
public sealed record ReorderBranchGamesRequest(Guid OrganizationId, IReadOnlyList<Guid> BranchGameIds);

/// <summary>Игра для агента: всё, чтобы найти лаунчер на этом ПК и показать плитку.</summary>
public sealed record DeviceGameDto(
    string AppId,
    string DisplayName,
    string? Genre,
    int? MinAge,
    string? CoverUrl,
    /// Одно из GameLaunchKindNames.
    string LaunchKind,
    string? LaunchTarget,
    string? ExecutablePath,
    string? Arguments,
    bool AvailableWithoutSession,
    bool LaunchOnSessionStart = false,
    bool HasAntiCheat = false,
    /// Уже решённый режим (InGameAccess.Resolve): auto сюда не приходит.
    string InGameAccess = InGameAccessNames.ClubOverlay,
    /// Игра из каталога платформы: по нему «Избранное» игрока узнаёт игру в любом клубе.
    Guid? CatalogGameId = null);

/// <summary>Библиотека филиала для агента. Версия едет в сердцебиении.</summary>
public sealed record DeviceGameLibraryDto(int Version, IReadOnlyList<DeviceGameDto> Games);

public static class GameLibraryErrorCodeNames
{
    public const string InvalidGame = "invalid_game";

    public const string CatalogGameNotFound = "catalog_game_not_found";

    public const string LibraryFull = "game_library_full";

    public const string InvalidInGameAccess = "invalid_in_game_access";
}

public static class GameLibraryLimits
{
    public const int MaxGamesPerBranch = 300;
    public const int MaxNameLength = 120;
    public const int MaxDescriptionLength = 2000;
    public const int MaxGenreLength = 60;
    public const int MaxLaunchTargetLength = 200;
    public const int MaxPathLength = 512;
    public const int MaxArgumentsLength = 512;
    public const int MaxCoverUrlLength = 1024;
    public const int MaxAge = 21;

    /// <summary>
    /// Возрастные отметки, которые формы предлагают на выбор. Отметка только видна игроку — даты
    /// рождения у него нет, — поэтому мелкая сетка не нужна. Сервер принимает любое число от 0 до
    /// <see cref="MaxAge"/>: значение вне списка, заведённое раньше, форма показывает как есть.
    /// </summary>
    public static readonly IReadOnlyList<int> AgeMarks = [0, 6, 12, 16, 18];
}

/// <summary>
/// Шаблоны цели запуска. Из этих строк сервер строит свои проверки, а экраны получают их
/// генератором: форма называет ошибку у поля, а не отказом после «Сохранить».
/// </summary>
public static class GameLibraryPatterns
{
    /// <summary>
    /// Что подставится в командную строку лаунчера. Только буквы, цифры и немногие знаки: из
    /// Панели не должен приехать аргумент, который сломает строку запуска на всём зале.
    /// </summary>
    public const string LauncherTarget = @"^[A-Za-z0-9_.:-]{1,200}$";

    /// <summary>AppID игры в Steam: только цифры.</summary>
    public const string SteamAppId = @"^[0-9]{1,10}$";

    /// <summary>Полный путь Windows к exe: <c>C:\Games\Game\game.exe</c>.</summary>
    public const string WindowsExe = @"^[A-Za-z]:\\[^""<>|?*\r\n]+\.exe$";

    public const RegexOptions WindowsExeOptions = RegexOptions.IgnoreCase;
}

public static class GameLibraryRoutes
{
    public static string DeviceLibrary(Guid deviceId, Guid organizationId, Guid branchId) => string.Create(
        CultureInfo.InvariantCulture,
        $"/api/devices/{deviceId:D}/games?organizationId={organizationId:D}&branchId={branchId:D}");
}
