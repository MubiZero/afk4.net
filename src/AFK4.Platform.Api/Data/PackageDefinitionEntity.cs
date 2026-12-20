using AFK4.Shared.Contracts.Billing;

namespace AFK4.Platform.Api.Data;

public sealed class PackageDefinitionEntity
{
    public Guid PackageDefinitionId { get; set; }

    public Guid OrganizationId { get; set; }

    public Guid BranchId { get; set; }

    public string Name { get; set; } = string.Empty;

    public string CurrencyCode { get; set; } = CurrencyCodes.Default;

    public long PriceMinorUnits { get; set; }

    public int IncludedSeconds { get; set; }

    public int BonusSeconds { get; set; }

    public int ExpiresAfterDays { get; set; }

    /// <summary>
    /// Часы действия пакета по местному времени филиала, минуты от полуночи, как у тарифа
    /// (<see cref="TariffEntity.AppliesFromMinuteOfDay"/>). Оба <c>null</c> — пакет действует
    /// круглые сутки. Начало больше конца — переход через полночь: «ночной» пакет с 22:00 до 08:00.
    /// Правило расхода: <see cref="AFK4.Platform.Api.Billing.PackageHours"/>.
    /// </summary>
    public int? AppliesFromMinuteOfDay { get; set; }

    public int? AppliesToMinuteOfDay { get; set; }

    public bool IsActive { get; set; } = true;

    public DateTimeOffset CreatedAtUtc { get; set; }
}
