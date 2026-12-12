namespace AFK4.Shared.Contracts.Payments;

/// <param name="IdempotencyKey">
/// Ключ попытки. Повтор после оборванного ответа с тем же ключом отдаёт уже созданную заявку, а не
/// заводит вторую. Пусто — старый клиент: защиты от повтора нет, но и отказа тоже.
/// </param>
public sealed record CreateDcTopUpRequest(
    Guid PlayerAccountId,
    long AmountMinorUnits,
    string? CurrencyCode,
    string? IdempotencyKey = null);

public sealed record DcTopUpDto(
    Guid IntentId,
    string PayUrl,
    string Comment,
    long AmountMinorUnits,
    string CurrencyCode,
    string CardLast4);
