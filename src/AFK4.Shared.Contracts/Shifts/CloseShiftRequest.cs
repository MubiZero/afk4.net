using AFK4.Shared.Contracts.Billing;

namespace AFK4.Shared.Contracts.Shifts;

public sealed record CloseShiftRequest(
    Guid OrganizationId,
    MoneyDto CountedCash,
    string ClosingNote,
    string IdempotencyKey,
    // Нужна, только когда расхождение больше допуска филиала: сам закрывающий с причиной (решение владельца
    // 2026-12-29) или другой сотрудник со своим ПИН.
    Guid? ManagerSignOffStaffUserId = null,
    string? SignOffReason = null,
    // ПИН другого подписанта: имени из списка мало. Проверяется тем же путём и с тем же пределом попыток, что вход.
    string? SignOffPin = null);
