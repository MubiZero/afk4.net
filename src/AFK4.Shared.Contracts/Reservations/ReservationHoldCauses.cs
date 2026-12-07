namespace AFK4.Shared.Contracts.Reservations;

/// <summary>Почему холд сняли. Пишется в журнал, чтобы деньги можно было объяснить без догадок.</summary>
public static class ReservationHoldCauses
{
    public const string Cancelled = "cancelled";
    public const string Seated = "seated";
    public const string NoShow = "no_show";

    /// <summary>Клуб не ответил на заявку в обещанный срок. Возврат всегда полный.</summary>
    public const string RequestExpired = "request_expired";

    /// <summary>Клуб отказал в заявке. Возврат тоже всегда полный: игрок ничего не нарушал.</summary>
    public const string Rejected = "rejected";

    /// <summary>
    /// Бронь перенесли, и её цена пересчитана. Старая заморозка снимается целиком, новая ставится
    /// на новую сумму: держать заморозку под вчерашнюю цену значит однажды посадить человека за
    /// ПК, за который заморожено меньше, чем он стоит.
    /// </summary>
    public const string Moved = "moved";

    public static readonly IReadOnlySet<string> All = new HashSet<string>(StringComparer.Ordinal)
    {
        Cancelled, Seated, NoShow, RequestExpired, Rejected, Moved
    };
}
