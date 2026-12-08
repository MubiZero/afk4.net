using AFK4.Platform.Api.Data;

namespace AFK4.Platform.Api.Loyalty;

public sealed record ReferralClaimOutcome(bool Succeeded, string? ErrorCode, string? ReferrerDisplayName)
{
    public static ReferralClaimOutcome Ok(string referrerDisplayName) => new(true, null, referrerDisplayName);

    public static ReferralClaimOutcome Fail(string errorCode) => new(false, errorCode, null);
}
