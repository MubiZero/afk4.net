using AFK4.Shared.Contracts.Billing;

namespace AFK4.Shared.Contracts.Shifts;

public sealed record CloseShiftRequest(
    Guid OrganizationId,
    MoneyDto CountedCash,
    string ClosingNote,
    string IdempotencyKey,
    // Anti-fraud §5.7: required only when the cash discrepancy exceeds the branch tolerance; must be a
    // manager other than the operator who opened or closed the shift. Владелец (и тот, кроме кого
    // подписать некому) подписывает сам, с причиной.
    Guid? ManagerSignOffStaffUserId = null,
    string? SignOffReason = null,
    // ПИН подписанта: имени из списка мало. Проверяется тем же путём и с тем же пределом попыток, что вход.
    string? SignOffPin = null);
