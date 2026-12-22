namespace AFK4.Shared.Contracts.Packages;

/// <summary>
/// Часы действия — минуты от полуночи по местному времени филиала; оба <c>null</c> — круглые сутки,
/// начало больше конца — окно через полночь.
/// </summary>
public sealed record PackageDefinitionDto(
    Guid PackageDefinitionId,
    Guid OrganizationId,
    Guid BranchId,
    string Name,
    AFK4.Shared.Contracts.Billing.MoneyDto Price,
    int IncludedSeconds,
    int BonusSeconds,
    int ExpiresAfterDays,
    bool IsActive,
    DateTimeOffset CreatedAtUtc,
    int? AppliesFromMinuteOfDay = null,
    int? AppliesToMinuteOfDay = null);
