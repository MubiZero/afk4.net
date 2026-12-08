using System;

namespace AFK4.Shared.Contracts.Players;

/// <summary>
/// Заявка на пополнение кошелька: игрок просит зачислить сумму, клуб подтверждает.
/// </summary>
public sealed record PlayerTopUpIntentDto(
    Guid PaymentIntentId,
    long AmountMinorUnits,
    string CurrencyCode,
    // Одно из PaymentIntentStateNames. Клиент обязан понимать все: незнакомое состояние нельзя
    // показывать как «ждём».
    string State,
    string Purpose,
    // Одно из TopUpMethodNames.
    string Method,
    DateTimeOffset CreatedAtUtc,
    DateTimeOffset? FulfilledAtUtc,
    bool IsExpired,
    // Страница оплаты в браузере — запасной путь для телефона без приложения банка.
    string? PayUrl = null,
    string? Comment = null,
    DateTimeOffset? GatewayExpiresAtUtc = null,
    string? Qr = null,
    // Ссылка, открывающая приложение банка. Пусто, если платят на стойке или банк её не дал.
    string? DeepLink = null);

/// <summary>
/// Чем клуб принимает деньги прямо сейчас. Стойка — всегда: это наличные в кассе. Онлайн держится
/// на двух вещах сразу — тариф платформы разрешает и у клуба заведён мерчант банка, — и приложение
/// обязано узнать это до того, как предложит человеку кнопку.
/// </summary>
public sealed record PlayerTopUpMethodsDto(bool Counter, bool Online);

/// <summary>Состояния заявки на пополнение.</summary>
public static class PaymentIntentStateNames
{
    /// <summary>Ждёт денег: оплаты в банке или внесения на стойке.</summary>
    public const string Pending = "pending";

    /// <summary>Деньги зачислены на кошелёк.</summary>
    public const string Fulfilled = "fulfilled";

    /// <summary>Заявку отменил игрок или стойка; деньги по ней не зачисляются.</summary>
    public const string Cancelled = "cancelled";

    /// <summary>
    /// Срок вышел. Сегодня сервер состояние не пишет: просроченная заявка остаётся
    /// <see cref="Pending"/>, а срок отдаёт полем IsExpired. Значение понимают оба конца, чтобы
    /// явная запись такого состояния не превратилась у клиента в «ждём».
    /// </summary>
    public const string Expired = "expired";
}

/// <summary>Чем платят по заявке на пополнение.</summary>
public static class TopUpMethodNames
{
    /// <summary>Деньги вносят на стойке, заявку подтверждает кассир. Способ по умолчанию.</summary>
    public const string Counter = "counter";

    /// <summary>Платят из приложения банка Эсхата; деньги зачисляет подтверждение банка.</summary>
    public const string Eskhata = "eskhata";

    /// <summary>Перевод по ссылке DC, которую заводит кассир; подтверждает он же на стойке.</summary>
    public const string Dc = "dc";
}

/// <summary>Что банк думает об онлайн-оплате заявки.</summary>
public static class BankPaymentStatusNames
{
    /// <summary>Оплачено, и деньги уже на кошельке: раньше зачисления этот ответ не приходит.</summary>
    public const string Paid = "paid";

    /// <summary>Оплата не состоялась: банк отменил или вернул деньги, либо заявку закрыли.</summary>
    public const string Failed = "failed";

    /// <summary>Пока неизвестно: спросить ещё раз через несколько секунд.</summary>
    public const string Pending = "pending";
}

/// <summary>Ответ на вопрос «что с оплатой в банке».</summary>
public sealed record BankPaymentStatusDto(
    // Одно из BankPaymentStatusNames.
    string Payment);
