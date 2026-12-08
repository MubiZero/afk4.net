using AFK4.Platform.Api.Identity.PhoneOtp;

namespace AFK4.Platform.Api.Identity;

public enum PhoneVerificationStartStatus
{
    Sent,
    InvalidPhone,
    CooldownActive,
    RateLimited,
    SmsFailed,
}

public sealed record PhoneVerificationStartResult(
    PhoneVerificationStartStatus Status,
    int ExpiresInSeconds,
    int ResendAfterSeconds,
    string? Error);

public enum PhoneConfirmStatus
{
    Confirmed,
    NoActiveCode,
    Expired,
    TooManyAttempts,
    InvalidCode,
    PhoneAlreadyInUse,
}

internal static class PhoneConfirmStatusMapping
{
    /// <summary>Отказ общей проверки кода в статус подтверждения номера; «верен» тут не бывает: вызывающий идёт дальше.</summary>
    public static PhoneConfirmStatus ToConfirmStatus(this PhoneOtpCheckStatus status) => status switch
    {
        PhoneOtpCheckStatus.Expired => PhoneConfirmStatus.Expired,
        PhoneOtpCheckStatus.TooManyAttempts => PhoneConfirmStatus.TooManyAttempts,
        PhoneOtpCheckStatus.InvalidCode => PhoneConfirmStatus.InvalidCode,
        _ => PhoneConfirmStatus.NoActiveCode,
    };
}

public sealed record PhoneConfirmResult(PhoneConfirmStatus Status, int RemainingAttempts, string? VerifiedPhone);

public sealed record StaffPhoneStatus(string? Phone, DateTimeOffset? PhoneVerifiedAtUtc);
