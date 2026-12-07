namespace AFK4.Shared.Contracts.Billing;

/// <summary>
/// Валюта денег клуба. Сегодня все клубы считают в сомони, и запись без своей валюты (новый
/// кошелёк, пустой отчёт, заявка без кода) получает её отсюда.
/// </summary>
public static class CurrencyCodes
{
    /// <summary>Сомони.</summary>
    public const string Default = "TJS";

    /// <summary>
    /// Код в том виде, в каком его хранят записи: без пробелов и заглавными. Запись с «tjs»
    /// не сошлась бы по валюте ни с одной другой.
    /// </summary>
    public static string Normalize(string currencyCode) => currencyCode.Trim().ToUpperInvariant();

    /// <summary>Пустой код из запроса значит валюту по умолчанию.</summary>
    public static string NormalizeOrDefault(string? currencyCode) =>
        string.IsNullOrWhiteSpace(currencyCode) ? Default : Normalize(currencyCode);
}
