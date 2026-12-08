namespace AFK4.Platform.Api.Platform.Analytics;

/// <summary>
/// Календарная дата филиала переводится по его часовому поясу, а не по UTC — один экземпляр
/// этого правила на проект. Свёртка суток и отчёт о динамике обязаны сходиться в том, что
/// считается «сегодня» и «вчера» у клуба; второй самостоятельный расчёт того же самого молча
/// разошёлся бы с первым на границе суток.
/// </summary>
public static class BranchLocalTime
{
    /// <summary>Пояс, в котором живёт клуб, пока ему не задали свой: все клубы продукта сегодня в Таджикистане (UTC+5, без перехода на летнее время).</summary>
    public const string DefaultTimeZoneId = "Asia/Dushanbe";

    /// <summary>Момент по часам клуба.</summary>
    public static DateTimeOffset At(DateTimeOffset instant, TimeZoneInfo zone) => TimeZoneInfo.ConvertTime(instant, zone);

    public static DateOnly LocalDate(DateTimeOffset instant, TimeZoneInfo zone) => DateOnly.FromDateTime(At(instant, zone).DateTime);

    /// <summary>Сколько минут прошло с местной полуночи: расписания тарифов и ПК заданы в минутах суток.</summary>
    public static int MinuteOfDay(DateTimeOffset instant, TimeZoneInfo zone) => MinuteOfDay(At(instant, zone));

    /// <summary>То же для момента, который уже переведён по часам клуба (<see cref="At"/>).</summary>
    public static int MinuteOfDay(DateTimeOffset local) => local.Hour * 60 + local.Minute;

    /// <summary>
    /// Местная полночь заданной даты как точный момент UTC. Смещение берётся на этот самый момент, поэтому
    /// границы суток верны и в пояса с переходом на летнее время. Возвращается в UTC: Npgsql пишет в
    /// <c>timestamp with time zone</c> только нулевое смещение, и с такими колонками границы сравнивают.
    /// </summary>
    public static DateTimeOffset StartOfDayUtc(DateOnly date, TimeZoneInfo zone)
    {
        var unspecified = DateTime.SpecifyKind(date.ToDateTime(TimeOnly.MinValue), DateTimeKind.Unspecified);
        return new DateTimeOffset(unspecified, zone.GetUtcOffset(unspecified)).ToUniversalTime();
    }

    public static TimeZoneInfo ResolveZone(string? timeZoneId)
    {
        // Пустой или кривой идентификатор не должен ронять задание/запрос для одного филиала:
        // считаем такой клуб живущим по UTC и идём дальше. Одно правило на весь проект.
        if (string.IsNullOrWhiteSpace(timeZoneId))
        {
            return TimeZoneInfo.Utc;
        }

        try
        {
            return TimeZoneInfo.FindSystemTimeZoneById(timeZoneId);
        }
        catch (Exception exception) when (exception is TimeZoneNotFoundException or InvalidTimeZoneException)
        {
            return TimeZoneInfo.Utc;
        }
    }
}
