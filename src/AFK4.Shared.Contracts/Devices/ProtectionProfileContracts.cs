namespace AFK4.Shared.Contracts.Devices;

/// <summary>
/// Профиль защиты ПК филиала (спека оболочки, §6.3): что агент запрещает на игровом ПК. Версия
/// растёт с каждым сохранением и едет в сердцебиении — по её смене агент перечитывает профиль.
/// Версия 0 — клуб профиль не сохранял: действуют умолчания (<see cref="ProtectionProfileDefaults.Initial"/>)
/// и постоянная основа киоска.
/// </summary>
public sealed record ProtectionProfileDto(
    int Version,
    /// Флешки и внешние диски — запрет Windows на все съёмные накопители.
    bool BlockRemovableStorage,
    /// Скачивание в Chrome и Edge.
    bool BlockBrowserDownloads,
    /// Режим инкогнито в Chrome и InPrivate в Edge.
    bool BlockBrowserIncognito,
    /// Окно «Выполнить» (Win+R).
    bool DisableRunDialog,
    /// Буквы дисков, скрытых в Проводнике. Это не запрет: программа откроет диск по пути.
    IReadOnlyList<string> HiddenDrives,
    /// Адреса и шаблоны, которые Chrome и Edge не открывают (формат URLBlocklist).
    IReadOnlyList<string> UrlBlocklist,
    /// Окна, которые оболочка закрывает, едва они появятся.
    IReadOnlyList<BlockedWindowRuleDto> BlockedWindows,
    /// Что стереть после сессии игрока (§6.4). Каждый пункт — из SessionTraceNames.
    IReadOnlyList<string> ClearAfterSession,
    /// Выключить свободный ПК, за которым столько минут никого нет; null — не выключать.
    int? IdleShutdownMinutes = null,
    /// Правила клуба на экране ПК — текст клуба как есть, на его языке.
    string? ClubRules = null,
    /// Расписание ПК по времени филиала, минуты от полуночи (docs/operations/pc-health.md): включать все ПК
    /// по сети в это время; выключать свободные. null — не включать / не выключать по расписанию.
    int? WakeAtMinuteOfDay = null,
    int? ShutdownAtMinuteOfDay = null,
    /// Что ПК делает после уборки, когда игрок ушёл (AfterSessionActionNames).
    string AfterSessionAction = AfterSessionActionNames.None,
    /// Входы в какие лаунчеры агент помнит за аккаунтом игрока (LauncherSignInNames). Пусто — не помнит
    /// ни одного: следующий гость получает чистый лаунчер, как сейчас.
    IReadOnlyList<string>? KeepLauncherSignIns = null,
    /// Какие «Мои настройки» игрока оболочка применяет на ПК клуба (PlayerSettingNames).
    IReadOnlyList<string>? PlayerSettings = null);

/// <summary>Что ПК делает, когда сессия кончилась и следы стёрты (docs/design/2026-12-20-player-shell-journey.md, §4).</summary>
public static class AfterSessionActionNames
{
    /// <summary>Остаётся включённым и показывает витрину: как было до этой настройки.</summary>
    public const string None = "none";

    /// <summary>
    /// Перезагрузиться, если за 2 минуты никто не сел. Чистый Windows для следующего гостя ценой
    /// минуты ожидания; у клубов с заморозкой диска это и есть откат.
    /// </summary>
    public const string Restart = "restart";

    public static readonly IReadOnlyList<string> All = [None, Restart];
}

/// <summary>
/// Лаунчеры, вход в которые агент может хранить за аккаунтом игрока (§3 дизайна). Сначала только
/// Steam: остальные хранят вход иначе, и каждый проверяется на живом ПК отдельно.
/// </summary>
public static class LauncherSignInNames
{
    public const string Steam = "steam";

    public static readonly IReadOnlyList<string> All = [Steam];
}

