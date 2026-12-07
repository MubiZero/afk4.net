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
    // `counter` — деньги вносят на стойке, `eskhata` — платят из приложения банка.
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
