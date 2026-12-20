using System.Globalization;

namespace AFK4.Shared.Contracts.Players;

/// <summary>
/// Сохранённый вход игрока в лаунчер (docs/design/2026-12-20-player-shell-journey.md, §3). Что
/// внутри, видит только агент: сервер хранит зашифрованным и отдаёт только ПК, на котором этот
/// игрок сейчас сидит в своей сессии.
/// </summary>
public sealed record PlayerLauncherSignInDto(
    /// Одно из LauncherSignInNames.
    string Launcher,
    DateTimeOffset CapturedAtUtc,
    /// Клуб, где вход сохранён в последний раз.
    string? CapturedAtClubName);

/// <summary>Вход для агента: тело как агент его и отдал, уже расшифрованное, в base64.</summary>
public sealed record DeviceLauncherSignInDto(string Launcher, string PayloadBase64, DateTimeOffset CapturedAtUtc);

/// <summary>Что вернуть на ПК в начале сессии. Пусто — игрок не согласился, клуб не помнит этот лаунчер или нечего возвращать.</summary>
public sealed record DeviceLauncherSignInsDto(Guid SessionId, IReadOnlyList<DeviceLauncherSignInDto> Items);

/// <param name="PayloadBase64">Тело агента; null — игрок вышел из лаунчера сам, сохранённое стирается.</param>
public sealed record DeviceLauncherSignInUploadDto(string Launcher, string? PayloadBase64);

/// <summary>
/// Агент снял входы после сессии. Принимается только от ПК этой сессии, у владельца-игрока, в первые
/// <see cref="LauncherSignInLimits.CaptureWindowMinutes"/> минут после её конца.
/// </summary>
public sealed record CaptureDeviceLauncherSignInsRequest(
    Guid OrganizationId,
    Guid BranchId,
    Guid SessionId,
    IReadOnlyList<DeviceLauncherSignInUploadDto> Items);

public static class LauncherSignInLimits
{
    /// <summary>Вход Steam — несколько файлов VDF, это килобайты; предел с запасом.</summary>
    public const int MaxPayloadBytes = 256 * 1024;

    public const int CaptureWindowMinutes = 15;
}

public static class LauncherSignInErrorCodeNames
{
    public const string SessionNotOnDevice = "launcher_sign_in_session_not_on_device";

    public const string NotAllowed = "launcher_sign_in_not_allowed";

    public const string PayloadTooLarge = "launcher_sign_in_payload_too_large";

    public const string UnknownLauncher = "launcher_sign_in_unknown_launcher";
}

public static class LauncherSignInRoutes
{
    public const string Mine = "/api/me/launcher-sign-ins";

    public static string MineOne(string launcher) => $"/api/me/launcher-sign-ins/{Uri.EscapeDataString(launcher)}";

    public const string DeviceTemplate = "/api/devices/{deviceId:guid}/launcher-sign-ins";

    public static string Device(Guid deviceId, Guid organizationId, Guid branchId, Guid sessionId) => string.Create(
        CultureInfo.InvariantCulture,
        $"/api/devices/{deviceId:D}/launcher-sign-ins?organizationId={organizationId:D}&branchId={branchId:D}&sessionId={sessionId:D}");

    public static string DeviceUpload(Guid deviceId) => string.Create(CultureInfo.InvariantCulture, $"/api/devices/{deviceId:D}/launcher-sign-ins");
}