/// <summary>Группы «Моих настроек», которые клуб разрешает применять на своих ПК.</summary>
public static class PlayerSettingNames
{
    /// <summary>Скорость указателя, повышенная точность, кнопки мыши, двойной щелчок.</summary>
    public const string Mouse = "mouse";

    /// <summary>Громкость и микрофон в начале сессии.</summary>
    public const string Sound = "sound";

    /// <summary>Раскладка клавиатуры и язык оболочки.</summary>
    public const string Keyboard = "keyboard";

    /// <summary>По умолчанию всё: каждая группа возвращается к настройкам клуба, когда игрок уходит.</summary>
    public static readonly IReadOnlyList<string> All = [Mouse, Sound, Keyboard];
}

/// <summary>
/// Профиль филиала, который ни разу не сохраняли: разумный набор сразу, а не голый киоск. Из игры
/// через диалог «Открыть» игрок иначе попадает в обычное окно Windows и оттуда — в консоль,
/// Диспетчер задач и реестр. Флешки и браузер клуб включает сам: у кого-то на них держится работа.
/// Один набор и на сервере (Панель показывает его как действующий), и у агента до первого ответа
/// сервера — чтобы ПК без связи не оставался открытым.
/// </summary>
public static class ProtectionProfileDefaults
{
    public static readonly ProtectionProfileDto Initial = new(
        0, false, false, false, true, [], [],
        [
            new BlockedWindowRuleDto(null, "ConsoleWindowClass"),
            new BlockedWindowRuleDto(null, "TaskManagerWindow"),
            new BlockedWindowRuleDto(null, "RegEdit_RegEdit")
        ],
        SessionTraceNames.All,
        KeepLauncherSignIns: [],
        PlayerSettings: PlayerSettingNames.All);
}

/// <summary>
/// Следы, которые агент стирает, когда сессия кончилась и ПК заперт (спека оболочки, §6.4). Пути
/// у каждого пункта точные и зашиты в агента: из Панели приезжает только «стирать или нет», а не
/// путь — иначе профиль защиты стал бы пультом удаления любых файлов на ПК зала. Сохранения игр в
/// этих путях не лежат.
/// </summary>
public static class SessionTraceNames
{
    /// <summary>Вход в Steam: запомненные аккаунты, автовход, кэш входа, куки магазина.</summary>
    public const string Steam = "steam";

    /// <summary>Профили браузеров целиком: пароли, куки, история, открытые вкладки.</summary>
    public const string Browsers = "browsers";

    /// <summary>Вход в Epic, Battle.net, Riot и Ubisoft Connect.</summary>
    public const string Launchers = "launchers";

    /// <summary>Discord и Telegram Desktop: вход и переписка.</summary>
    public const string Messengers = "messengers";

    /// <summary>
    /// Все пункты — так, пока клуб не решил иначе: следующий игрок не должен войти в чужой Steam
    /// потому, что клуб не открыл страницу настроек.
    /// </summary>
    public static readonly IReadOnlyList<string> All = [Steam, Browsers, Launchers, Messengers];
}

/// <summary>Правило закрытия окна: часть заголовка, класс окна или оба сразу.</summary>
public sealed record BlockedWindowRuleDto(string? TitleContains, string? ClassName);

/// <summary>Профиль защиты филиала для Панели: сам профиль и кто его менял последним.</summary>
public sealed record BranchProtectionProfileDto(
    Guid OrganizationId,
    Guid BranchId,
    ProtectionProfileDto Profile,
    DateTimeOffset? UpdatedAtUtc);

/// <summary>
/// Сохранить профиль. <paramref name="ExpectedVersion"/> — версия, которую человек открыл: если
/// профиль успели поменять, сохранение отказывает, а не затирает чужую правку молча.
/// </summary>
public sealed record UpdateBranchProtectionProfileRequest(
    Guid OrganizationId,
    int ExpectedVersion,
    bool BlockRemovableStorage,
    bool BlockBrowserDownloads,
    bool BlockBrowserIncognito,
    bool DisableRunDialog,
    IReadOnlyList<string> HiddenDrives,
    IReadOnlyList<string> UrlBlocklist,
    IReadOnlyList<BlockedWindowRuleDto> BlockedWindows,
    IReadOnlyList<string> ClearAfterSession,
    int? IdleShutdownMinutes = null,
    string? ClubRules = null,
    int? WakeAtMinuteOfDay = null,
    int? ShutdownAtMinuteOfDay = null,
    string AfterSessionAction = AfterSessionActionNames.None,
    IReadOnlyList<string>? KeepLauncherSignIns = null,
    IReadOnlyList<string>? PlayerSettings = null);

