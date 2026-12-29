namespace AFK4.Shared.Contracts.Packages;

/// <summary>Купленный пакет с остатком времени.</summary>
public sealed record PlayerPackageDto(
    Guid PlayerPackageId,
    Guid PackageDefinitionId,
    Guid PlayerAccountId,
    string Name,
    AFK4.Shared.Contracts.Billing.MoneyDto PurchasedPrice,
    int IncludedSeconds,
    int BonusSeconds,
    int RemainingIncludedSeconds,
    int RemainingBonusSeconds,
    DateTimeOffset PurchasedAtUtc,
    DateTimeOffset? ExpiresAtUtc,
    // Часы действия из прайса клуба (см. PackageHours), по ним же сервер и отказывает. Оба пусты — круглые сутки.
    int? AppliesFromMinuteOfDay = null,
    int? AppliesToMinuteOfDay = null,
    // Действует ли пакет в эту минуту. Пусто: не спрашивали.
    bool? AppliesNow = null,
    // Пакет вернули: деньги отданы, часы погашены. Срок такого пакета — момент возврата.
    bool Refunded = false);
