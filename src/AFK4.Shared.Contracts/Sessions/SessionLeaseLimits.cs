namespace AFK4.Shared.Contracts.Sessions;

/// <summary>
/// Сроки офлайн-аренды, о которых договариваются сервер и агент на ПК.
/// </summary>
public static class SessionLeaseLimits
{
    /// <summary>Окно офлайна в минутах, пока ни клуб, ни сервер не сказали иного.</summary>
    public const int DefaultGraceMinutes = 15;

    /// <summary>Нижняя граница окна офлайна: меньше минуты ПК запирался бы при любой заминке сети.</summary>
    public const int MinGraceMinutes = 1;

    /// <summary>Верхняя граница окна офлайна: без связи ПК не работает бесплатно дольше двух часов.</summary>
    public const int MaxGraceMinutes = 120;

    /// <summary>
    /// За сколько секунд до конца аренды сервер выдаёт новую, а агент при сбое сердцебиения
    /// начинает стучаться чаще.
    /// </summary>
    public const int RefreshThresholdSeconds = 5 * 60;

    public static readonly TimeSpan RefreshThreshold = TimeSpan.FromSeconds(RefreshThresholdSeconds);
}
