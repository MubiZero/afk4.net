namespace AFK4.Shared.Contracts.Tariffs;

public sealed record UpdateTariffVersionRequest(
    Guid OrganizationId,
    string CurrencyCode,
    long PricePerHourMinorUnits,
    int MinimumBillableMinutes,
    int RoundingIncrementMinutes,
    DateTimeOffset EffectiveFromUtc,
    bool IsActive);
