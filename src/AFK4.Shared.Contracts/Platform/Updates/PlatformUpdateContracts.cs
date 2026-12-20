using AFK4.Shared.Contracts.Updates;

namespace AFK4.Shared.Contracts.Platform.Updates;

public static class PlatformUpdateTargetKindNames
{
    public const string Organization = "organization";

    public const string Branch = "branch";

    public const string Device = "device";

    /// <summary>
    /// Все клубы канала, включая заведённые после публикации. Целей в таблице нет: раскатка
    /// с этим видом подходит любому устройству, чей канал совпадает с каналом раскатки.
    /// </summary>
    public const string All = "all";
}

public sealed record CreatePlatformUpdatePackageRequest(
    string Component,
    string Version,
    string Channel,
    string ArtifactUri,
    string Sha256,
    string Signature,
    string SignatureAlgorithm,
    long SizeBytes,
    string ReleaseNotes,
    UpdateManifestDto? Manifest = null);

public sealed record ChangePlatformUpdatePackageStateRequest(
    string State,
    string Reason);

public sealed record PlatformUpdatePackageDto(
    Guid UpdatePackageId,
    string Component,
    string Version,
    string Channel,
    string ArtifactUri,
    string Sha256,
    string Signature,
    string SignatureAlgorithm,
    long SizeBytes,
    string State,
    string ReleaseNotes,
    Guid CreatedByPlatformAdminUserId,
    DateTimeOffset CreatedAtUtc,
    Guid? ValidatedByPlatformAdminUserId,
    DateTimeOffset? ValidatedAtUtc,
    DateTimeOffset? RetiredAtUtc,
    UpdateManifestDto? Manifest = null);

public sealed record CreatePlatformUpdateRolloutRequest(
    Guid UpdatePackageId,
    string Channel,
    string TargetKind,
    IReadOnlyList<Guid> OrganizationIds,
    IReadOnlyList<Guid> BranchIds,
    IReadOnlyList<Guid> DeviceIds,
    int BatchPercent,
    DateTimeOffset StartsAtUtc,
    string Reason);

public sealed record ChangePlatformUpdateRolloutStateRequest(
    string State,
    string Reason);

public sealed record PlatformUpdateRolloutDto(
    Guid UpdateRolloutId,
    Guid UpdatePackageId,
    string Component,
    string Version,
    string Channel,
    string State,
    string TargetKind,
    IReadOnlyList<Guid> OrganizationIds,
    IReadOnlyList<Guid> BranchIds,
    IReadOnlyList<Guid> DeviceIds,
    int BatchPercent,
    string Reason,
    Guid CreatedByPlatformAdminUserId,
    DateTimeOffset CreatedAtUtc,
    DateTimeOffset StartsAtUtc,
    DateTimeOffset? CompletedAtUtc);

/// <summary>Расширение волны: доля устройств только растёт, сузить можно паузой.</summary>
public sealed record ChangePlatformUpdateRolloutBatchRequest(
    int BatchPercent,
    string Reason);

public sealed record PlatformUpdateRolloutStatusCountDto(
    string Status,
    int DeviceCount);

public sealed record PlatformUpdateRolloutProblemDeviceDto(
    Guid OrganizationId,
    Guid BranchId,
    Guid DeviceId,
    string Status,
    string InstalledVersion,
    string Message,
    DateTimeOffset UpdatedAtUtc);

/// <summary>
/// Ход раскатки: сколько ПК подходит под цели и роль, сколько из них попало в волну,
/// сколько уже ответило и чем. «Не ответили» — ПК волны без единого отчёта (выключен или без сети).
/// </summary>
public sealed record PlatformUpdateRolloutProgressDto(
    Guid UpdateRolloutId,
    string State,
    int BatchPercent,
    int TargetDeviceCount,
    int InBatchDeviceCount,
    int ReportedDeviceCount,
    int NotReportedDeviceCount,
    IReadOnlyList<PlatformUpdateRolloutStatusCountDto> Statuses,
    IReadOnlyList<PlatformUpdateRolloutProblemDeviceDto> ProblemDevices);
