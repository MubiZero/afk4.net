using AFK4.Platform.Api.Data;
using AFK4.Platform.Api.Identity.PhoneOtp;
using AFK4.Platform.Api.Players;
using AFK4.Shared.Contracts.Identity;
using Microsoft.AspNetCore.Identity;
using Microsoft.EntityFrameworkCore;

namespace AFK4.Platform.Api.Identity;

/// <summary>
/// Сетевой PIN целиком: как его задают и как его проверяют.
///
/// Хранится он ровно так же, как раньше хранился клубный, — хешем `PasswordHasher`, — но лежит на
/// личности, и это меняет всё остальное: задать его может только сам человек, а сработает он в
/// любом клубе сети. Клубного PIN, назначенного администратором, больше нет: это был бы чужой ключ от чужих
/// клубов.
/// </summary>
public sealed class EfPlatformPinService(
    PlatformDbContext dbContext,
    EfPlayerClubMembershipService clubMemberships,
    OpaquePlatformPersonTokenService tokenService,
    PhoneKeyedOtpStore otpStore,
    PersonCodeSms codeSms,
    TimeProvider timeProvider,
    ILogger<EfPlatformPinService> logger)
{
    private static readonly PasswordHasher<PlatformPersonEntity> PinHasher = new();

    /// <summary>
    /// Задаёт PIN. Первый — без доказательств: человек вошёл в приложение по коду, а сменить им номер
    /// сразу не даст выдержка свежего PIN (<see cref="PhoneChangeOptions.FreshPinHold"/>). Заданный
    /// меняется нынешним PIN или кодом из SMS на номер аккаунта, см. <see cref="SetMyPinRequest"/>.
    /// </summary>
    public async Task<SetPinResult> SetAsync(
        Guid platformPersonId, SetMyPinRequest request, CancellationToken cancellationToken)
    {
        if (!PinFormat.IsWellFormed(request.Pin))
        {
            return new SetPinResult(SetPinStatus.InvalidPin);
        }

        var person = await dbContext.PlatformPersons.SingleOrDefaultAsync(
            candidate => candidate.PlatformPersonId == platformPersonId, cancellationToken);
        if (person is null)
        {
            return new SetPinResult(SetPinStatus.PersonNotFound);
        }

        var now = timeProvider.GetUtcNow();
        if (person.PinHash is not null)
        {
            if (!string.IsNullOrEmpty(request.Code))
            {
                var check = await otpStore.ConsumeAsync(
                    AccountPhone(person), PlatformPhoneOtpPurpose.PinReset, request.Code, cancellationToken);
                if (check.Status != PhoneOtpCheckStatus.Confirmed)
                {
                    return new SetPinResult(SetPinStatus.CodeRefused, check);
                }
            }
            else if (string.IsNullOrEmpty(request.CurrentPin))
            {
                // Пустой нынешний PIN не засчитывается промахом: это забывший, а не подбирающий.
                return new SetPinResult(SetPinStatus.CurrentPinRequired);
            }
            else if (!await CheckPinAsync(dbContext, person, request.CurrentPin, now, cancellationToken))
            {
                return new SetPinResult(SetPinStatus.CurrentPinRefused);
            }
        }

        person.PinHash = PinHasher.HashPassword(person, request.Pin);
        person.PinSetAtUtc = now;

        // Блокировка снимается вместе с новым PIN. Пять чужих неверных попыток у ПК запирают
        // самопосадку на четверть часа, и человек, пришедший в приложение именно за этим, обязан
        // выйти из неё сам — иначе наказан тот, кого подбирали, а не тот, кто подбирал.
        person.PinFailedCount = 0;
        person.PinLockedUntilUtc = null;
        person.UpdatedAtUtc = now;
        await dbContext.SaveChangesAsync(cancellationToken);

        return new SetPinResult(SetPinStatus.Updated);
    }

    /// <summary>Код для смены забытого PIN уходит на номер аккаунта: доказать себя можно только им.</summary>
    public async Task<PersonCodeSmsResult?> SendResetCodeAsync(
        Guid platformPersonId, CancellationToken cancellationToken)
    {
        var person = await dbContext.PlatformPersons.AsNoTracking().SingleOrDefaultAsync(
            candidate => candidate.PlatformPersonId == platformPersonId && candidate.IsActive, cancellationToken);
        return person is null
            ? null
            : await codeSms.SendAsync(person, AccountPhone(person), PlatformPhoneOtpPurpose.PinReset, cancellationToken);
    }

    /// <summary>Номер в хранимой форме E.164 всегда нормализуется; пустой вариант здесь невозможен.</summary>
    private static string AccountPhone(PlatformPersonEntity person) =>
        PhoneNumberNormalizer.Normalize(person.PhoneNumber)!;

    /// <summary>
    /// Проверяет PIN и впускает человека в названный клуб, открывая счёт, если его ещё нет.
    /// Любая неудача возвращается одним и тем же <see cref="PinSignInStatus.Refused"/>: причина
    /// отказа — это ответ на вопрос «есть ли у этого номера аккаунт», и его никто не получает.
    /// </summary>
    public async Task<PinSignInResult> SignInAsync(
        Guid organizationId,
        string? rawPhone,
        string? pin,
        Guid? branchId,
        CancellationToken cancellationToken)
    {
        var authentication = await AuthenticateAsync(organizationId, rawPhone, pin, branchId, cancellationToken);
        return authentication.Status == PinSignInStatus.SignedIn
            ? PinSignInResult.SignedIn(
                await tokenService.IssueAsync(authentication.Person!, authentication.Account, cancellationToken))
            : PinSignInResult.Refused;
    }

    /// <summary>
    /// То же, что <see cref="SignInAsync"/>, но без выдачи токенов: вход на игровом ПК сначала
    /// проверяет, что вошедшему есть что открыть на этой машине, и только потом выдаёт токены,
    /// привязанные к ней. Отказ — тот же единый <see cref="PinSignInStatus.Refused"/>.
    /// </summary>
    public async Task<PinAuthenticationResult> AuthenticateAsync(
        Guid organizationId,
        string? rawPhone,
        string? pin,
        Guid? branchId,
        CancellationToken cancellationToken)
    {
        var normalizedPhone = PhoneNumberNormalizer.Normalize(rawPhone);
        if (normalizedPhone is null || string.IsNullOrEmpty(pin))
        {
            return PinAuthenticationResult.Refused;
        }

        var phoneNumber = PhoneNumberNormalizer.ToE164(normalizedPhone);
        var person = await dbContext.PlatformPersons.SingleOrDefaultAsync(
            candidate => candidate.PhoneNumber == phoneNumber, cancellationToken);

        // Ни одна из этих причин наружу не выходит: «нет такого номера» и «PIN не задан» —
        // это ответы на вопрос, кто в этой сети играет.
        //
        // Сетевого запрета среди причин нет намеренно. Дверь, отвечающая запрещённому иначе,
        // превращает экран игрового ПК в справочник «кто в этой сети под запретом» — то есть
        // заодно и «кто в этой сети есть». Запрет держится на действиях: войти запрещённый
        // войдёт и увидит свои деньги и причину, а начать на них новое не сможет ничем
        // (см. PlayerAuthenticationMiddleware).
        if (person is null
            || !person.IsActive
            || person.PinHash is null)
        {
            return PinAuthenticationResult.Refused;
        }

        if (!await CheckPinAsync(dbContext, person, pin, timeProvider.GetUtcNow(), cancellationToken))
        {
            return PinAuthenticationResult.Refused;
        }

        await clubMemberships.ClaimCounterCardsAsync(person, cancellationToken);

        // Человек стоит у ПК этого клуба — дальше него это уже не «полистать витрину», а приход.
        // Счёт открывается здесь же, если его не было: тот же путь, что у первого действия (Ф3).
        var membership = await clubMemberships.EnsureAsync(
            person.PlatformPersonId, organizationId, branchId, cancellationToken);
        if (membership.Account is null)
        {
            // Верный PIN, но клуба назвать не смогли: несколько филиалов и ни одного счёта, либо
            // клуба нет вовсе. Отказ тот же самый — сказать «PIN верный, но…» значит подтвердить
            // подбирающему, что PIN он угадал.
            logger.LogWarning(
                "PIN accepted but the club account could not be opened for organization {OrganizationId}: {Error}.",
                organizationId,
                membership.Error);
            return PinAuthenticationResult.Refused;
        }

        return PinAuthenticationResult.Authenticated(person, membership.Account);
    }

    /// <summary>
    /// Сверяет PIN с учётом блокировки и ведёт счётчик промахов на личности; всё сохраняет сам.
    /// Одно правило для ПК и для смены номера: иначе подбор шёл бы через ту дверь, где счётчика нет.
    /// </summary>
    public static async Task<bool> CheckPinAsync(
        PlatformDbContext db, PlatformPersonEntity person, string pin, DateTimeOffset now, CancellationToken cancellationToken)
    {
        var counted = await AttemptCounter.ChangeAsync(db, person, row =>
        {
            if (row.PinHash is null
                || AttemptCounter.Lockout(row.PinFailedCount, row.PinLockedUntilUtc, now) is not { } next)
            {
                return false;
            }

            (row.PinFailedCount, row.PinLockedUntilUtc) = next;
            row.UpdatedAtUtc = now;
            return true;
        }, cancellationToken);
        if (!counted
            || PinHasher.VerifyHashedPassword(person, person.PinHash!, pin) == PasswordVerificationResult.Failed)
        {
            return false;
        }

        await AttemptCounter.ChangeAsync(db, person, row =>
        {
            row.PinFailedCount = 0;
            row.PinLockedUntilUtc = null;
            return true;
        }, cancellationToken);
        return true;
    }
}
