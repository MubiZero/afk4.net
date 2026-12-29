using AFK4.Platform.Api.Data;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Options;

namespace AFK4.Platform.Api.Identity.PhoneOtp;

public enum PhoneOtpIssueStatus
{
    Issued,

    /// <summary>Код на этот номер уже уходил только что — второй он не заменяет и не удваивает.</summary>
    CooldownActive,

    /// <summary>За час с этого номера ушло столько кодов, сколько разрешено.</summary>
    RateLimited,
}

/// <summary><see cref="Code"/> и <see cref="OtpId"/> заполнены только при <see cref="PhoneOtpIssueStatus.Issued"/>.</summary>
/// <param name="RetryAfterSeconds">Сколько ждать до нового кода; только при <see cref="PhoneOtpIssueStatus.CooldownActive"/>.</param>
public sealed record PhoneOtpIssueResult(PhoneOtpIssueStatus Status, string? Code, Guid? OtpId, int RetryAfterSeconds = 0);

public enum PhoneOtpCheckStatus
{
    Confirmed,
    NoActiveCode,
    Expired,
    TooManyAttempts,
    InvalidCode,
}

public sealed record PhoneOtpCheckResult(PhoneOtpCheckStatus Status, int RemainingAttempts);

/// <summary>
/// Одноразовые коды, ключом которых служит сам номер, а не клубный счёт. У человека, скачавшего
/// приложение дома, счёта ещё нет, а лимит на отправку ему нужен ровно такой же: без него любой
/// незнакомый номер получал бы неограниченную рассылку SMS за счёт клубов. Правила кода те же, что
/// у остальных, и живут в <see cref="OtpCodes"/>.
/// </summary>
public sealed class PhoneKeyedOtpStore(
    PlatformDbContext db,
    Sha256PhoneOtpHasher hasher,
    IPhoneOtpGenerator generator,
    TimeProvider timeProvider,
    IOptions<PhoneOtpOptions> options)
{
    private readonly PhoneOtpOptions options = options.Value;
    private readonly OtpCodes codes = new(db, hasher, generator, timeProvider, options.Value);

    public int ExpiresInSeconds => (int)this.options.Lifetime.TotalSeconds;

    public int ResendAfterSeconds => (int)this.options.ResendCooldown.TotalSeconds;

    public int ExpiresInMinutes => (int)this.options.Lifetime.TotalMinutes;

    /// <param name="normalizedPhone">Номер в форме <see cref="PhoneNumberNormalizer"/> — только цифры.</param>
    public async Task<PhoneOtpIssueResult> IssueAsync(
        string normalizedPhone, PlatformPhoneOtpPurpose purpose, CancellationToken cancellationToken)
    {
        var issue = await codes.IssueAsync(
            db.PlatformPhoneOtps,
            otp => otp.Phone == normalizedPhone && otp.Purpose == purpose,
            $"{normalizedPhone}:{purpose}",
            options.Lifetime,
            () => new PlatformPhoneOtpEntity
            {
                PlatformPhoneOtpId = Guid.NewGuid(),
                Phone = normalizedPhone,
                Purpose = purpose,
            },
            cancellationToken);

        return new PhoneOtpIssueResult(
            issue.Status, issue.Code, issue.Record?.PlatformPhoneOtpId, issue.RetryAfterSeconds);
    }

    /// <summary>Проверяет код и, если он верен, гасит его: второй раз тем же кодом не входят.</summary>
    public async Task<PhoneOtpCheckResult> ConsumeAsync(
        string normalizedPhone,
        PlatformPhoneOtpPurpose purpose,
        string code,
        CancellationToken cancellationToken)
    {
        var verification = await codes.VerifyAsync(
            db.PlatformPhoneOtps,
            otp => otp.Phone == normalizedPhone && otp.Purpose == purpose,
            code,
            cancellationToken);

        if (verification.Result.Status == PhoneOtpCheckStatus.Confirmed
            && !await codes.TryConsumeAsync(verification.Record!, cancellationToken))
        {
            // Тот же верный код уже погасил соседний запрос.
            return new PhoneOtpCheckResult(PhoneOtpCheckStatus.NoActiveCode, 0);
        }

        return verification.Result;
    }
}
