using System.Data;
using System.Security.Cryptography;
using System.Text;
using AFK4.Platform.Api.Data;
using AFK4.Platform.Api.Identity;
using AFK4.Shared.Contracts.Common;
using AFK4.Shared.Contracts.Identity;
using AFK4.Shared.Contracts.Platform.Auth;
using Microsoft.AspNetCore.Identity;
using Microsoft.EntityFrameworkCore;

namespace AFK4.Platform.Api.Platform.Identity;

public sealed class PlatformAdminDirectoryService(
    PlatformDbContext dbContext,
    TimeProvider timeProvider,
    IPlatformRolePermissionResolver rolePermissionResolver)
{
    // Excludes visually similar characters (0, O, 1, l) so the code stays readable when typed by hand.
    private const string InvitationCodeAlphabet = "23456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
    private const int InvitationCodeLength = 32;

    // Keeps invitation lifetimes sane: below the minimum an invitation could expire before it is
    // even delivered, and above the maximum a large LifetimeHours value could overflow
    // DateTimeOffset arithmetic and turn into an unhandled 500 instead of a clear validation error.
    public const int MinInvitationLifetimeHours = 1;
    public const int MaxInvitationLifetimeHours = 30 * 24;

    public const int MaxUserNameLength = NameLimits.UserNameMax;
    public const int MaxDisplayNameLength = NameLimits.NameMax;

    public async Task<IReadOnlyList<PlatformAdminListItem>> ListAsync(CancellationToken cancellationToken)
    {
        var admins = await dbContext.PlatformAdminUsers
            .AsNoTracking()
            .OrderBy(admin => admin.CreatedAtUtc)
            .ToArrayAsync(cancellationToken);

        var fullAccessRoles = await rolePermissionResolver.ListFullAccessRoleNamesAsync(cancellationToken);
        return admins.Select(admin => ToListItem(admin, fullAccessRoles)).ToArray();
    }

    public async Task<IReadOnlyList<PlatformAdminInvitationDto>> ListInvitationsAsync(CancellationToken cancellationToken)
    {
        var invitations = await dbContext.PlatformAdminInvitations
            .AsNoTracking()
            .OrderByDescending(invitation => invitation.CreatedAtUtc)
            .ToArrayAsync(cancellationToken);

        return invitations.Select(ToInvitationDto).ToArray();
    }

    public async Task<(CreatePlatformAdminInvitationResponse? Response, PlatformAdminDirectoryError Error)> InviteAsync(
        Guid actorId,
        CreatePlatformAdminInvitationRequest request,
        CancellationToken cancellationToken)
    {
        if (!await rolePermissionResolver.IsKnownRoleAsync(request.Role, cancellationToken))
        {
            return (null, PlatformAdminDirectoryError.UnknownRole);
        }

        if (request.LifetimeHours < MinInvitationLifetimeHours || request.LifetimeHours > MaxInvitationLifetimeHours)
        {
            return (null, PlatformAdminDirectoryError.InvalidInvitationLifetime);
        }

        var now = timeProvider.GetUtcNow();
        var code = GenerateInvitationCode();
        var entity = new PlatformAdminInvitationEntity
        {
            InvitationId = Guid.NewGuid(),
            CodeHash = HashCode(code),
            Role = request.Role,
            Status = "pending",
            ExpiresAtUtc = now.AddHours(request.LifetimeHours),
            CreatedByPlatformAdminUserId = actorId,
            CreatedAtUtc = now
        };

        dbContext.PlatformAdminInvitations.Add(entity);
        await dbContext.SaveChangesAsync(cancellationToken);

        return (new CreatePlatformAdminInvitationResponse(ToInvitationDto(entity), code), PlatformAdminDirectoryError.None);
    }

    public Task<(PlatformAdminListItem? Item, PlatformAdminDirectoryError Error)> UpdateAsync(
        Guid actorId,
        Guid targetId,
        UpdatePlatformAdminRequest request,
        CancellationToken cancellationToken)
    {
        // The "at least one active platform_admin survives" check below is read-then-write: it reads
        // every other admin's IsActive/role, then writes the target row. Two concurrent UpdateAsync
        // calls demoting/disabling two DIFFERENT full admins would each see the other as still active
        // under Read Committed and both pass, leaving zero full admins. Serializable closes that gap —
        // Postgres aborts (at least) one side with a serialization failure, which we turn into the
        // generic Conflict error instead of letting it surface as a raw 500. It is deliberately NOT
        // reported as LastFullAdmin: SSI can abort the "innocent" side of the race too, and that side's
        // change may have nothing to do with the LastFullAdmin rule at all.
        return ExecuteInSerializableTransactionAsync(
            () => UpdateCoreAsync(actorId, targetId, request, cancellationToken),
            cancellationToken);
    }

    private async Task<(PlatformAdminListItem? Item, PlatformAdminDirectoryError Error)> UpdateCoreAsync(
        Guid actorId,
        Guid targetId,
        UpdatePlatformAdminRequest request,
        CancellationToken cancellationToken)
    {
        var target = await dbContext.PlatformAdminUsers
            .SingleOrDefaultAsync(admin => admin.PlatformAdminUserId == targetId, cancellationToken);

        if (target is null)
        {
            return (null, PlatformAdminDirectoryError.NotFound);
        }

        if (request.Role is not null && !await rolePermissionResolver.IsKnownRoleAsync(request.Role, cancellationToken))
        {
            return (null, PlatformAdminDirectoryError.UnknownRole);
        }

        // Читается внутри той же serializable-транзакции, что и всё остальное в UpdateCoreAsync:
        // иначе инвариант «последний полный администратор» опирался бы на снимок ролей, снятый
        // до транзакции, и перестал бы держаться под гонкой.
        var fullAccessRoles = await rolePermissionResolver.ListFullAccessRoleNamesAsync(cancellationToken);
        if (fullAccessRoles.Count == 0)
        {
            // Пустая таблица ролей — сломанное состояние (сидер заводит встроенные роли при старте).
            // Но именно в сломанном состоянии предохранитель обязан становиться строже, а не
            // исчезать: иначе «ролей с полным доступом не нашлось» читается как «полных
            // администраторов нет, отключать можно кого угодно», и панель молча остаётся без
            // единого администратора.
            fullAccessRoles = new HashSet<string>([PlatformAdminRoleNames.PlatformAdmin], StringComparer.OrdinalIgnoreCase);
        }

        var currentRoles = OpaquePlatformAdminTokenService.ParseRoles(target.RolesJson);
        var currentRole = PrimaryRole(currentRoles, fullAccessRoles);
        var resultingRole = request.Role ?? currentRole;
        var resultingIsActive = request.IsActive ?? target.IsActive;

        var wasActiveFullAdmin = target.IsActive && fullAccessRoles.Contains(currentRole);
        var staysActiveFullAdmin = resultingIsActive && fullAccessRoles.Contains(resultingRole);

        // A full-admin losing that status (via role change or deactivation) must leave at least
        // one other active platform_admin behind — otherwise nobody could manage the panel anymore.
        // This lockout check is evaluated ahead of self-demotion: it is the more specific, more
        // severe invariant, and it must win when a self-targeted change would trip both at once
        // (e.g. the sole admin deactivating themselves).
        if (wasActiveFullAdmin && !staysActiveFullAdmin)
        {
            var anotherFullAdminExists = await dbContext.PlatformAdminUsers
                .AsNoTracking()
                .Where(admin => admin.PlatformAdminUserId != targetId && admin.IsActive)
                .ToArrayAsync(cancellationToken);

            var stillHasFullAdmin = anotherFullAdminExists.Any(
                admin => OpaquePlatformAdminTokenService.ParseRoles(admin.RolesJson).Any(fullAccessRoles.Contains));

            if (!stillHasFullAdmin)
            {
                return (null, PlatformAdminDirectoryError.LastFullAdmin);
            }
        }

        if (actorId == targetId)
        {
            var isRoleDowngrade = request.Role is not null
                && !string.Equals(request.Role, currentRole, StringComparison.OrdinalIgnoreCase)
                && await IsRoleDowngradeAsync(currentRole, request.Role, cancellationToken);

            if (isRoleDowngrade || request.IsActive == false)
            {
                return (null, PlatformAdminDirectoryError.SelfDemotion);
            }
        }

        target.RolesJson = OpaquePlatformAdminTokenService.SerializeRoles([resultingRole]);
        target.IsActive = resultingIsActive;
        target.UpdatedAtUtc = timeProvider.GetUtcNow();

        await dbContext.SaveChangesAsync(cancellationToken);

        return (ToListItem(target, fullAccessRoles), PlatformAdminDirectoryError.None);
    }

    private async Task<(PlatformAdminListItem? Item, PlatformAdminDirectoryError Error)> ExecuteInSerializableTransactionAsync(
        Func<Task<(PlatformAdminListItem? Item, PlatformAdminDirectoryError Error)>> action,
        CancellationToken cancellationToken)
    {
        if (!dbContext.Database.IsRelational())
        {
            // The InMemory provider used by tests doesn't support transactions or snapshot
            // isolation at all, so there's nothing to wrap — and nothing that can race, since
            // InMemory queries never observe another in-flight save anyway.
            return await action();
        }

        await using var transaction = await dbContext.Database.BeginTransactionAsync(IsolationLevel.Serializable, cancellationToken);
        try
        {
            var result = await action();
            await transaction.CommitAsync(cancellationToken);

            return result;
        }
        catch (Exception exception) when (RelationalFailureClassifier.IsSerializationFailure(exception))
        {
            // Postgres's serializable snapshot isolation can abort either side of a race, including
            // one whose own change had nothing to do with the LastFullAdmin rule (e.g. it lost only
            // because it shared a read/write set with the other transaction). Reporting it as
            // LastFullAdmin would be a false claim about the cause — the caller would go looking for
            // a lockout problem that doesn't exist. Report the generic, honest outcome instead: retry.
            await RelationalFailureClassifier.RollbackIfActiveAsync(transaction, cancellationToken);
            dbContext.ChangeTracker.Clear();
            return (null, PlatformAdminDirectoryError.Conflict);
        }
    }

    public async Task<PlatformAdminDirectoryError> RevokeInvitationAsync(Guid invitationId, CancellationToken cancellationToken)
    {
        var invitation = await dbContext.PlatformAdminInvitations
            .SingleOrDefaultAsync(candidate => candidate.InvitationId == invitationId, cancellationToken);

        if (invitation is null)
        {
            return PlatformAdminDirectoryError.NotFound;
        }

        if (invitation.Status == "pending")
        {
            invitation.Status = "revoked";
            invitation.RevokedAtUtc = timeProvider.GetUtcNow();
            await dbContext.SaveChangesAsync(cancellationToken);
        }

        return PlatformAdminDirectoryError.None;
    }

    // Finds the invitation by hashed code among pending, non-expired, non-revoked candidates and,
    // on success, creates the admin account and marks the invitation accepted. Any lookup failure
    // (code unknown / expired / revoked / already accepted) collapses to the same
    // InvalidInvitationCode error — the caller must not be able to tell those apart, or invitation
    // codes become guessable by probing response differences.
    /// <summary>Returns why the supplied account details are unusable, or null when they are fine.</summary>
    private static string? ValidateAccountDetails(AcceptPlatformAdminInvitationRequest request)
    {
        if (string.IsNullOrWhiteSpace(request.Code))
        {
            return "Code is required.";
        }

        if (string.IsNullOrWhiteSpace(request.UserName) || request.UserName.Trim().Length > MaxUserNameLength)
        {
            return $"UserName is required and must contain {MaxUserNameLength} characters or fewer.";
        }

        if (request.DisplayName is not null && request.DisplayName.Trim().Length > MaxDisplayNameLength)
        {
            return $"DisplayName must contain {MaxDisplayNameLength} characters or fewer.";
        }

        // Дверь тут самая дорогая — за ней вся сеть клубов, — но правило входа общее (PinFormat):
        // администратора платформы держит не длина, а второй фактор, обязательный именно здесь,
        // и блокировка после пяти промахов.
        return PinFormat.IsWellFormed(request.Password)
            ? null
            : $"PIN must contain exactly {PinFormat.Length} digits.";
    }

    public async Task<(PlatformAdminUserEntity? User, PlatformAdminDirectoryError Error)> AcceptInvitationAsync(
        AcceptPlatformAdminInvitationRequest request,
        CancellationToken cancellationToken)
    {
        // Validation runs before the code is even hashed, and that order is the point: if bad
        // account details were reported only after a successful code lookup, the two failures
        // would differ per code and a caller could enumerate live invitations by sending a
        // deliberately short password and watching which codes answer differently. It also means
        // a typo in the password never burns a one-shot invitation.
        if (ValidateAccountDetails(request) is not null)
        {
            return (null, PlatformAdminDirectoryError.InvalidAccountDetails);
        }

        var now = timeProvider.GetUtcNow();
        var codeHash = HashCode(request.Code);

        var candidates = await dbContext.PlatformAdminInvitations
            .Where(invitation => invitation.Status == "pending"
                && invitation.RevokedAtUtc == null
                && invitation.ExpiresAtUtc > now)
            .ToListAsync(cancellationToken);
        var invitation = candidates.SingleOrDefault(candidate => candidate.CodeHash.SequenceEqual(codeHash));

        if (invitation is null)
        {
            return (null, PlatformAdminDirectoryError.InvalidInvitationCode);
        }

        return await OneTimeClaimTransaction.RunAsync(
            dbContext,
            () => AcceptFoundInvitationAsync(invitation, request, now, cancellationToken),
            cancellationToken);
    }

    private async Task<(PlatformAdminUserEntity? User, PlatformAdminDirectoryError Error)> AcceptFoundInvitationAsync(
        PlatformAdminInvitationEntity invitation,
        AcceptPlatformAdminInvitationRequest request,
        DateTimeOffset now,
        CancellationToken cancellationToken)
    {
        var normalizedUserName = request.UserName.Trim().ToUpperInvariant();
        var userNameTaken = await dbContext.PlatformAdminUsers
            .AnyAsync(admin => admin.NormalizedUserName == normalizedUserName, cancellationToken);
        if (userNameTaken)
        {
            return (null, PlatformAdminDirectoryError.UserNameTaken);
        }

        // Приглашение одноразовое: гасится условным UPDATE по Status = pending. Два параллельных
        // принятия с разными логинами создали бы двух администраторов платформы по одному коду.
        if (!await TryClaimInvitationAsync(invitation, now, cancellationToken))
        {
            return (null, PlatformAdminDirectoryError.InvalidInvitationCode);
        }

        var admin = new PlatformAdminUserEntity
        {
            PlatformAdminUserId = Guid.NewGuid(),
            UserName = request.UserName.Trim(),
            NormalizedUserName = normalizedUserName,
            DisplayName = request.DisplayName.Trim(),
            RolesJson = OpaquePlatformAdminTokenService.SerializeRoles([invitation.Role]),
            IsActive = true,
            CreatedAtUtc = now,
            UpdatedAtUtc = now
        };
        admin.PasswordHash = new PasswordHasher<PlatformAdminUserEntity>().HashPassword(admin, request.Password);

        dbContext.PlatformAdminUsers.Add(admin);

        invitation.AcceptedPlatformAdminUserId = admin.PlatformAdminUserId;

        try
        {
            await dbContext.SaveChangesAsync(cancellationToken);
        }
        catch (DbUpdateException exception) when (RelationalFailureClassifier.IsUniqueViolation(exception))
        {
            // The AnyAsync check above is read-then-write: two concurrent accepts requesting the
            // same username can both pass it before either commits. The unique index on
            // NormalizedUserName is what actually protects the data, so the loser must not surface
            // as a raw 500 — map it to the exact same UserNameTaken outcome the read-time check
            // would have produced, so the caller sees "pick another login", not "internal error".
            dbContext.ChangeTracker.Clear();
            return (null, PlatformAdminDirectoryError.UserNameTaken);
        }

        return (admin, PlatformAdminDirectoryError.None);
    }

    private async Task<bool> TryClaimInvitationAsync(
        PlatformAdminInvitationEntity invitation, DateTimeOffset now, CancellationToken cancellationToken)
    {
        if (!dbContext.Database.IsRelational())
        {
            // InMemory условного обновления не умеет; гонки в нём нет, её проверяет Postgres-тест.
            invitation.Status = "accepted";
            invitation.AcceptedAtUtc = now;
            return true;
        }

        var invitationId = invitation.InvitationId;
        var affected = await dbContext.PlatformAdminInvitations
            .Where(candidate => candidate.InvitationId == invitationId
                && candidate.Status == "pending"
                && candidate.RevokedAtUtc == null)
            .ExecuteUpdateAsync(
                setters => setters
                    .SetProperty(candidate => candidate.Status, "accepted")
                    .SetProperty(candidate => candidate.AcceptedAtUtc, now),
                cancellationToken);
        if (affected != 1)
        {
            return false;
        }

        // Записано уже условным UPDATE: следующий SaveChanges не должен писать эти поля заново.
        var entry = dbContext.Entry(invitation);
        entry.Property(candidate => candidate.Status).CurrentValue = "accepted";
        entry.Property(candidate => candidate.Status).OriginalValue = "accepted";
        entry.Property(candidate => candidate.Status).IsModified = false;
        entry.Property(candidate => candidate.AcceptedAtUtc).CurrentValue = now;
        entry.Property(candidate => candidate.AcceptedAtUtc).OriginalValue = now;
        entry.Property(candidate => candidate.AcceptedAtUtc).IsModified = false;
        return true;
    }

    private async Task<bool> IsRoleDowngradeAsync(string fromRole, string toRole, CancellationToken cancellationToken)
    {
        var from = await rolePermissionResolver.ResolveAsync([fromRole], cancellationToken);
        var to = await rolePermissionResolver.ResolveAsync([toRole], cancellationToken);

        // Сравниваются НАБОРЫ, а не их размеры: при редактируемых ролях счёт прав не значит ничего —
        // две роли по десять прав могут не пересекаться вовсе, и переход между ними по количеству
        // выглядел бы равноценным, отбирая при этом всё, чем человек пользовался.
        return !to.IsSupersetOf(from);
    }

    private static string PrimaryRole(IReadOnlySet<string> roles, IReadOnlySet<string> fullAccessRoles)
    {
        // «Главной» считается роль с полным доступом, а не роль с определённым именем: полный
        // доступ — это свойство роли в базе, и его может нести роль, заведённая в панели.
        var fullAccess = roles.FirstOrDefault(fullAccessRoles.Contains);
        if (fullAccess is not null)
        {
            return fullAccess;
        }

        return roles.OrderBy(role => role, StringComparer.Ordinal).FirstOrDefault() ?? string.Empty;
    }

    private static PlatformAdminListItem ToListItem(PlatformAdminUserEntity admin, IReadOnlySet<string> fullAccessRoles)
    {
        var role = PrimaryRole(OpaquePlatformAdminTokenService.ParseRoles(admin.RolesJson), fullAccessRoles);
        return new PlatformAdminListItem(
            admin.PlatformAdminUserId,
            admin.UserName,
            admin.DisplayName,
            role,
            admin.IsActive,
            admin.TotpEnabledAtUtc.HasValue,
            admin.LastSignInAtUtc,
            admin.CreatedAtUtc);
    }

    private static PlatformAdminInvitationDto ToInvitationDto(PlatformAdminInvitationEntity invitation)
    {
        return new PlatformAdminInvitationDto(
            invitation.InvitationId,
            invitation.Role,
            invitation.Status,
            invitation.ExpiresAtUtc,
            invitation.CreatedAtUtc);
    }

    private static string GenerateInvitationCode()
    {
        var builder = new StringBuilder(InvitationCodeLength);
        for (var i = 0; i < InvitationCodeLength; i++)
        {
            var index = RandomNumberGenerator.GetInt32(InvitationCodeAlphabet.Length);
            builder.Append(InvitationCodeAlphabet[index]);
        }

        return builder.ToString();
    }

    private static byte[] HashCode(string code)
    {
        return SHA256.HashData(Encoding.UTF8.GetBytes(code));
    }
}
