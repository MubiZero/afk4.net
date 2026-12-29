namespace AFK4.Shared.Contracts.Sessions;

public static class SessionStateNames
{
    public const string Requested = "requested";
    public const string Active = "active";
    public const string Paused = "paused";
    public const string Ending = "ending";
    public const string Ended = "ended";
    public const string Failed = "failed";
    public const string Reconciled = "reconciled";

    /// <summary>
    /// Сессия держит место: идёт, на паузе или завершается. Место с такой сессией занято, а ПК под
    /// ней нельзя ни выключить по расписанию, ни пересадить.
    /// </summary>
    public static readonly string[] Occupying = [Active, Paused, Ending];

    /// <summary>Сессия идёт и ею можно управлять: ещё не пошла на завершение.</summary>
    public static readonly string[] Live = [Active, Paused];

    /// <summary>Любая незакрытая сессия, включая ещё не начавшуюся (запрошенную).</summary>
    public static readonly string[] Open = [Requested, Active, Paused, Ending];
}

/// <summary>Почему сессия на паузе, если не по кнопке администратора.</summary>
public static class SessionPauseReasonNames
{
    /// <summary>
    /// В клубе отключали свет дольше получаса: время гостя возвращено, сессия ждёт его. Такую паузу не
    /// закрывает правило долгой паузы — гость мог уйти переждать.
    /// </summary>
    public const string Power = "power";

    /// <summary>
    /// Игрок закончил сам или вышла долгая пауза, а за сессию не заплачено: время остановлено, ПК заперт,
    /// сессия ждёт расчёта на кассе. Сама не закрывается.
    /// </summary>
    public const string Checkout = "checkout";
}
