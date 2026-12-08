namespace AFK4.Platform.Api.Identity;

public sealed class PhoneChangeOptions
{
    public const string SectionName = "PhoneChange";

    /// <summary>
    /// Сколько после задания или смены PIN им нельзя подтвердить смену номера. Первый PIN задают без
    /// доказательств, и без выдержки подобравший открытое приложение задал бы свой PIN и сразу увёл
    /// номер. Одно правило для любого свежего PIN проще, чем помнить, чем он был доказан.
    /// </summary>
    public TimeSpan FreshPinHold { get; set; } = TimeSpan.FromHours(24);
}
