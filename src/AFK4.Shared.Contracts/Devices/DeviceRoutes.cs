namespace AFK4.Shared.Contracts.Devices;

/// <summary>
/// Пути, по которым агент на ПК зовёт сервер ключом устройства. Шаблон (для <c>MapPost</c> на
/// сервере) и сборщик (для клиента) лежат рядом и собираются из одной строки: пока путь жил
/// литералом в двух местах, стороны расходились молча — см. <see cref="Install.InstallRoutes"/>.
/// </summary>
public static class DeviceRoutes
{
    public const string HeartbeatTemplate = "/api/devices/{deviceId:guid}/heartbeat";
    public const string SelfRotateTemplate = "/api/devices/{deviceId:guid}/credentials/self-rotate";
    public const string CommandResultTemplate = "/api/devices/{deviceId:guid}/commands/{commandId:guid}/result";
    public const string SessionReconciliationTemplate = "/api/devices/{deviceId:guid}/session-reconciliation";
    public const string InstalledAppsReportTemplate = "/api/devices/{deviceId:guid}/installed-apps/report";
    public const string AssistanceRequestTemplate = "/api/devices/{deviceId:guid}/assistance-request";
    public const string PlayerSignInTemplate = "/api/devices/{deviceId:guid}/player-sign-in";
    public const string RedeemSignInClaimTemplate = "/api/devices/{deviceId:guid}/sign-in-claims/{claimId:guid}/redeem";
    public const string UpdatesCheckTemplate = "/api/devices/{deviceId:guid}/updates/check";
    public const string UpdatesStatusTemplate = "/api/devices/{deviceId:guid}/updates/status";

    public static string Heartbeat(Guid deviceId) => Fill(HeartbeatTemplate, deviceId);

    public static string SelfRotate(Guid deviceId) => Fill(SelfRotateTemplate, deviceId);

    public static string CommandResult(Guid deviceId, Guid commandId) =>
        Fill(CommandResultTemplate, deviceId).Replace("{commandId:guid}", commandId.ToString("D"), StringComparison.Ordinal);

    public static string SessionReconciliation(Guid deviceId) => Fill(SessionReconciliationTemplate, deviceId);

    public static string InstalledAppsReport(Guid deviceId) => Fill(InstalledAppsReportTemplate, deviceId);

    public static string AssistanceRequest(Guid deviceId) => Fill(AssistanceRequestTemplate, deviceId);

    public static string PlayerSignIn(Guid deviceId) => Fill(PlayerSignInTemplate, deviceId);

    public static string RedeemSignInClaim(Guid deviceId, Guid claimId) =>
        Fill(RedeemSignInClaimTemplate, deviceId).Replace("{claimId:guid}", claimId.ToString("D"), StringComparison.Ordinal);

    public static string UpdatesCheck(Guid deviceId) => Fill(UpdatesCheckTemplate, deviceId);

    public static string UpdatesStatus(Guid deviceId) => Fill(UpdatesStatusTemplate, deviceId);

    private static string Fill(string template, Guid deviceId) =>
        template.Replace("{deviceId:guid}", deviceId.ToString("D"), StringComparison.Ordinal);
}
