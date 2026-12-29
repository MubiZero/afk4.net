using AFK4.Platform.Api.Data;
using AFK4.Platform.Api.Platform.Tenancy;
using AFK4.Shared.Contracts.Identity;
using Microsoft.AspNetCore.Identity;
using Microsoft.EntityFrameworkCore;

namespace AFK4.Platform.Api.Identity;

public enum StaffPinCheck
{
    Matched,
    Wrong,
    Locked
}

public sealed class PasswordHashingStaffCredentialService(
    PlatformDbContext dbContext,
    IStaffTokenService tokenService,
    TimeProvider timeProvider)
{
    private readonly PasswordHasher<StaffUserEntity> passwordHasher = new();

    public async Task<StaffSignInOutcome> SignInAsync(
        StaffSignInRequest request,
        CancellationToken cancellationToken)
    {
        if (request.OrganizationId == Guid.Empty ||
            string.IsNullOrWhiteSpace(request.UserName) ||
            string.IsNullOrWhiteSpace(request.Password))
        {
            return StaffSignInOutcome.Rejected;
        }

        var user = await ResolveOrgUserAsync(request.OrganizationId, request.UserName, cancellationToken);
        if (user is null)
        {
            return StaffSignInOutcome.Rejected;
        }

        return await VerifyAndIssueAsync(user, request.Password, cancellationToken);
    }

    /// <summary>
    /// Проверить пароль и выдать вход, считая промахи.
    ///
    /// Без счёта промахов короткий пароль перебирается за часы: ограничение частоты стоит на
    /// адресе, а адресов у перебирающего столько, сколько он захочет купить. Счёт живёт на самой
    /// учётной записи, поэтому от смены адреса не спасает.
    /// </summary>
    private async Task<StaffSignInOutcome> VerifyAndIssueAsync(
        StaffUserEntity user,
        string password,
        CancellationToken cancellationToken)
    {
        var now = timeProvider.GetUtcNow();
        if (!await TryCountAttemptAsync(dbContext, user, now, cancellationToken))
        {
            return StaffSignInOutcome.Locked;
        }

        var result = passwordHasher.VerifyHashedPassword(user, user.PasswordHash, password);
        if (result == PasswordVerificationResult.Failed)
        {
            return user.FailedPasswordAttempts >= CredentialLockoutLimits.MaxFailedAttempts
                ? StaffSignInOutcome.Locked
                : StaffSignInOutcome.Rejected;
        }

        await ClearAttemptsAsync(dbContext, user, cancellationToken);
        return StaffSignInOutcome.Success(await tokenService.IssueAsync(user, cancellationToken));
    }

    /// <summary>
    /// ПИН сотрудника вне входа (подпись расхождения смены): тот же счётчик попыток и тот же замок, что у
    /// входа, иначе подбор шёл бы через дверь без счётчика. Всё сохраняет сам — звать вне чужой транзакции.
    /// </summary>
    public static async Task<StaffPinCheck> CheckPinAsync(
        PlatformDbContext db, StaffUserEntity user, string pin, DateTimeOffset now, CancellationToken cancellationToken)
    {
        if (!await TryCountAttemptAsync(db, user, now, cancellationToken))
        {
            return StaffPinCheck.Locked;
        }

        if (new PasswordHasher<StaffUserEntity>().VerifyHashedPassword(user, user.PasswordHash, pin) == PasswordVerificationResult.Failed)
        {
            return StaffPinCheck.Wrong;
        }

        await ClearAttemptsAsync(db, user, cancellationToken);
        return StaffPinCheck.Matched;
    }

    /// <summary>Засчитывает попытку до сверки пароля; false — учётная запись заперта.</summary>
    private static Task<bool> TryCountAttemptAsync(
        PlatformDbContext db, StaffUserEntity user, DateTimeOffset now, CancellationToken cancellationToken) =>
        AttemptCounter.ChangeAsync(db, user, row =>
        {
            if (AttemptCounter.Lockout(row.FailedPasswordAttempts, row.PasswordLockedUntilUtc, now) is not { } next)
            {
                return false;
            }

            (row.FailedPasswordAttempts, row.PasswordLockedUntilUtc) = next;
            return true;
        }, cancellationToken);

    /// <summary>
    /// Верный пароль снимает счёт: иначе пять промахов за месяц однажды запрут того, кто каждый раз
    /// заходил успешно.
    /// </summary>
    private static Task ClearAttemptsAsync(PlatformDbContext db, StaffUserEntity user, CancellationToken cancellationToken) =>
        AttemptCounter.ChangeAsync(db, user, row =>
        {
            row.FailedPasswordAttempts = 0;
            row.PasswordLockedUntilUtc = null;
            return true;
        }, cancellationToken);

    /// <param name="organizationId">
    /// Организация, в которой искать учётную запись, или <c>null</c> — «искать по всей сети».
    /// Второе нужно мастеру установки: он входит до того, как организация известна, и именно
    /// из ответа её и узнаёт. Сотрудник, работающий в нескольких клубах, при этом получает
    /// список на выбор — ровно тот случай, ради которого заведён
    /// <see cref="StaffLoginResolution.Clubs"/>.
    /// </param>
    public async Task<StaffLoginResolution> SignInByLoginAsync(
        Guid? organizationId,
        StaffSignInByLoginRequest request,
        CancellationToken cancellationToken)
    {
        if (string.IsNullOrWhiteSpace(request.Login) ||
            string.IsNullOrWhiteSpace(request.Password))
        {
            return StaffLoginResolution.None;
        }

        var normalizedLogin = request.Login.Trim().ToUpperInvariant();
        var loweredLogin = request.Login.Trim().ToLowerInvariant();
        // Не AsNoTracking: промахи по паролю здесь записываются на учётные записи.
        var candidates = await dbContext.StaffUsers
            // organizationId == null — вход из мастера установки, где организация ещё не
            // известна. Перебором это не становится: в matched попадают только те записи,
            // для которых пароль уже сошёлся, поэтому наружу уходят имена клубов, где эта же
            // пара логин/пароль и так работает.
            .Where(candidate => (organizationId == null || candidate.OrganizationId == organizationId) &&
                candidate.IsActive &&
                (candidate.NormalizedUserName == normalizedLogin ||
                 (candidate.Email != null && candidate.Email.ToLower() == loweredLogin)))
            .ToListAsync(cancellationToken);

        var now = timeProvider.GetUtcNow();
        var matched = new List<(Guid OrganizationId, Guid StaffUserId)>();
        var anyLocked = false;
        foreach (var candidate in candidates)
        {
            // Запертую учётную запись даже не проверяем: иначе пятнадцать минут ожидания можно
            // было бы пересидеть, заходя этим же логином из мастера.
            if (!await TryCountAttemptAsync(dbContext, candidate, now, cancellationToken))
            {
                anyLocked = true;
                continue;
            }

            var result = passwordHasher.VerifyHashedPassword(candidate, candidate.PasswordHash, request.Password);
            if (result != PasswordVerificationResult.Failed)
            {
                matched.Add((candidate.OrganizationId, candidate.StaffUserId));
                await ClearAttemptsAsync(dbContext, candidate, cancellationToken);
                continue;
            }

            anyLocked |= candidate.FailedPasswordAttempts >= CredentialLockoutLimits.MaxFailedAttempts;
        }

        var matchedOrgIds = matched.Select(entry => entry.OrganizationId).Distinct().ToList();

        if (matchedOrgIds.Count == 0)
        {
            return anyLocked ? StaffLoginResolution.Locked : StaffLoginResolution.None;
        }

        if (matchedOrgIds.Count == 1)
        {
            // We already verified this exact account above. Issue the token directly
            // instead of re-resolving by login — re-resolution would pick the wrong
            // user when a username collides with another account's email.
            var staffUserId = matched.First(entry => entry.OrganizationId == matchedOrgIds[0]).StaffUserId;
            var user = await dbContext.StaffUsers
                .FirstOrDefaultAsync(candidate => candidate.StaffUserId == staffUserId, cancellationToken);
            if (user is null)
            {
                return StaffLoginResolution.None;
            }

            var signedIn = await tokenService.IssueAsync(user, cancellationToken);
            return new StaffLoginResolution(signedIn, Array.Empty<StaffSignInClubChoice>());
        }

        var clubs = await dbContext.Organizations
            .AsNoTracking()
            .Where(organization => matchedOrgIds.Contains(organization.OrganizationId))
            .Select(organization => new StaffSignInClubChoice(organization.OrganizationId, organization.Name))
            .ToListAsync(cancellationToken);
        return new StaffLoginResolution(null, clubs);
    }

    // Resolves an active staff user in the org by username first, then by email
    // (case-insensitive), then by verified phone. Username/email win on the pathological
    // collision; the phone branch only fires when the input parses as an international number,
    // so a normal login never accidentally matches a phone. Similar to
    // EfStaffPasswordResetService.ResolveStaffAsync, but org-scoped and IsActive-filtered.
    private async Task<StaffUserEntity?> ResolveOrgUserAsync(
        Guid organizationId, string loginOrEmail, CancellationToken cancellationToken)
    {
        var normalizedUserName = loginOrEmail.Trim().ToUpperInvariant();
        var byUserName = await dbContext.StaffUsers.SingleOrDefaultAsync(
            candidate =>
                candidate.OrganizationId == organizationId &&
                candidate.NormalizedUserName == normalizedUserName &&
                candidate.IsActive,
            cancellationToken);
        if (byUserName is not null)
        {
            return byUserName;
        }

        var loweredEmail = loginOrEmail.Trim().ToLowerInvariant();
        var byEmail = await dbContext.StaffUsers.FirstOrDefaultAsync(
            candidate =>
                candidate.OrganizationId == organizationId &&
                candidate.Email != null &&
                candidate.Email.ToLower() == loweredEmail &&
                candidate.IsActive,
            cancellationToken);
        if (byEmail is not null)
        {
            return byEmail;
        }

        // Phone-first sign-in (Operator/Wizard send the full E.164 digits as the login). Match only
        // a verified phone so an unconfirmed number can't be used to sign in — parity with the
        // dedicated SignInByPhoneAsync path.
        var normalizedPhone = PhoneNumberNormalizer.Normalize(loginOrEmail);
        if (normalizedPhone is null)
        {
            return null;
        }

        return await dbContext.StaffUsers.FirstOrDefaultAsync(
            candidate =>
                candidate.OrganizationId == organizationId &&
                candidate.NormalizedPhone == normalizedPhone &&
                candidate.PhoneVerifiedAtUtc != null &&
                candidate.IsActive,
            cancellationToken);
    }

    public async Task<StaffSignInOutcome> SignInByPhoneAsync(
        StaffSignInByPhoneRequest request,
        CancellationToken cancellationToken)
    {
        if (string.IsNullOrWhiteSpace(request.PhoneNumber) ||
            string.IsNullOrWhiteSpace(request.Password))
        {
            return StaffSignInOutcome.Rejected;
        }

        var normalizedPhone = PhoneNumberNormalizer.Normalize(request.PhoneNumber);
        if (normalizedPhone is null)
        {
            return StaffSignInOutcome.Rejected;
        }

        // Не AsNoTracking: промах по паролю здесь записывается на учётную запись.
        var user = await dbContext.StaffUsers
            .FirstOrDefaultAsync(
                candidate => candidate.NormalizedPhone == normalizedPhone
                    && candidate.PhoneVerifiedAtUtc != null
                    && candidate.IsActive,
                cancellationToken);

        return user is null
            ? StaffSignInOutcome.Rejected
            : await VerifyAndIssueAsync(user, request.Password, cancellationToken);
    }
}
