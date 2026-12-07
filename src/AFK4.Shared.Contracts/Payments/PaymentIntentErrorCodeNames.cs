namespace AFK4.Shared.Contracts.Payments;

/// <summary>
/// Отказы онлайн-пополнения.
/// </summary>
public static class PaymentIntentErrorCodeNames
{
    public const string OnlinePaymentUnavailable = "online_payment_unavailable";

    public const string OnlinePaymentBusy = "online_payment_busy";
}
