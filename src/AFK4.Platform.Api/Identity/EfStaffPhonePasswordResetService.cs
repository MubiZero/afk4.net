using AFK4.Platform.Api.Data;
using AFK4.Platform.Api.Identity.PhoneOtp;
using AFK4.Platform.Api.Notifications;
using AFK4.Shared.Contracts.Notifications;
using Microsoft.AspNetCore.Identity;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Options;

namespace AFK4.Platform.Api.Identity;

/// <summary>
/// SMS password reset. Mirrors <see cref="EfStaffPhoneVerificationService"/>: a 6-digit OTP
/// (<see cref="StaffPhoneOtpPurpose.PasswordReset"/>) is sent to a verified phone, then verified to
/// set a new password. Resolves staff exactly as sign-in-by-phone (verified + active). Reuses
/// <see cref="StaffTokenRevocation"/> so a completed reset logs the account out everywhere.
/// </summary>
public sealed class EfStaffPhonePasswordResetService(
    PlatformDbContext db,
    INotificationService notifications,
    Sha256PhoneOtpHasher hasher,
    IPhoneOtpGenerator generator,
    TimeProvider timeProvider,
    IOptions<PhoneOtpOptions> otpOptions,
    IOptions<NotificationOptions> notificationOptions)
{
    private readonly PhoneOtpOptions otpOptions = otpOptions.Value;
    private readonly NotificationOptions notificationOptions = notificationOptions.Value;
    private readonly OtpCodes codes = new(db, hasher, generator, timeProvider, otpOptions.Value);
    private readonly PasswordHasher<StaffUserEntity> passwordHasher = new();

    /// <summary>
    /// Sends an SMS reset code to the verified phone if it maps to an active staff account. The
    /// result is uniform whether or not an account exists (anti-enumeration); only a malformed
    /// phone yields <see cref="ForgotPasswordByPhoneStatus.InvalidPhone"/>.
    /// </summary>
    public async Task<ForgotPasswordByPhoneResult> RequestResetAsync(string rawPhone, CancellationToken cancellationToken)
    {
        var expiresInSeconds = (int)otpOptions.Lifetime.TotalSeconds;
        var resendAfterSeconds = (int)otpOptions.ResendCooldown.TotalSeconds;

        var normalizedPhone = PhoneNumberNormalizer.Normalize(rawPhone);
        if (normalizedPhone is null)
        {
            return new ForgotPasswordByPhoneResult(ForgotPasswordByPhoneStatus.InvalidPhone, 0, 0);
        }

        // Anti-enumeration: this exact result is returned whether or not an account exists, and
        // whether or not an SMS is actually sent (cooldown / hourly cap suppress the send silently).
        var accepted = new ForgotPasswordByPhoneResult(
            ForgotPasswordByPhoneStatus.Accepted, expiresInSeconds, resendAfterSeconds);

        var staff = await db.StaffUsers
            .AsNoTracking()
            .FirstOrDefaultAsync(
                user => user.NormalizedPhone == normalizedPhone
                    && user.PhoneVerifiedAtUtc != null
                    && user.IsActive,
                cancellationToken);
        if (staff is null)
        {
            return accepted;
        }

        // Пауза и часовой потолок молча глушат отправку: ответ одинаков, есть аккаунт или нет.
        var issue = await codes.IssueAsync(
            db.StaffPhoneOtps,
            otp => otp.StaffUserId == staff.StaffUserId && otp.Purpose == StaffPhoneOtpPurpose.PasswordReset,
            $"{staff.StaffUserId:N}:{StaffPhoneOtpPurpose.PasswordReset}",
            otpOptions.Lifetime,
            () => new StaffPhoneOtpEntity
            {
                StaffPhoneOtpId = Guid.NewGuid(),
                StaffUserId = staff.StaffUserId,
                OrganizationId = staff.OrganizationId,
                Phone = normalizedPhone,
                Purpose = StaffPhoneOtpPurpose.PasswordReset,
            },
            cancellationToken);
        if (issue.Status != PhoneOtpIssueStatus.Issued)
        {
            return accepted;
        }

        var code = issue.Code!;
        var otpId = issue.Record!.StaffPhoneOtpId;

        var request = new NotificationRequest(
            TemplateKey: NotificationTemplateKeys.StaffPasswordResetSms,
            Category: NotificationCategory.Transactional,
            Recipient: new NotificationRecipient(
                Locale: notificationOptions.DefaultLocale,
                PhoneNumber: PhoneNumberNormalizer.ToE164(normalizedPhone),
                StaffUserId: staff.StaffUserId),
            Tokens: new Dictionary<string, string>
            {
                ["code"] = code,
                ["expiresInMinutes"] = ((int)otpOptions.Lifetime.TotalMinutes).ToString(),
            },
            IdempotencyKey: $"staff-password-reset-sms:{otpId:N}",
            PreferredChannels: [NotificationChannel.Sms],
            OrganizationId: staff.OrganizationId);

        await notifications.SendNowAsync(request, cancellationToken);
        return accepted;
    }

    /// <summary>
    /// Verifies the SMS code for the phone and, on success, sets the new password and revokes the
    /// account's active tokens. A missing account/code collapses to
    /// <see cref="ResetPasswordByPhoneStatus.NoActiveCode"/> (no enumeration).
    /// </summary>
    public async Task<ResetPasswordByPhoneResult> ResetAsync(
        string rawPhone, string code, string newPassword, CancellationToken cancellationToken)
    {
        var normalizedPhone = PhoneNumberNormalizer.Normalize(rawPhone);
        if (normalizedPhone is null)
        {
            return new ResetPasswordByPhoneResult(ResetPasswordByPhoneStatus.NoActiveCode, 0);
        }

        var now = timeProvider.GetUtcNow();

        var staff = await db.StaffUsers
            .FirstOrDefaultAsync(
                user => user.NormalizedPhone == normalizedPhone
                    && user.PhoneVerifiedAtUtc != null
                    && user.IsActive,
                cancellationToken);
        if (staff is null)
        {
            // Anti-enumeration: behave as if there were simply no pending code.
            return new ResetPasswordByPhoneResult(ResetPasswordByPhoneStatus.NoActiveCode, 0);
        }

        var verification = await codes.VerifyAsync(
            db.StaffPhoneOtps,
            candidate => candidate.StaffUserId == staff.StaffUserId
                && candidate.Purpose == StaffPhoneOtpPurpose.PasswordReset,
            code,
            cancellationToken);
        if (verification.Result.Status != PhoneOtpCheckStatus.Confirmed)
        {
            return new ResetPasswordByPhoneResult(
                ToResetStatus(verification.Result.Status), verification.Result.RemainingAttempts);
        }

        var otp = verification.Record!;
        return await OneTimeClaimTransaction.RunAsync(db, async () =>
        {
            // Код гасится условным UPDATE: два параллельных сброса одним кодом не пройдут оба.
            if (!await codes.TryConsumeAsync(otp, cancellationToken))
            {
                return new ResetPasswordByPhoneResult(ResetPasswordByPhoneStatus.NoActiveCode, 0);
            }

            staff.PasswordHash = passwordHasher.HashPassword(staff, newPassword);
            await StaffTokenRevocation.RevokeActiveAsync(db, staff.OrganizationId, staff.StaffUserId, now, cancellationToken);
            await db.SaveChangesAsync(cancellationToken);

            return new ResetPasswordByPhoneResult(ResetPasswordByPhoneStatus.Success, otpOptions.MaxAttempts);
        }, cancellationToken);
    }

    private static ResetPasswordByPhoneStatus ToResetStatus(PhoneOtpCheckStatus status) => status switch
    {
        PhoneOtpCheckStatus.Expired => ResetPasswordByPhoneStatus.Expired,
        PhoneOtpCheckStatus.TooManyAttempts => ResetPasswordByPhoneStatus.TooManyAttempts,
        PhoneOtpCheckStatus.InvalidCode => ResetPasswordByPhoneStatus.InvalidCode,
        _ => ResetPasswordByPhoneStatus.NoActiveCode,
    };
}
