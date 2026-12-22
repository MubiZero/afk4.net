using AFK4.Shared.Contracts.Billing;

namespace AFK4.Shared.Contracts.Packages;

/// <summary>
/// <c>Hours</c> не передан — часы действия остаются прежними: снятие пакета с продажи не должно
/// требовать знания о часах. Передан с пустыми полями — пакет снова действует круглые сутки.
/// </summary>
public sealed record UpdatePackageDefinitionRequest(
    Guid OrganizationId,
    string Name,
    MoneyDto Price,
    int IncludedSeconds,
    int BonusSeconds,
    int ExpiresAfterDays,
    bool IsActive,
    PackageHoursDto? Hours = null);
