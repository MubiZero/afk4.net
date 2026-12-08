using AFK4.Platform.Api.Data;

namespace AFK4.Platform.Api.Reservations;

/// <summary>Длительность брони в минутах: считается одинаково при создании, переносе и показе.</summary>
public static class ReservationDuration
{
    public static int RoundedMinutes(DateTimeOffset startsAtUtc, DateTimeOffset endsAtUtc) =>
        (int)Math.Round((endsAtUtc - startsAtUtc).TotalMinutes);

    /// <summary>Бронь короче минуты показывается как минута: нулевая длина ломает цену и места.</summary>
    public static int Minutes(ReservationEntity reservation) =>
        Math.Max(1, RoundedMinutes(reservation.StartsAtUtc, reservation.EndsAtUtc));
}
