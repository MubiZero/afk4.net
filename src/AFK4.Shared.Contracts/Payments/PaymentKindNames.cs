namespace AFK4.Shared.Contracts.Payments;

/// <summary>Что значит платёж в журнале: деньги пришли в кассу или ушли обратно гостю.</summary>
public static class PaymentKindNames
{
    public const string Payment = "payment";

    public const string Refund = "refund";
}
