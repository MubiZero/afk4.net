namespace AFK4.Shared.Contracts.Sessions;

/// <summary>
/// Машинные имена отказов по управлению сессией. См. <see cref="Reservations.ReservationErrorCodeNames"/>
/// — та же причина: карта пола обновляется по SignalR, но между тем, что видит стойка, и тем, что
/// уже случилось на сервере, всегда есть зазор в доли секунды, и отказ в него нужно назвать.
/// </summary>
public static class SessionErrorCodeNames
{
    /// <summary>Место обещано другому гостю по брони: сам игрок садится и продлевает только до её начала.</summary>
    public const string SeatReserved = "seat_reserved";

    /// <summary>ПК заблокировал администратор: сам игрок продлить не может, стойка может.</summary>
    public const string LockedByStaff = "locked_by_staff";

    /// <summary>Продлить можно только идущую или на паузе сессию — эту уже закрыли или отменили.</summary>
    public const string NotExtendable = "session_not_extendable";

    /// <summary>Перенести можно только идущую сессию.</summary>
    public const string NotTransferable = "session_not_transferable";

    /// <summary>На паузу можно поставить только идущую сессию.</summary>
    public const string NotPausable = "session_not_pausable";

    /// <summary>Снять с паузы можно только сессию, которая на паузе.</summary>
    public const string NotResumable = "session_not_resumable";

    /// <summary>Закончить можно только идущую или на паузе сессию.</summary>
    public const string NotEndable = "session_not_endable";

    /// <summary>Завершить без оплаты сессию с долгом можно только с причиной.</summary>
    public const string UnpaidReasonRequired = "unpaid_reason_required";

    /// <summary>Рассчитать и закрыть счёт можно только по идущей сессии — эту уже закрыли.</summary>
    public const string NotCheckoutable = "session_not_checkoutable";

    /// <summary>Сумма разбивки по способам оплаты не сходится со счётом — счёт успел измениться.</summary>
    public const string CheckoutSplitMismatch = "checkout_split_mismatch";

    /// <summary>Тариф успел измениться: сумма, которую оператор назвал гостю, уже не та.</summary>
    public const string PriceChanged = "price_changed";

    /// <summary>Наличными платит гость без аккаунта; клиенту клуба этот режим не подходит.</summary>
    public const string CashBillingGuestOnly = "cash_billing_guest_only";

    /// <summary>На этом месте или ПК уже идёт сессия: перенос и посадка по брони некуда.</summary>
    public const string SeatUnavailable = "seat_unavailable";

    /// <summary>Сессию изменили с тех пор, как экран её прочитал.</summary>
    public const string StaleVersion = "stale_version";

    /// <summary>На месте или ПК уже идёт сессия.</summary>
    public const string SeatOccupied = "seat_occupied";

    public const string StartInvalid = "session_start_invalid";

    public const string StartConflict = "session_start_conflict";

    /// <summary>Клуб закрыл ПК этого места на обслуживание.</summary>
    public const string DeviceInMaintenance = "device_in_maintenance";
}
