using AFK4.Platform.Api.Data;
using AFK4.Platform.Api.Identity.PhoneOtp;
using AFK4.Platform.Api.Notifications;
using AFK4.Shared.Contracts.Notifications;
using Microsoft.AspNetCore.Identity;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Options;

namespace AFK4.Platform.Api.Identity;

/// <summary>
/// EF Core <see cref="EfStaffPasswordResetService"/>. The email channel mirrors the SMS channel
/// (<see cref="EfStaffPhonePasswordResetService"/>): a 6-digit OTP is emailed and stored hashed in
/// <see cref="PasswordResetTokenEntity"/>, then verified (resolved by login/email) with an attempt
/// counter. On success the password is rehashed and the account's active sessions are revoked.
/// Reuses the SMS abuse limits (<see cref="PhoneOtpOptions"/>) but a longer email lifetime, since
/// email delivery is slower than SMS.
/// </summary>
public sealed class EfStaffPasswordResetService(
    PlatformDbContext db,
    INotificationService notifications,
    IPhoneOtpGenerator generator,
    TimeProvider timeProvider,
    IOptions<PhoneOtpOptions> otpOptions,
    IOptions<NotificationOptions> options)
{
    private readonly PasswordHasher<StaffUserEntity> passwordHasher = new();
    private readonly PhoneOtpOptions otpOptions = otpOptions.Value;
    private readonly OtpCodes codes = new(db, new Sha256PhoneOtpHasher(), generator, timeProvider, otpOptions.Value);
    private readonly NotificationOptions options = options.Value;

    /// <summary>
    /// Resolve the staff/owner by username or email; if found with a contact email, issue a 6-digit
    /// code and email it. Always completes without signalling whether the account exists.
    /// </summary>
    public async Task RequestResetAsync(string userNameOrEmail, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(userNameOrEmail);

        var staff = await ResolveStaffAsync(userNameOrEmail.Trim(), cancellationToken);
        if (staff is null || string.IsNullOrWhiteSpace(staff.Email))
        {
            // Anti-enumeration: never reveal whether the account exists or has an email on file.
            return;
        }

        var now = timeProvider.GetUtcNow();

        // Те же пауза и часовой потолок, что у SMS; письмо живёт дольше SMS (EmailLifetime).
        var issue = await codes.IssueAsync(
            db.PasswordResetTokens,
            token => token.StaffUserId == staff.StaffUserId,
            $"{staff.StaffUserId:N}",
            otpOptions.EmailLifetime,
            () => new PasswordResetTokenEntity
            {
                PasswordResetTokenId = Guid.NewGuid(),
                StaffUserId = staff.StaffUserId,
                OrganizationId = staff.OrganizationId,
            },
            cancellationToken);
        if (issue.Status != PhoneOtpIssueStatus.Issued)
        {
            return;
        }

        var code = issue.Code!;
        var tokenId = issue.Record!.PasswordResetTokenId;

        var request = new NotificationRequest(
            TemplateKey: NotificationTemplateKeys.StaffPasswordReset,
            Category: NotificationCategory.Transactional,
            Recipient: new NotificationRecipient(
                Locale: options.DefaultLocale,
                EmailAddress: staff.Email,
                StaffUserId: staff.StaffUserId),
            Tokens: new Dictionary<string, string>
            {
                ["displayName"] = staff.DisplayName,
                ["code"] = code,
                ["expiresInMinutes"] = ((int)otpOptions.EmailLifetime.TotalMinutes).ToString(),
            },
            IdempotencyKey: $"staff-password-reset:{tokenId:N}",
            OrganizationId: staff.OrganizationId);

        await notifications.SendNowAsync(request, cancellationToken);
    }

    /// <summary>
    /// Verify the emailed code for the account resolved from <paramref name="userNameOrEmail"/>, set
    /// the new password hash, and revoke active sessions. Reports invalid/expired/too-many-attempts
    /// with remaining attempts so the UI can guide the user (parity with the SMS reset).
    /// </summary>
    public async Task<ResetPasswordByEmailResult> ResetAsync(
        string userNameOrEmail, string code, string newPassword, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(userNameOrEmail);
        ArgumentNullException.ThrowIfNull(code);

        var now = timeProvider.GetUtcNow();

        var staff = await ResolveStaffAsync(userNameOrEmail.Trim(), cancellationToken);
        if (staff is null)
        {
            // Anti-enumeration: behave as if there were simply no pending code.
            return new ResetPasswordByEmailResult(ResetPasswordByEmailStatus.NoActiveCode, 0);
        }

        var verification = await codes.VerifyAsync(
            db.PasswordResetTokens,
            candidate => candidate.StaffUserId == staff.StaffUserId,
            code,
            cancellationToken);
        if (verification.Result.Status != PhoneOtpCheckStatus.Confirmed)
        {
            return new ResetPasswordByEmailResult(
                ToResetStatus(verification.Result.Status), verification.Result.RemainingAttempts);
        }

        var token = verification.Record!;
        return await OneTimeClaimTransaction.RunAsync(db, async () =>
        {
            // Код гасится условным UPDATE: два параллельных сброса одним кодом не пройдут оба.
            if (!await codes.TryConsumeAsync(token, cancellationToken))
            {
                return new ResetPasswordByEmailResult(ResetPasswordByEmailStatus.NoActiveCode, 0);
            }

            staff.PasswordHash = passwordHasher.HashPassword(staff, newPassword);
            await StaffTokenRevocation.RevokeActiveAsync(db, staff.OrganizationId, staff.StaffUserId, now, cancellationToken);
            await db.SaveChangesAsync(cancellationToken);

            return new ResetPasswordByEmailResult(ResetPasswordByEmailStatus.Success, otpOptions.MaxAttempts);
        }, cancellationToken);
    }

    /// <summary>
    /// Логин уникален только внутри клуба, а запрос приходит без клуба. Поэтому берётся только
    /// активная учётка и только если совпадение одно: при совпадении в нескольких клубах пароль
    /// не сбрасывается никому (как будто учётки нет), а не случайному из них.
    /// </summary>
    private async Task<StaffUserEntity?> ResolveStaffAsync(string userNameOrEmail, CancellationToken cancellationToken)
    {
        var normalizedUserName = userNameOrEmail.ToUpperInvariant();
        var byUserName = await db.StaffUsers
            .Where(user => user.NormalizedUserName == normalizedUserName && user.IsActive)
            .Take(2)
            .ToListAsync(cancellationToken);
        if (byUserName.Count > 0)
        {
            return byUserName.Count == 1 ? byUserName[0] : null;
        }

        var loweredEmail = userNameOrEmail.ToLowerInvariant();
        var byEmail = await db.StaffUsers
            .Where(user => user.Email != null && user.Email.ToLower() == loweredEmail && user.IsActive)
            .Take(2)
            .ToListAsync(cancellationToken);
        return byEmail.Count == 1 ? byEmail[0] : null;
    }

    private static ResetPasswordByEmailStatus ToResetStatus(PhoneOtpCheckStatus status) => status switch
    {
        PhoneOtpCheckStatus.Expired => ResetPasswordByEmailStatus.Expired,
        PhoneOtpCheckStatus.TooManyAttempts => ResetPasswordByEmailStatus.TooManyAttempts,
        PhoneOtpCheckStatus.InvalidCode => ResetPasswordByEmailStatus.InvalidCode,
        _ => ResetPasswordByEmailStatus.NoActiveCode,
    };
}
