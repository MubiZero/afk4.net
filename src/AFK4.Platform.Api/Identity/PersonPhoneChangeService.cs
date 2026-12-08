using System.Data;
using System.Text.Json;
using AFK4.Platform.Api.Audit;
using AFK4.Platform.Api.Data;
using AFK4.Platform.Api.Identity.PhoneOtp;
using AFK4.Platform.Api.Notifications;
using AFK4.Shared.Contracts.Notifications;
using AFK4.Shared.Contracts.Sessions;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Options;

namespace AFK4.Platform.Api.Identity;

public enum PhoneChangeStatus
{
    CodeSent,
    Changed,
    PersonNotFound,
    InvalidPhone,
    SamePhone,
    PinNotSet,
    PinTooFresh,
    PinRefused,
    ActiveSession,
    CooldownActive,
    RateLimited,
    SmsFailed,
    InvalidCode,
    CodeExpired,
    NoActiveCode,
    TooManyAttempts,
    PhoneTaken,
    Conflict,
}

/// <param name="Person">Личность после смены; только при <see cref="PhoneChangeStatus.Changed"/>.</param>
/// <param name="RetryAfterSeconds">Сколько ждать: до нового кода или до конца выдержки свежего PIN.</param>
public sealed record PhoneChangeResult(
    PhoneChangeStatus Status,
    PlatformPersonEntity? Person = null,
    int RemainingAttempts = 0,
    int RetryAfterSeconds = 0,
    int ExpiresInSeconds = 0);