public static class ProtectionProfileLimits
{
    public const int MinIdleShutdownMinutes = 5;
    public const int MaxIdleShutdownMinutes = 720;
    public const int MaxClubRulesLength = 2000;
    public const int MinutesPerDay = 24 * 60;
}

public static class ProtectionProfileErrorCodeNames
{
    /// <summary>Профиль успели сохранить после того, как его открыли: нужно перечитать.</summary>
    public const string VersionConflict = "protection_profile_version_conflict";

    /// <summary>Неизвестное действие после сессии, лаунчер или группа настроек игрока.</summary>
    public const string InvalidSessionPolicy = "protection_profile_invalid_session_policy";
}

/// <summary>Пути профиля защиты для агента.</summary>
public static class DeviceProtectionRoutes
{
    public static string Profile(Guid deviceId, Guid organizationId, Guid branchId) =>
        $"/api/devices/{deviceId:D}/policy?organizationId={organizationId:D}&branchId={branchId:D}";

    public static string Report(Guid deviceId) => $"/api/devices/{deviceId:D}/policy/report";
}

/// <summary>Что именно агент запрещает на ПК — по пункту на строку отчёта.</summary>
public static class ProtectionItemNames
{
    /// <summary>Постоянная основа киоска: меню Ctrl+Alt+Del без блокировки, выхода, смены пользователя и данных входа.</summary>
    public const string KioskBaseline = "kiosk-baseline";

    public const string RemovableStorage = "removable-storage";

    public const string BrowserDownloads = "browser-downloads";

    public const string BrowserIncognito = "browser-incognito";

    public const string BrowserUrlBlocklist = "browser-url-blocklist";

    public const string RunDialog = "run-dialog";

    public const string HiddenDrives = "hidden-drives";
}

/// <summary>
/// Что получилось с пунктом. Скрытие дисков — отдельный исход: диск пропал из Проводника, но
/// программа откроет его по пути, и называть это «запрещено» было бы неправдой (§6.3).
/// </summary>
public static class ProtectionItemStatusNames
{
    public const string Applied = "applied";

    /// <summary>Действует только в Проводнике: это не запрет.</summary>
    public const string ExplorerOnly = "explorer-only";

    public const string Failed = "failed";

    /// <summary>Здесь не применить: ПК не на Windows или агент без доступа к политикам машины.</summary>
    public const string Unsupported = "unsupported";

    /// <summary>Снято на время обслуживания.</summary>
    public const string Released = "released";
}

/// <summary>Строка отчёта: пункт, исход (ProtectionItemStatusNames) и подробность для разбора.</summary>
public sealed record ProtectionItemReportDto(
    /// Одно из ProtectionItemNames.
    string Item,
    /// Одно из ProtectionItemStatusNames.
    string Status,
    string? Detail);

/// <summary>Агент применил профиль (или снял его на обслуживание) и докладывает, что вышло.</summary>
public sealed record DeviceProtectionReportRequest(
    Guid OrganizationId,
    Guid BranchId,
    Guid DeviceId,
    int Version,
    DateTimeOffset AppliedAtUtc,
    IReadOnlyList<ProtectionItemReportDto> Items);

/// <summary>Последний отчёт ПК о защите — для карточки ПК в Панели.</summary>
public sealed record DeviceProtectionReportDto(
    int Version,
    DateTimeOffset AppliedAtUtc,
    IReadOnlyList<ProtectionItemReportDto> Items);
