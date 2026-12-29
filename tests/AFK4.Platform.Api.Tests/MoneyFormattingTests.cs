using AFK4.Platform.Api.Notifications;
using AFK4.Platform.Api.Platform.Billing;

namespace AFK4.Platform.Api.Tests;

/// Уведомление человек видит чаще любого экрана, поэтому деньги в нём должны выглядеть так же,
/// как в приложении: «50 с.», а не «50,00 с.» и не «50.00 TJS».
public sealed class MoneyFormattingTests
{
    [Theory]
    [InlineData(5000, "TJS", "ru", "50 с.")]
    [InlineData(1250, "TJS", "ru", "12,5 с.")]
    [InlineData(12050, "TJS", "tg", "120,5 с.")]
    [InlineData(5050, "TJS", "en", "50.5 с.")]
    // Выдуманный знак хуже честного кода: незнакомую валюту показываем как есть.
    [InlineData(5000, "KZT", "ru", "50 KZT")]
    [InlineData(5000, "TJS", "клингонский", "50 с.")]
    public void PlayerNotification_WritesMoneyAsTheAppDoes(long minor, string currency, string locale, string expected)
    {
        Assert.Equal(expected, ReportMoney.Format(minor, currency, locale));
    }

    /// Прежний вид остаётся для писем и разборов: там нужна машинная форма без знака.
    [Fact]
    public void ToMajorString_StaysInvariant()
    {
        Assert.Equal("50.00", MoneyFormatting.ToMajorString(5000, "TJS"));
    }
}
