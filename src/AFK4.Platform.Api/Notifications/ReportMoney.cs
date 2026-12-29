using System.Globalization;
using AFK4.Platform.Api.Platform.Billing;

namespace AFK4.Platform.Api.Notifications;

/// <summary>
/// Сумма в отчёте так, как её пишут в Панели: «1 200 с.», «54,5 с.». По-таджикски числа пишутся как
/// по-русски — то же правило, что <c>numberLocale</c> в @afk4/formatting.
/// </summary>
public static class ReportMoney
{
    public static CultureInfo Culture(string locale) =>
        CultureInfo.GetCultureInfo(locale.StartsWith("en", StringComparison.OrdinalIgnoreCase) ? "en-US" : "ru-RU");

    /// <summary>Дата так, как её пишут письма и Telegram: «27.12.2026».</summary>
    public static string Date(DateOnly date) => date.ToString("dd.MM.yyyy", CultureInfo.InvariantCulture);

    public static string Format(long minorUnits, string currencyCode, string locale, bool signed = false)
    {
        var major = MoneyFormatting.ToMajor(minorUnits);
        var number = Math.Abs(major).ToString(major % 1 == 0 ? "#,0" : "#,0.##", Culture(locale));
        var sign = major < 0 ? "−" : signed && major > 0 ? "+" : string.Empty;
        return $"{sign}{number} {MoneyFormatting.Symbol(currencyCode)}".TrimEnd();
    }
}
