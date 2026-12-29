using AFK4.Platform.Api.Data;
using AFK4.Platform.Api.Identity.PhoneOtp;
using AFK4.Platform.Api.Notifications;
using AFK4.Shared.Contracts.Notifications;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Options;

namespace AFK4.Platform.Api.Identity;

public sealed class EfStaffPhoneVerificationService(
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

    public async Task<PhoneVerificationStartResult> StartAsync(
        Guid staffUserId, Guid organizationId, string rawPhone, CancellationToken cancellationToken)
    {
        var normalizedPhone = PhoneNumberNormalizer.Normalize(rawPhone);
        if (normalizedPhone is null)
        {
            return new PhoneVerificationStartResult(PhoneVerificationStartStatus.InvalidPhone, 0, 0, null);
        }

        var issue = await codes.IssueAsync(
            db.StaffPhoneOtps,
            otp => otp.StaffUserId == staffUserId && otp.Purpose == StaffPhoneOtpPurpose.PhoneVerification,
            $"{staffUserId:N}:{StaffPhoneOtpPurpose.PhoneVerification}",
            otpOptions.Lifetime,
            () => new StaffPhoneOtpEntity
            {
                StaffPhoneOtpId = Guid.NewGuid(),
                StaffUserId = staffUserId,
                OrganizationId = organizationId,
                Phone = normalizedPhone,
                Purpose = StaffPhoneOtpPurpose.PhoneVerification,
            },
            cancellationToken);
        if (issue.Status == PhoneOtpIssueStatus.CooldownActive)
        {
            return new PhoneVerificationStartResult(
                PhoneVerificationStartStatus.CooldownActive, 0, issue.RetryAfterSeconds, null);
        }

        if (issue.Status == PhoneOtpIssueStatus.RateLimited)
        {
            return new PhoneVerificationStartResult(PhoneVerificationStartStatus.RateLimited, 0, 0, null);
        }

        var code = issue.Code!;
        var otpId = issue.Record!.StaffPhoneOtpId;

        var staff = await db.StaffUsers
            .AsNoTracking()
            .FirstOrDefaultAsync(user => user.StaffUserId == staffUserId, cancellationToken);

        var request = new NotificationRequest(
            TemplateKey: NotificationTemplateKeys.StaffPhoneVerification,
            Category: NotificationCategory.Transactional,
            Recipient: new NotificationRecipient(
                Locale: notificationOptions.DefaultLocale,
                PhoneNumber: PhoneNumberNormalizer.ToE164(normalizedPhone),
                StaffUserId: staffUserId),
            Tokens: new Dictionary<string, string>
            {
                ["code"] = code,
                ["expiresInMinutes"] = ((int)otpOptions.Lifetime.TotalMinutes).ToString(),
                ["displayName"] = staff?.DisplayName ?? string.Empty,
            },
            IdempotencyKey: $"staff-phone-verify:{otpId:N}",
            PreferredChannels: [NotificationChannel.Sms],
            OrganizationId: organizationId);

        var delivery = await notifications.SendNowAsync(request, cancellationToken);

        var expiresInSeconds = (int)otpOptions.Lifetime.TotalSeconds;
        var resendAfter = (int)otpOptions.ResendCooldown.TotalSeconds;
        return delivery.Delivered
            ? new PhoneVerificationStartResult(PhoneVerificationStartStatus.Sent, expiresInSeconds, resendAfter, null)
            : new PhoneVerificationStartResult(PhoneVerificationStartStatus.SmsFailed, expiresInSeconds, resendAfter, delivery.Error);
    }

    public async Task<PhoneConfirmResult> ConfirmAsync(
        Guid staffUserId, string code, CancellationToken cancellationToken)
    {
        var now = timeProvider.GetUtcNow();

        var verification = await codes.VerifyAsync(
            db.StaffPhoneOtps,
            candidate => candidate.StaffUserId == staffUserId
                && candidate.Purpose == StaffPhoneOtpPurpose.PhoneVerification,
            code,
            cancellationToken);
        if (verification.Result.Status != PhoneOtpCheckStatus.Confirmed)
        {
            return new PhoneConfirmResult(
                verification.Result.Status.ToConfirmStatus(), verification.Result.RemainingAttempts, null);
        }

        var otp = verification.Record!;

        return await OneTimeClaimTransaction.RunAsync(db, async () =>
        {
            // App-level uniqueness check (the DB partial-unique index is the production backstop;
            // EF InMemory doesn't enforce it, so we check here too — and it yields a clean error).
            var conflict = await db.StaffUsers.AnyAsync(
                user => user.StaffUserId != staffUserId
                    && user.NormalizedPhone == otp.Phone
                    && user.PhoneVerifiedAtUtc != null
                    && user.IsActive,
                cancellationToken);
            if (conflict)
            {
                return new PhoneConfirmResult(PhoneConfirmStatus.PhoneAlreadyInUse, 0, null);
            }

            var staff = await db.StaffUsers.FirstOrDefaultAsync(
                user => user.StaffUserId == staffUserId, cancellationToken);
            if (staff is null)
            {
                return new PhoneConfirmResult(PhoneConfirmStatus.NoActiveCode, 0, null);
            }

            // Код гасится условным UPDATE: два параллельных подтверждения одним кодом не пройдут оба.
            if (!await codes.TryConsumeAsync(otp, cancellationToken))
            {
                return new PhoneConfirmResult(PhoneConfirmStatus.NoActiveCode, 0, null);
            }

            staff.Phone = PhoneNumberNormalizer.ToE164(otp.Phone);
            staff.NormalizedPhone = otp.Phone;
            staff.PhoneVerifiedAtUtc = now;

            try
            {
                await db.SaveChangesAsync(cancellationToken);
            }
            catch (DbUpdateException)
            {
                // Lost a race against the partial-unique index.
                return new PhoneConfirmResult(PhoneConfirmStatus.PhoneAlreadyInUse, 0, null);
            }

            return new PhoneConfirmResult(PhoneConfirmStatus.Confirmed, otpOptions.MaxAttempts, staff.Phone);
        }, cancellationToken);
    }

    public async Task<StaffPhoneStatus> GetStatusAsync(Guid staffUserId, CancellationToken cancellationToken)
    {
        var status = await db.StaffUsers
            .AsNoTracking()
            .Where(user => user.StaffUserId == staffUserId)
            .Select(user => new StaffPhoneStatus(user.Phone, user.PhoneVerifiedAtUtc))
            .FirstOrDefaultAsync(cancellationToken);

        return status ?? new StaffPhoneStatus(null, null);
    }
}

internal static class PhoneOtpCode
{
    public static string KeepDigits(string? value)
    {
        if (string.IsNullOrEmpty(value))
        {
            return string.Empty;
        }

        return new string(value.Where(character => character is >= '0' and <= '9').ToArray());
    }
}