/// <summary>
/// Смена номера аккаунта: сам человек (код на новый номер и PIN) или поддержка (причина и проверка
/// личности). Номер и есть ключ входа, поэтому правила у обоих путей одни и живут здесь.
///
/// Карточки клубов, подшитые к личности, получают новый номер в той же транзакции: иначе клуб искал
/// бы гостя по старому номеру. Деньги не трогаются: счета остаются теми же, меняется только номер.
///
/// От угона: PIN считает промахи тем же счётчиком, что вход на ПК; свежим PIN номер не меняют
/// (<see cref="PhoneChangeOptions.FreshPinHold"/>); во время сессии за ПК номер не меняется; прежний
/// номер получает SMS о смене; смена и отказы на ней пишутся в журнал.
/// </summary>
public sealed class PersonPhoneChangeService(
    PlatformDbContext db,
    PhoneKeyedOtpStore otpStore,
    PersonCodeSms codeSms,
    INotificationService notifications,
    IAuditRecordStager auditStager,
    TimeProvider timeProvider,
    IOptions<NotificationOptions> notificationOptions,
    IOptions<PhoneChangeOptions> phoneChangeOptions)
{
    private const string PhoneUniqueIndex = "IX_platform_persons_PhoneNumber";

    private readonly NotificationOptions notificationOptions = notificationOptions.Value;
    private readonly TimeSpan freshPinHold = phoneChangeOptions.Value.FreshPinHold;

    /// <summary>
    /// Шлёт код на новый номер. Занятость номера здесь не проверяется: ответ «занят» без кода
    /// превратил бы смену номера в справочник «у кого есть аккаунт». Её узнаёт только тот, кто код
    /// с этого номера прочитал.
    /// </summary>
    public async Task<PhoneChangeResult> StartAsync(
        Guid platformPersonId, string? rawPhone, CancellationToken cancellationToken)
    {
        var normalizedPhone = PhoneNumberNormalizer.Normalize(rawPhone);
        if (normalizedPhone is null)
        {
            return new PhoneChangeResult(PhoneChangeStatus.InvalidPhone);
        }

        var person = await db.PlatformPersons.AsNoTracking().SingleOrDefaultAsync(
            candidate => candidate.PlatformPersonId == platformPersonId && candidate.IsActive, cancellationToken);
        if (person is null)
        {
            return new PhoneChangeResult(PhoneChangeStatus.PersonNotFound);
        }

        // Всё, что известно до кода, отказывается до кода: SMS, после которой всё равно откажут,
        // стоит денег и путает человека.
        if (person.PhoneNumber == PhoneNumberNormalizer.ToE164(normalizedPhone))
        {
            return new PhoneChangeResult(PhoneChangeStatus.SamePhone);
        }

        if (person.PinHash is null)
        {
            return new PhoneChangeResult(PhoneChangeStatus.PinNotSet);
        }

        if (FreshPinRefusal(person) is { } fresh)
        {
            return fresh;
        }

        if (await HasOpenSessionAsync(platformPersonId, cancellationToken))
        {
            return new PhoneChangeResult(PhoneChangeStatus.ActiveSession);
        }

        var sent = await codeSms.SendAsync(person, normalizedPhone, PlatformPhoneOtpPurpose.PhoneChange, cancellationToken);
        return sent.Status switch
        {
            PersonCodeSmsStatus.Sent => new PhoneChangeResult(
                PhoneChangeStatus.CodeSent,
                RetryAfterSeconds: otpStore.ResendAfterSeconds,
                ExpiresInSeconds: otpStore.ExpiresInSeconds),
            PersonCodeSmsStatus.CooldownActive => new PhoneChangeResult(
                PhoneChangeStatus.CooldownActive, RetryAfterSeconds: sent.RetryAfterSeconds),
            PersonCodeSmsStatus.RateLimited => new PhoneChangeResult(PhoneChangeStatus.RateLimited),
            _ => new PhoneChangeResult(PhoneChangeStatus.SmsFailed),
        };
    }

    /// <summary>Отказ, пока PIN моложе выдержки; иначе <c>null</c>.</summary>
    private PhoneChangeResult? FreshPinRefusal(PlatformPersonEntity person)
    {
        if (person.PinSetAtUtc is not { } setAt)
        {
            return null;
        }

        var left = setAt + freshPinHold - timeProvider.GetUtcNow();
        return left > TimeSpan.Zero
            ? new PhoneChangeResult(PhoneChangeStatus.PinTooFresh, RetryAfterSeconds: (int)Math.Ceiling(left.TotalSeconds))
            : null;
    }

    /// <summary>
    /// PIN сверяется раньше кода: промах PIN не сжигает попытку кода, а код, прочитанный с чужого
    /// телефона, без PIN владельца ничего не меняет.
    /// </summary>
    public async Task<PhoneChangeResult> ConfirmAsync(
        Guid platformPersonId, string? rawPhone, string? code, string? pin, CancellationToken cancellationToken)
    {
        var normalizedPhone = PhoneNumberNormalizer.Normalize(rawPhone);
        if (normalizedPhone is null)
        {
            return new PhoneChangeResult(PhoneChangeStatus.InvalidPhone);
        }

        var newPhone = PhoneNumberNormalizer.ToE164(normalizedPhone);
        var result = await InTransactionAsync(async () =>
        {
            var person = await db.PlatformPersons.SingleOrDefaultAsync(
                candidate => candidate.PlatformPersonId == platformPersonId && candidate.IsActive, cancellationToken);
            if (person is null)
            {
                return new PhoneChangeResult(PhoneChangeStatus.PersonNotFound);
            }

            if (person.PhoneNumber == newPhone)
            {
                return new PhoneChangeResult(PhoneChangeStatus.SamePhone);
            }

            if (person.PinHash is null)
            {
                return new PhoneChangeResult(PhoneChangeStatus.PinNotSet);
            }

            if (FreshPinRefusal(person) is { } fresh)
            {
                return fresh;
            }

            if (await HasOpenSessionAsync(platformPersonId, cancellationToken))
            {
                return new PhoneChangeResult(PhoneChangeStatus.ActiveSession);
            }

            if (!EfPlatformPinService.CheckPin(person, pin ?? string.Empty, timeProvider.GetUtcNow()))
            {
                StageAudit(AuditActionNames.ChangeOwnPhone, person, AuditOutcome.Denied, null,
                    new { Reason = PhoneChangeStatus.PinRefused.ToString(), NewPhone = newPhone });
                await db.SaveChangesAsync(cancellationToken);
                return new PhoneChangeResult(PhoneChangeStatus.PinRefused);
            }

            var check = await otpStore.ConsumeAsync(
                normalizedPhone, PlatformPhoneOtpPurpose.PhoneChange, code ?? string.Empty, cancellationToken);
            if (check.Status != PhoneOtpCheckStatus.Confirmed)
            {
                // Счётчик промахов PIN обнулился верным PIN: сохраняем и его вместе с промахом кода.
                await db.SaveChangesAsync(cancellationToken);
                return new PhoneChangeResult(
                    check.Status switch
                    {
                        PhoneOtpCheckStatus.InvalidCode => PhoneChangeStatus.InvalidCode,
                        PhoneOtpCheckStatus.Expired => PhoneChangeStatus.CodeExpired,
                        PhoneOtpCheckStatus.TooManyAttempts => PhoneChangeStatus.TooManyAttempts,
                        _ => PhoneChangeStatus.NoActiveCode,
                    },
                    RemainingAttempts: check.RemainingAttempts);
            }

            return await ApplyAsync(
                person, newPhone, phoneVerified: true, AuditActionNames.ChangeOwnPhone, actorPlatformAdminUserId: null,
                reason: null, cancellationToken);
        }, cancellationToken);

        return result;
    }

    /// <summary>
    /// Смена поддержкой: SIM потеряна, кода и PIN нет. Новый номер не объявляется подтверждённым:
    /// его подтвердит первый вход по коду. Все входы обрываются: открытое приложение на потерянном
    /// телефоне больше ничего не может.
    /// </summary>
    public async Task<PhoneChangeResult> ChangeBySupportAsync(
        Guid platformPersonId,
        string? rawPhone,
        string reason,
        Guid? actorPlatformAdminUserId,
        CancellationToken cancellationToken)
    {
        var normalizedPhone = PhoneNumberNormalizer.Normalize(rawPhone);
        if (normalizedPhone is null)
        {
            return new PhoneChangeResult(PhoneChangeStatus.InvalidPhone);
        }

        var newPhone = PhoneNumberNormalizer.ToE164(normalizedPhone);
        return await InTransactionAsync(async () =>
        {
            var person = await db.PlatformPersons.SingleOrDefaultAsync(
                candidate => candidate.PlatformPersonId == platformPersonId && candidate.IsActive, cancellationToken);
            if (person is null)
            {
                return new PhoneChangeResult(PhoneChangeStatus.PersonNotFound);
            }

            if (person.PhoneNumber == newPhone)
            {
                return new PhoneChangeResult(PhoneChangeStatus.SamePhone);
            }

            if (await HasOpenSessionAsync(platformPersonId, cancellationToken))
            {
                return new PhoneChangeResult(PhoneChangeStatus.ActiveSession);
            }

            db.PlatformPersonAccessTokens.RemoveRange(
                db.PlatformPersonAccessTokens.Where(token => token.PlatformPersonId == platformPersonId));
            db.PlatformPersonRefreshTokens.RemoveRange(
                db.PlatformPersonRefreshTokens.Where(token => token.PlatformPersonId == platformPersonId));

            return await ApplyAsync(
                person, newPhone, phoneVerified: false, AuditActionNames.ChangePersonPhone, actorPlatformAdminUserId,
                reason, cancellationToken);
        }, cancellationToken);
    }

    private async Task<PhoneChangeResult> ApplyAsync(
        PlatformPersonEntity person,
        string newPhone,
        bool phoneVerified,
        string auditAction,
        Guid? actorPlatformAdminUserId,
        string? reason,
        CancellationToken cancellationToken)
    {
        var oldPhone = person.PhoneNumber;
        if (await db.PlatformPersons.AnyAsync(
                candidate => candidate.PhoneNumber == newPhone && candidate.PlatformPersonId != person.PlatformPersonId,
                cancellationToken))
        {
            StageAudit(auditAction, person, AuditOutcome.Denied, actorPlatformAdminUserId,
                new { Reason = PhoneChangeStatus.PhoneTaken.ToString(), NewPhone = newPhone });
            await db.SaveChangesAsync(cancellationToken);
            return new PhoneChangeResult(PhoneChangeStatus.PhoneTaken);
        }

        var now = timeProvider.GetUtcNow();
        person.PhoneNumber = newPhone;
        person.PhoneVerifiedAtUtc = phoneVerified ? now : null;
        person.UpdatedAtUtc = now;

        // Закрытые карточки тоже: номер на них всё равно номер этого человека, и после смены он не
        // должен находить по старому номеру чужого.
        var accounts = await db.PlayerAccounts
            .Where(account => account.PlatformPersonId == person.PlatformPersonId)
            .ToListAsync(cancellationToken);
        foreach (var account in accounts)
        {
            account.PhoneNumber = newPhone;
        }

        StageAudit(auditAction, person, AuditOutcome.Succeeded, actorPlatformAdminUserId,
            new { OldPhone = oldPhone, NewPhone = newPhone, Reason = reason, ClubAccounts = accounts.Count });

        // Уведомление ставится в ту же транзакцию: смена без SMS на прежний номер была бы тихим угоном.
        await notifications.SendAsync(
            new NotificationRequest(
                TemplateKey: NotificationTemplateKeys.PlayerPhoneChanged,
                Category: NotificationCategory.Transactional,
                Recipient: new NotificationRecipient(
                    Locale: person.PreferredLocale ?? notificationOptions.DefaultLocale,
                    PhoneNumber: oldPhone),
                Tokens: new Dictionary<string, string>(),
                IdempotencyKey: $"person-phone-changed:{person.PlatformPersonId:N}:{now.ToUnixTimeMilliseconds()}",
                PreferredChannels: [NotificationChannel.Sms]),
            cancellationToken);

        await db.SaveChangesAsync(cancellationToken);
        return new PhoneChangeResult(PhoneChangeStatus.Changed, person);
    }

    private Task<bool> HasOpenSessionAsync(Guid platformPersonId, CancellationToken cancellationToken) =>
        db.Sessions.AnyAsync(
            session => session.PlayerAccountId != null
                && db.PlayerAccounts.Any(account => account.PlayerAccountId == session.PlayerAccountId
                    && account.PlatformPersonId == platformPersonId)
                && SessionStateNames.Open.Contains(session.State),
            cancellationToken);

    private void StageAudit(
        string action, PlatformPersonEntity person, string outcome, Guid? actorPlatformAdminUserId, object details) =>
        auditStager.Stage(new AuditRecordWriteRequest(
            Guid.Empty,
            null,
            null,
            action,
            "PlatformPerson",
            person.PlatformPersonId.ToString("D"),
            outcome,
            "PlatformApi",
            JsonSerializer.Serialize(details))
        {
            ActorPlatformAdminUserId = actorPlatformAdminUserId,
        });

    /// <summary>
    /// Serializable: две смены одного аккаунта или два аккаунта на один номер не проходят обе.
    /// Проигравшая откатывается целиком, вместе с погашенным кодом, и может повторить тем же кодом.
    /// </summary>
    private async Task<PhoneChangeResult> InTransactionAsync(
        Func<Task<PhoneChangeResult>> action, CancellationToken cancellationToken)
    {
        if (!db.Database.IsRelational())
        {
            // InMemory не знает транзакций; настоящую гонку проверяет Postgres-тест.
            return await action();
        }

        await using var transaction = await db.Database.BeginTransactionAsync(
            IsolationLevel.Serializable, cancellationToken);
        try
        {
            var result = await action();
            await transaction.CommitAsync(cancellationToken);
            return result;
        }
        catch (Exception exception) when (RelationalFailureClassifier.IsUniqueViolation(exception, PhoneUniqueIndex))
        {
            db.ChangeTracker.Clear();
            return new PhoneChangeResult(PhoneChangeStatus.PhoneTaken);
        }
        catch (Exception exception) when (RelationalFailureClassifier.IsSerializationFailure(exception))
        {
            db.ChangeTracker.Clear();
            return new PhoneChangeResult(PhoneChangeStatus.Conflict);
        }
    }
}
