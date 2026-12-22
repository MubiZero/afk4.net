namespace AFK4.Shared.Contracts.Packages;

/// <summary>
/// <c>Hours</c> не передан — новый пакет действует круглые сутки.
/// </summary>
public sealed record CreatePackageDefinitionRequest(
    Guid OrganizationId,
    string Name,
    AFK4.Shared.Contracts.Billing.MoneyDto Price,
    int IncludedSeconds,
    int BonusSeconds,
    int ExpiresAfterDays,
    string IdempotencyKey,
    PackageHoursDto? Hours = null);
