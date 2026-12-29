namespace AFK4.Shared.Contracts.Reservations;

/// <summary>
/// Отказы игроку в брони из приложения.
/// </summary>
public static class PlayerBookingErrorCodeNames
{
    /// <summary>Филиал не принимает брони из приложения.</summary>
    public const string BookingDisabled = "booking_disabled";

    /// <summary>Клуб просит незнакомого гостя выбрать тариф и заморозить деньги.</summary>
    public const string PrepaymentRequired = "prepayment_required";

    /// <summary>У новичка уже есть столько активных броней, сколько клуб ему позволяет.</summary>
    public const string ActiveReservationLimit = "active_reservation_limit";

    public const string InvalidSeatCount = "invalid_seat_count";

    /// <summary>Свободных ПК на это время не осталось.</summary>
    public const string NoSeatsAvailable = "no_seats_available";

    /// <summary>Клуб в это время закрыт.</summary>
    public const string OutsideWorkingHours = "outside_working_hours";
}
