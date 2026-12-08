namespace AFK4.Shared.Contracts.Common;

/// <summary>
/// Окно внутри суток, которое может переходить через полночь («с 22:00 до 06:00»). Тарифы по
/// расписанию, окно обновления Панели и расписание ПК раньше разбирали переход каждый сам.
/// Конец окна не входит; равные начало и конец значат целые сутки.
/// </summary>
public static class DailyWindow
{
    public const int MinutesPerDay = 24 * 60;

    public static bool Contains(int startMinute, int endMinute, int minuteOfDay) =>
        startMinute < endMinute
            ? minuteOfDay >= startMinute && minuteOfDay < endMinute
            : minuteOfDay >= startMinute || minuteOfDay < endMinute;

    public static bool Contains(TimeOnly start, TimeOnly end, TimeOnly time) =>
        start < end
            ? time >= start && time < end
            : time >= start || time < end;

    /// <summary>Сколько минут прошло с назначенной минуты, через полночь: 23:50 → 00:05 это 15.</summary>
    public static int MinutesSince(int scheduledMinute, int currentMinute) =>
        (currentMinute - scheduledMinute + MinutesPerDay) % MinutesPerDay;
}
