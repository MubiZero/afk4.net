using AFK4.Shared.Contracts.Branches;

namespace AFK4.Shared.Contracts.Reservations;

/// <summary>
/// Правила брони этого филиала для этого игрока — то, чем приложение объясняет «так решил клуб».
///
/// Всё посчитано сервером под конкретного человека: предоплата нужна именно ему, потолок броней
/// именно его. Ни одного поля про других игроков здесь нет и быть не должно — иначе приложение
/// одного клуба становится окном в клиентскую базу.
/// </summary>
/// <param name="MaxActiveReservations">
/// Пусто — значит потолка нет: игрок в этом филиале уже свой.
/// </param>
public sealed record PlayerBookingRulesDto(
    Guid BranchId,
    // `auto` — клуб подтверждает сам, `manual` — заявку смотрит администратор, `off` — брони из
    // приложения не принимаются.
    string AcceptanceMode,
    int RespondWithinMinutes,
    bool PrepaymentRequired,
    int ActiveReservations,
    int? MaxActiveReservations,
    int HoldSeatAfterStartMinutes,
    // Часы работы, по местному времени клуба: вне их бронь из приложения не принимается. Пусто — клуб их
    // не заполнял.
    IReadOnlyList<BranchWorkingHoursDayDto>? WorkingHours = null,
    // Смещение пояса филиала от UTC сейчас. Время брони называют и читают по часам клуба, а не телефона.
    int? UtcOffsetMinutes = null);
