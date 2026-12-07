namespace AFK4.Shared.Contracts.Loyalty;

/// <summary>Коды отказа. Машинные: их переводят интерфейсы, а не сервер.</summary>
public static class ReferralErrorCodes
{
    public const string Disabled = "referral_disabled";
    public const string UnknownCode = "referral_unknown_code";
    public const string OwnCode = "referral_own_code";
    public const string AlreadyClaimed = "referral_already_claimed";
    public const string WindowClosed = "referral_window_closed";
}
