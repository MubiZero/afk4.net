using System;

namespace AFK4.Shared.Contracts.Reservations;

// Player-facing reservation view — no staff-only fields (no CustomerName separate from
// context, no CreatedByStaffUserId, no UpdatedBy, no ZoneName leak).
//
// The tariff and the estimated cost are the player's own choice priced by the server: the app must
// never re-derive the amount from the price list, because the minimum-billable and rounding rules
// live in billing and would drift the moment either side changed.
public sealed record PlayerReservationDto(
    Guid ReservationId,
    Guid? SeatId,
    // Пусто — клуб ещё не назначил конкретное место.
    string? SeatName,
    DateTimeOffset StartsAtUtc,
    DateTimeOffset EndsAtUtc,
    // Отменить можно то, что ещё не состоялось: `pending` и `confirmed`. Отменённую или уже
    // отыгранную бронь трогать нечего — кнопка там только сбивает с толку. Одно из ReservationStateNames.
    string State,
    string? Note,
    Guid? TariffVersionId = null,
    // Название выбранного тарифа и стоимость, посчитанная сервером при брони. Пусто — бронь
    // завели на стойке, там же её и посчитают.
    string? TariffName = null,
    long? EstimatedCostMinorUnits = null,
    string? CurrencyCode = null,
    // Бронь на компанию: у всех мест группы он общий. Без него приложение показало бы компанию из
    // четырёх человек четырьмя одинаковыми строками, между которыми не видно разницы.
    Guid? ReservationGroupId = null,
    // Докуда клуб обещал ответить на заявку — по нему в приложении идёт обратный отсчёт. У
    // подтверждённой брони его нет: отвечать больше не на что.
    DateTimeOffset? RespondByUtc = null,
    // Почему клуб отказал. Код — чтобы приложение сказало это на языке игрока; слова — то, что
    // администратор добавил от себя. Без них отказ снова стал бы молчаливым исчезновением брони.
    string? RejectReasonCode = null,
    string? RejectReasonNote = null,
    // Зал брони: часы работы у залов разные, и перенос сверяется с часами именно этого.
    Guid? BranchId = null,
    // Гость отыграл по этой брони: её сессия кончилась, а у отмеченного без сессии вышло время.
    // Состояние остаётся `seated`: старые приложения не знают другого слова.
    bool Played = false);
