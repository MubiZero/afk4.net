namespace AFK4.Shared.Contracts.Sessions;

public sealed record EndSessionRequest(
    string Reason,
    string IdempotencyKey,
    int? ExpectedVersion = null,
    // Почему сотрудник отпускает гостя без оплаты: обязательна, когда по сессии есть долг.
    string? UnpaidReason = null);
