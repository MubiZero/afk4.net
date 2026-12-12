using AFK4.Shared.Contracts.Identity;
using AFK4.Platform.Api.Data;
using AFK4.Platform.Api.Identity.PhoneOtp;
using AFK4.Platform.Api.Notifications;
using AFK4.Platform.Api.Platform.Entitlements;
using AFK4.Shared.Contracts.Notifications;
using Microsoft.AspNetCore.Identity;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Options;

namespace AFK4.Platform.Api.Identity;

/// <summary>
/// Приглашение сотрудника по номеру телефона. Руководитель называет номер и роли и видит
/// шестизначный код первого входа; SMS его дублирует. Человек вводит свой номер, код и придумывает
/// себе ПИН — и получает счёт с уже подтверждённым телефоном, то есть входит номером, как все.
///
/// Пороги те же, что у сброса пароля по телефону: код шестизначный, живёт сутки, умирает после
/// трёх неверных попыток. Второе приглашение на тот же номер гасит первое — иначе отозвать
/// ошибочное приглашение было бы нечем.
/// </summary>
public sealed class EfStaffInviteService(
    PlatformDbContext db,
    INotificationService notifications,
    IPhoneOtpGenerator codeGenerator,
    Sha256PhoneOtpHasher codeHasher,
    TimeProvider timeProvider,
    IOptions<NotificationOptions> options,
    EfPlanLimitGuard planLimitGuard)
{
    /// <summary>Сутки, а не неделя: шесть цифр, живущих неделю, перебираются спокойно.</summary>
    private static readonly TimeSpan InviteLifetime = TimeSpan.FromHours(24);

    internal const int MaxAttempts = 3;

    private static readonly char[] RoleSeparator = [','];

    private readonly PasswordHasher<StaffUserEntity> passwordHasher = new();
    private readonly NotificationOptions options = options.Value;

    // Срок, потолок попыток и сверка кода — те же правила, что у остальных одноразовых кодов.
    private readonly OtpCodes codes = new(
        db, codeHasher, codeGenerator, timeProvider, new PhoneOtpOptions { MaxAttempts = MaxAttempts });

    public async Task<StaffInviteCreateResult> CreateInviteAsync(
        Guid organizationId,
        Guid branchId,
        string userName,
        string displayName,
        string phoneNumber,
        string? email,
        IReadOnlyList<string> roleNames,
        CancellationToken cancellationToken)
    {
        var normalizedPhone = PhoneNumberNormalizer.Normalize(phoneNumber);
        if (normalizedPhone is null)
        {
            return StaffInviteCreateResult.Failed(
                "A valid phone number is required to send the invite.",
                StaffInviteErrorCodeNames.InvalidPhone);
        }

        var normalizedUserName = userName.Trim().ToUpperInvariant();
        var alreadyExists = await db.StaffUsers.AnyAsync(
            user => user.OrganizationId == organizationId && user.NormalizedUserName == normalizedUserName,
            cancellationToken);
        if (alreadyExists)
        {
            return StaffInviteCreateResult.Failed(
                "A staff user with this username already exists in the organization.",
                StaffInviteErrorCodeNames.UserNameTaken);
        }

        // Номер — глобальный вход сотрудника, и второй счёт на тот же номер сделал бы вход
        // неоднозначным. Приглашать человека, который уже работает, незачем: ему меняют роли.
        var phoneTaken = await db.StaffUsers.AnyAsync(
            user => user.NormalizedPhone == normalizedPhone
                && user.PhoneVerifiedAtUtc != null
                && user.IsActive,
            cancellationToken);
        if (phoneTaken)
        {
            return StaffInviteCreateResult.Failed(
                "This phone number already belongs to a staff member.",
                StaffInviteErrorCodeNames.PhoneTaken);
        }

        var planLimit = await planLimitGuard.CheckStaffUserAsync(organizationId, branchId, cancellationToken);
        if (planLimit is not null)
        {
            return StaffInviteCreateResult.PlanLimitReached(planLimit);
        }

        // Приглашали заново — старое гасим здесь же: два живых кода на один номер означают, что
        // отозвать ошибочное приглашение нечем.
        var previous = await db.StaffInvites
            .Where(invite => invite.NormalizedPhone == normalizedPhone && invite.AcceptedAtUtc == null)
            .ToListAsync(cancellationToken);
        db.StaffInvites.RemoveRange(previous);

        var roles = NormalizeRoles(roleNames);
        var now = timeProvider.GetUtcNow();
        var inviteId = Guid.NewGuid();
        var code = codeGenerator.Generate();
        var expiresAtUtc = now + InviteLifetime;
        var trimmedEmail = string.IsNullOrWhiteSpace(email) ? null : email.Trim();

        db.StaffInvites.Add(new StaffInviteEntity
        {
            StaffInviteId = inviteId,
            OrganizationId = organizationId,
            BranchId = branchId,
            UserName = userName.Trim(),
            NormalizedUserName = normalizedUserName,
            DisplayName = displayName.Trim(),
            PhoneNumber = PhoneNumberNormalizer.ToE164(normalizedPhone),
            NormalizedPhone = normalizedPhone,
            Email = trimmedEmail,
            RoleNamesCsv = string.Join(',', roles),
            CodeHash = codeHasher.Hash(code),
            CreatedAtUtc = now,
            ExpiresAtUtc = expiresAtUtc,
        });
        await db.SaveChangesAsync(cancellationToken);

        var tokens = new Dictionary<string, string>
        {
            ["displayName"] = displayName.Trim(),
            ["code"] = code,
        };

        await notifications.SendAsync(
            new NotificationRequest(
                TemplateKey: NotificationTemplateKeys.StaffInviteSms,
                Category: NotificationCategory.Transactional,
                Recipient: new NotificationRecipient(
                    Locale: options.DefaultLocale, PhoneNumber: PhoneNumberNormalizer.ToE164(normalizedPhone)),
                Tokens: tokens,
                IdempotencyKey: $"staff-invite-sms:{inviteId:N}",
                OrganizationId: organizationId,
                BranchId: branchId,
                PreferredChannels: [NotificationChannel.Sms]),
            cancellationToken);

        // Почта — довесок, а не путь: она есть не у каждого администратора зала.
        if (trimmedEmail is not null)
        {
            await notifications.SendAsync(
                new NotificationRequest(
                    TemplateKey: NotificationTemplateKeys.StaffInvite,
                    Category: NotificationCategory.Transactional,
                    Recipient: new NotificationRecipient(
                        Locale: options.DefaultLocale, EmailAddress: trimmedEmail),
                    Tokens: tokens,
                    IdempotencyKey: $"staff-invite:{inviteId:N}",
                    OrganizationId: organizationId,
                    BranchId: branchId),
                cancellationToken);
        }

        return StaffInviteCreateResult.Success(inviteId, code, expiresAtUtc);
    }

    /// <summary>
    /// Сверить код, ничего не заводя: вход спрашивает код до ПИНа, чтобы опечатка в коде
    /// всплыла сразу, а не после двух экранов. Промах тратит ту же попытку, что и при приёме.
    /// </summary>
    public async Task<StaffInviteAcceptResult> CheckInviteAsync(
        string phoneNumber, string code, CancellationToken cancellationToken)
    {
        var (_, refusal) = await VerifyCodeAsync(phoneNumber, code, cancellationToken);
        return refusal ?? StaffInviteAcceptResult.CodeAccepted();
    }

    /// <summary>Что спросить вторым шагом входа по номеру (<see cref="Shared.Contracts.Identity.StaffSignInStepNames"/>).</summary>
    public async Task<string> ResolveSignInStepAsync(string phoneNumber, CancellationToken cancellationToken)
    {
        var normalizedPhone = PhoneNumberNormalizer.Normalize(phoneNumber);
        if (normalizedPhone is null)
        {
            return StaffSignInStepNames.Unknown;
        }

        // Тот же отбор, что у входа по номеру: без подтверждённого телефона войти номером нельзя,
        // и спрашивать у такого человека ПИН значит обещать вход, которого не будет.
        var hasPin = await db.StaffUsers.AnyAsync(
            candidate => candidate.NormalizedPhone == normalizedPhone &&
                candidate.PhoneVerifiedAtUtc != null &&
                candidate.IsActive,
            cancellationToken);
        if (hasPin)
        {
            return StaffSignInStepNames.Pin;
        }

        var invite = await LatestPendingInviteAsync(normalizedPhone, cancellationToken);
        if (invite is null)
        {
            return StaffSignInStepNames.Unknown;
        }

        return invite.ExpiresAtUtc <= timeProvider.GetUtcNow() || invite.AttemptCount >= MaxAttempts
            ? StaffSignInStepNames.InviteExpired
            : StaffSignInStepNames.InviteCode;
    }

    public async Task<StaffInviteAcceptResult> AcceptInviteAsync(
        string phoneNumber, string code, string password, CancellationToken cancellationToken)
    {
        var (invite, refusal) = await VerifyCodeAsync(phoneNumber, code, cancellationToken);
        if (refusal is not null)
        {
            return refusal;
        }

        return await OneTimeClaimTransaction.RunAsync(
            db, () => AcceptVerifiedInviteAsync(invite, password, cancellationToken), cancellationToken);
    }

    private async Task<StaffInviteAcceptResult> AcceptVerifiedInviteAsync(
        StaffInviteEntity invite, string password, CancellationToken cancellationToken)
    {
        var now = timeProvider.GetUtcNow();
        var alreadyExists = await db.StaffUsers.AnyAsync(
            user => user.OrganizationId == invite.OrganizationId && user.NormalizedUserName == invite.NormalizedUserName,
            cancellationToken);
        if (alreadyExists)
        {
            return StaffInviteAcceptResult.Failed("A staff user with this username already exists in the organization.");
        }

        var planLimit = await planLimitGuard.CheckStaffUserAsync(
            invite.OrganizationId, invite.BranchId, cancellationToken, excludingInviteId: invite.StaffInviteId);
        if (planLimit is not null)
        {
            return StaffInviteAcceptResult.PlanLimitReached(planLimit);
        }

        // Инвайт гасится условным UPDATE: два параллельных принятия одним кодом создали бы двух
        // сотрудников (или обошли бы лимит тарифа), а гасит его только один.
        if (!await TryClaimInviteAsync(invite, now, cancellationToken))
        {
            return StaffInviteAcceptResult.NoActiveInvite();
        }

        var staffUser = new StaffUserEntity
        {
            StaffUserId = Guid.NewGuid(),
            OrganizationId = invite.OrganizationId,
            UserName = invite.UserName,
            NormalizedUserName = invite.NormalizedUserName,
            DisplayName = invite.DisplayName,
            Email = invite.Email,
            // Телефон приходит подтверждённым: номер завёл руководитель, а код — из его рук или из
            // SMS на этот номер — подтверждает, что вводит тот самый человек. Иначе приглашённый
            // остался бы без входа по номеру — того самого, которым входят все.
            Phone = invite.PhoneNumber,
            NormalizedPhone = invite.NormalizedPhone,
            PhoneVerifiedAtUtc = now,
            IsActive = true,
            CreatedAtUtc = now,
        };
        staffUser.PasswordHash = passwordHasher.HashPassword(staffUser, password);
        db.StaffUsers.Add(staffUser);

        foreach (var roleName in invite.RoleNamesCsv.Split(RoleSeparator, StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries))
        {
            db.StaffRoleAssignments.Add(new StaffRoleAssignmentEntity
            {
                StaffRoleAssignmentId = Guid.NewGuid(),
                StaffUserId = staffUser.StaffUserId,
                OrganizationId = invite.OrganizationId,
                BranchId = invite.BranchId,
                RoleName = roleName,
            });
        }

        invite.AcceptedByStaffUserId = staffUser.StaffUserId;
        await db.SaveChangesAsync(cancellationToken);

        return StaffInviteAcceptResult.Success(invite.OrganizationId, invite.UserName, staffUser.StaffUserId)
            with { StaffInviteId = invite.StaffInviteId, BranchId = invite.BranchId };
    }

    private async Task<bool> TryClaimInviteAsync(
        StaffInviteEntity invite, DateTimeOffset now, CancellationToken cancellationToken)
    {
        if (!db.Database.IsRelational())
        {
            // InMemory условного обновления не умеет; гонки в нём нет, её проверяет Postgres-тест.
            if (invite.AcceptedAtUtc is not null)
            {
                return false;
            }

            invite.AcceptedAtUtc = now;
            return true;
        }

        var inviteId = invite.StaffInviteId;
        var affected = await db.StaffInvites
            .Where(candidate => candidate.StaffInviteId == inviteId && candidate.AcceptedAtUtc == null)
            .ExecuteUpdateAsync(setters => setters.SetProperty(candidate => candidate.AcceptedAtUtc, now), cancellationToken);
        if (affected != 1)
        {
            return false;
        }

        // Записано уже условным UPDATE: следующий SaveChanges не должен писать то же поле заново.
        var accepted = db.Entry(invite).Property(candidate => candidate.AcceptedAtUtc);
        accepted.CurrentValue = now;
        accepted.OriginalValue = now;
        accepted.IsModified = false;
        return true;
    }

    /// <summary>Кого добавили в филиал, но кто ещё не входил, — со статусом кода.</summary>
    public async Task<IReadOnlyList<StaffInviteSummaryDto>> ListPendingAsync(
        Guid organizationId, Guid branchId, CancellationToken cancellationToken)
    {
        var now = timeProvider.GetUtcNow();
        var invites = await db.StaffInvites.AsNoTracking()
            .Where(invite => invite.OrganizationId == organizationId && invite.BranchId == branchId && invite.AcceptedAtUtc == null)
            .ToListAsync(cancellationToken);
        return invites
            .OrderByDescending(invite => invite.CreatedAtUtc)
            .Select(invite => new StaffInviteSummaryDto(
                invite.StaffInviteId,
                invite.UserName,
                invite.DisplayName,
                invite.PhoneNumber,
                invite.Email,
                invite.RoleNamesCsv.Split(RoleSeparator, StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries),
                invite.CreatedAtUtc,
                invite.ExpiresAtUtc,
                Math.Max(0, MaxAttempts - invite.AttemptCount),
                invite.AttemptCount >= MaxAttempts ? StaffInviteStatusNames.Exhausted
                    : invite.ExpiresAtUtc <= now ? StaffInviteStatusNames.Expired
                    : StaffInviteStatusNames.Pending))
            .ToList();
    }

    /// <summary>Отозвать код первого входа. false — такого ожидающего приглашения в филиале нет.</summary>
    public async Task<bool> RevokeAsync(Guid organizationId, Guid branchId, Guid staffInviteId, CancellationToken cancellationToken)
    {
        var invite = await db.StaffInvites.SingleOrDefaultAsync(
            candidate => candidate.StaffInviteId == staffInviteId
                && candidate.OrganizationId == organizationId
                && candidate.BranchId == branchId
                && candidate.AcceptedAtUtc == null,
            cancellationToken);
        if (invite is null)
        {
            return false;
        }

        db.StaffInvites.Remove(invite);
        await db.SaveChangesAsync(cancellationToken);
        return true;
    }

    private Task<StaffInviteEntity?> LatestPendingInviteAsync(string normalizedPhone, CancellationToken cancellationToken) =>
        db.StaffInvites
            .Where(candidate => candidate.NormalizedPhone == normalizedPhone && candidate.AcceptedAtUtc == null)
            .OrderByDescending(candidate => candidate.CreatedAtUtc)
            .FirstOrDefaultAsync(cancellationToken);

    private async Task<(StaffInviteEntity Invite, StaffInviteAcceptResult? Refusal)> VerifyCodeAsync(
        string phoneNumber, string code, CancellationToken cancellationToken)
    {
        var normalizedPhone = PhoneNumberNormalizer.Normalize(phoneNumber);
        if (normalizedPhone is null || string.IsNullOrWhiteSpace(code))
        {
            return (null!, StaffInviteAcceptResult.NoActiveInvite());
        }

        var invite = await LatestPendingInviteAsync(normalizedPhone, cancellationToken);
        if (invite is null)
        {
            return (null!, StaffInviteAcceptResult.NoActiveInvite());
        }

        StaffInviteAcceptResult Refusal(StaffInviteAcceptResult result) =>
            result with { OrganizationId = invite.OrganizationId, BranchId = invite.BranchId, StaffInviteId = invite.StaffInviteId };

        var check = await codes.CheckAsync(invite, code, cancellationToken);
        return check.Status switch
        {
            PhoneOtpCheckStatus.Expired => (invite, Refusal(StaffInviteAcceptResult.Expired())),
            PhoneOtpCheckStatus.TooManyAttempts => (invite, Refusal(StaffInviteAcceptResult.TooManyAttempts())),
            PhoneOtpCheckStatus.InvalidCode => (invite, Refusal(StaffInviteAcceptResult.InvalidCode(check.RemainingAttempts))),
            _ => (invite, null),
        };
    }

    private static IReadOnlyList<string> NormalizeRoles(IReadOnlyList<string> roleNames) =>
        roleNames
            .Select(role => role.Trim())
            .Where(role => role.Length > 0)
            .Distinct(StringComparer.OrdinalIgnoreCase)
            .OrderBy(role => role, StringComparer.Ordinal)
            .ToList();

}
