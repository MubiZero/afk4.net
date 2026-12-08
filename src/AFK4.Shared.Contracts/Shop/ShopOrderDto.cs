using AFK4.Shared.Contracts.Billing;

namespace AFK4.Shared.Contracts.Shop;

/// <summary>Заказ к месту и его судьба: оформлен, готовится, принесли, отменён.</summary>
public sealed record ShopOrderDto(
    Guid Id,
    Guid BranchId,
    Guid SeatId,
    Guid PlayerAccountId,
    string PlayerDisplayName,
    // `placed` и `accepted` — заказ ещё в работе, за ним есть смысл следить. После «принесли»
    // следить не за чем. Одно из ShopOrderStatusNames.
    string Status,
    MoneyDto Total,
    IReadOnlyList<ShopOrderLineDto> Lines,
    // Когда заказ оформили. Нужно списку прошлых заказов: без времени «принесли» и «отменён»
    // сливаются в кучу одинаковых строк.
    DateTimeOffset PlacedAtUtc,
    DateTimeOffset? AcceptedAtUtc,
    DateTimeOffset? DeliveredAtUtc,
    DateTimeOffset? CancelledAtUtc,
    int Version,
    Guid? PosSaleId = null,
    // Имя места на стене — «PC-12»: туда и несут заказ. Без него лента на стойке могла показать
    // только идентификатор места, который вслух никто не произносит.
    string? SeatName = null,
    // Может ли сам игрок отменить заказ сейчас. Правило считает сервер, клиент его не угадывает:
    // кнопку «Отменить» показывают только при true.
    bool CanCancel = false);
