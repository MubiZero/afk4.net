namespace AFK4.Shared.Contracts.Players;

public sealed record OperatorTopUpIntentDto(
    Guid PaymentIntentId,
    Guid PlayerAccountId,
    string DisplayName,
    long AmountMinorUnits,
    string CurrencyCode,
    string State,
    // Одно из TopUpMethodNames.
    string Method,
    DateTimeOffset CreatedAtUtc,
    string? SeatName,
    // Имени у нового игрока может не быть, а гостей с одной суммой различает только номер.
    string? PhoneNumber = null);
