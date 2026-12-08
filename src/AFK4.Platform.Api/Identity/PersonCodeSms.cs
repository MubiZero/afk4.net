using AFK4.Platform.Api.Data;
using AFK4.Platform.Api.Identity.PhoneOtp;
using AFK4.Platform.Api.Notifications;
using AFK4.Shared.Contracts.Notifications;
using Microsoft.Extensions.Options;

namespace AFK4.Platform.Api.Identity;

public enum PersonCodeSmsStatus
{
    Sent,
    CooldownActive,
    RateLimited,
    SmsFailed,
}

/// <param name="RetryAfterSeconds">Сколько ждать до нового кода; только при <see cref="PersonCodeSmsStatus.CooldownActive"/>.</param>
public sealed record PersonCodeSmsResult(PersonCodeSmsStatus Status, int RetryAfterSeconds = 0);

/// <summary>
/// Код из SMS человеку, который уже вошёл в приложение: на новый номер при смене номера, на номер
/// аккаунта при сбросе забытого PIN. Личность известна, поэтому SMS идёт на её языке.
/// </summary>
public sealed class PersonCodeSms(
    PhoneKeyedOtpStore otpStore,
    INotificationService notifications,
    IOptions<NotificationOptions> notificationOptions)
{
    /// <param name="normalizedPhone">Номер в форме <see cref="PhoneNumberNormalizer"/>: только цифры.</param>
    public async Task<PersonCodeSmsResult> SendAsync(
        PlatformPersonEntity person,
        string normalizedPhone,
        PlatformPhoneOtpPurpose purpose,
        CancellationToken cancellationToken)
    {
        var issued = await otpStore.IssueAsync(normalizedPhone, purpose, cancellationToken);
        switch (issued.Status)
        {
            case PhoneOtpIssueStatus.CooldownActive:
                return new PersonCodeSmsResult(PersonCodeSmsStatus.CooldownActive, issued.RetryAfterSeconds);
            case PhoneOtpIssueStatus.RateLimited:
                return new PersonCodeSmsResult(PersonCodeSmsStatus.RateLimited);
        }

        var delivery = await notifications.SendNowAsync(
            new NotificationRequest(
                TemplateKey: NotificationTemplateKeys.PlayerPhoneVerification,
                Category: NotificationCategory.Transactional,
                Recipient: new NotificationRecipient(
                    Locale: person.PreferredLocale ?? notificationOptions.Value.DefaultLocale,
                    PhoneNumber: PhoneNumberNormalizer.ToE164(normalizedPhone)),
                Tokens: new Dictionary<string, string>
                {
                    ["code"] = issued.Code!,
                    ["expiresInMinutes"] = otpStore.ExpiresInMinutes.ToString(),
                    ["displayName"] = person.DisplayName,
                },
                IdempotencyKey: $"person-code:{issued.OtpId:N}",
                PreferredChannels: [NotificationChannel.Sms]),
            cancellationToken);

        return new PersonCodeSmsResult(delivery.Delivered ? PersonCodeSmsStatus.Sent : PersonCodeSmsStatus.SmsFailed);
    }
}
