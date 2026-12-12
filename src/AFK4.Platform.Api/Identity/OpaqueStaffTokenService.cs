using System.Security.Cryptography;
using System.Text;
using AFK4.Platform.Api.Data;
using AFK4.Shared.Contracts.Identity;
using Microsoft.EntityFrameworkCore;

namespace AFK4.Platform.Api.Identity;

public sealed class OpaqueStaffTokenService(
    PlatformDbContext dbContext,
    TimeProvider timeProvider) : IStaffTokenService
{
    private static readonly TimeSpan AccessTokenLifetime = TimeSpan.FromHours(8);
    private static readonly TimeSpan RefreshTokenLifetime = TimeSpan.FromDays(30);

    public async Task<StaffSignInResponse> IssueAsync(StaffUserEntity user, CancellationToken cancellationToken)
    {
        return await IssueTokenPairAsync(user, cancellationToken);
    }

    public async Task<StaffSignInResponse?> RefreshAsync(
        StaffRefreshTokenRequest request,
        CancellationToken cancellationToken)
    {
        if (request.OrganizationId == Guid.Empty || string.IsNullOrWhiteSpace(request.RefreshToken))
        {
            return null;
        }

        var now = timeProvider.GetUtcNow();
        var refreshTokenHash = OpaqueToken.Hash(request.RefreshToken);
        var refreshToken = await dbContext.StaffRefreshTokens
            .Where(candidate =>
                candidate.TokenHash == refreshTokenHash &&
                candidate.OrganizationId == request.OrganizationId &&
                candidate.RevokedAtUtc == null &&
                candidate.ExpiresAtUtc > now)
            .SingleOrDefaultAsync(cancellationToken);

        if (refreshToken is null)
        {
            return null;
        }

        var user = await dbContext.StaffUsers.SingleOrDefaultAsync(candidate =>
            candidate.StaffUserId == refreshToken.StaffUserId &&
            candidate.OrganizationId == refreshToken.OrganizationId &&
            candidate.IsActive,
            cancellationToken);

        if (user is null)
        {
            return null;
        }

        // Refresh одноразовый: гасится одним условным UPDATE, а не чтением и записью. Два
        // параллельных /refresh с одним токеном оба прочли бы его живым и выдали бы по паре.
        if (!await TryClaimRefreshTokenAsync(refreshToken, now, cancellationToken))
        {
            return null;
        }

        return await IssueTokenPairAsync(user, cancellationToken);
    }

    private async Task<bool> TryClaimRefreshTokenAsync(
        StaffRefreshTokenEntity refreshToken,
        DateTimeOffset now,
        CancellationToken cancellationToken)
    {
        if (!dbContext.Database.IsRelational())
        {
            // InMemory условного обновления не умеет; гонки в нём нет, её проверяет Postgres-тест.
            refreshToken.RevokedAtUtc = now;
            return true;
        }

        var tokenId = refreshToken.StaffRefreshTokenId;
        var affected = await dbContext.StaffRefreshTokens
            .Where(candidate => candidate.StaffRefreshTokenId == tokenId && candidate.RevokedAtUtc == null)
            .ExecuteUpdateAsync(setters => setters.SetProperty(candidate => candidate.RevokedAtUtc, now), cancellationToken);
        return affected == 1;
    }

    public async Task<StaffContext?> ValidateAsync(string? bearerToken, CancellationToken cancellationToken)
    {
        if (string.IsNullOrWhiteSpace(bearerToken))
        {
            return null;
        }

        var now = timeProvider.GetUtcNow();
        var tokenHash = OpaqueToken.Hash(bearerToken);
        // Поиск по хешу (уникальный индекс), а не перебор всех живых токенов в памяти: проверка
        // идёт на каждый запрос Панели, и раньше её цена росла с числом сотрудников на платформе.
        var token = await dbContext.StaffAccessTokens
            .AsNoTracking()
            .Where(candidate =>
                candidate.TokenHash == tokenHash &&
                candidate.RevokedAtUtc == null &&
                candidate.ExpiresAtUtc > now)
            .SingleOrDefaultAsync(cancellationToken);

        if (token is null)
        {
            return null;
        }

        var user = await dbContext.StaffUsers
            .AsNoTracking()
            .SingleOrDefaultAsync(candidate =>
                candidate.StaffUserId == token.StaffUserId &&
                candidate.OrganizationId == token.OrganizationId &&
                candidate.IsActive,
                cancellationToken);

        return user is null
            ? null
            : await CreateContextAsync(user, cancellationToken);
    }

    public async Task<bool> RevokeAsync(
        StaffSignOutRequest request,
        string? accessToken,
        CancellationToken cancellationToken)
    {
        if (request.OrganizationId == Guid.Empty || string.IsNullOrWhiteSpace(request.RefreshToken))
        {
            return false;
        }

        var now = timeProvider.GetUtcNow();
        var refreshTokenHash = OpaqueToken.Hash(request.RefreshToken);
        var refreshToken = await dbContext.StaffRefreshTokens
            .Where(candidate =>
                candidate.TokenHash == refreshTokenHash &&
                candidate.OrganizationId == request.OrganizationId &&
                candidate.RevokedAtUtc == null)
            .SingleOrDefaultAsync(cancellationToken);

        if (refreshToken is null)
        {
            return false;
        }

        refreshToken.RevokedAtUtc = now;

        // Access гасится по предъявленному значению, а не по владельцу: иначе выход на кассе
        // оборвал бы тому же сотруднику работу на соседней машине. Токен уже истёк или запрос
        // пришёл без него — гасить нечего, отзыва refresh достаточно.
        if (!string.IsNullOrWhiteSpace(accessToken))
        {
            var accessTokenHash = OpaqueToken.Hash(accessToken);
            var presentedAccessToken = await dbContext.StaffAccessTokens
                .Where(candidate =>
                    candidate.TokenHash == accessTokenHash &&
                    candidate.OrganizationId == refreshToken.OrganizationId &&
                    candidate.StaffUserId == refreshToken.StaffUserId &&
                    candidate.RevokedAtUtc == null)
                .SingleOrDefaultAsync(cancellationToken);
            if (presentedAccessToken is not null)
            {
                presentedAccessToken.RevokedAtUtc = now;
            }
        }

        await dbContext.SaveChangesAsync(cancellationToken);
        return true;
    }

    private async Task<StaffSignInResponse> IssueTokenPairAsync(
        StaffUserEntity user,
        CancellationToken cancellationToken)
    {
        var now = timeProvider.GetUtcNow();
        var accessTokenExpiresAt = now.Add(AccessTokenLifetime);
        var refreshTokenExpiresAt = now.Add(RefreshTokenLifetime);
        var accessToken = OpaqueToken.Create(Guid.NewGuid());
        var refreshToken = OpaqueToken.Create(Guid.NewGuid());

        dbContext.StaffAccessTokens.Add(new StaffAccessTokenEntity
        {
            StaffAccessTokenId = Guid.NewGuid(),
            StaffUserId = user.StaffUserId,
            OrganizationId = user.OrganizationId,
            TokenHash = OpaqueToken.Hash(accessToken),
            CreatedAtUtc = now,
            ExpiresAtUtc = accessTokenExpiresAt
        });
        dbContext.StaffRefreshTokens.Add(new StaffRefreshTokenEntity
        {
            StaffRefreshTokenId = Guid.NewGuid(),
            StaffUserId = user.StaffUserId,
            OrganizationId = user.OrganizationId,
            TokenHash = OpaqueToken.Hash(refreshToken),
            CreatedAtUtc = now,
            ExpiresAtUtc = refreshTokenExpiresAt
        });

        await dbContext.SaveChangesAsync(cancellationToken);

        var context = await CreateContextAsync(user, cancellationToken);

        return new StaffSignInResponse(
            StaffUserId: user.StaffUserId,
            OrganizationId: user.OrganizationId,
            DisplayName: user.DisplayName,
            AccessToken: accessToken,
            AccessTokenExpiresAtUtc: accessTokenExpiresAt,
            RefreshToken: refreshToken,
            RefreshTokenExpiresAtUtc: refreshTokenExpiresAt,
            BranchIds: context.BranchIds.OrderBy(branchId => branchId).ToArray(),
            Permissions: context.Permissions.Order(StringComparer.OrdinalIgnoreCase).ToArray())
        {
            RoleNames = context.RoleNames
        };
    }

    private async Task<StaffContext> CreateContextAsync(StaffUserEntity user, CancellationToken cancellationToken)
    {
        var roles = await dbContext.StaffRoleAssignments
            .AsNoTracking()
            .Where(role => role.StaffUserId == user.StaffUserId && role.OrganizationId == user.OrganizationId)
            .ToArrayAsync(cancellationToken);
        var roleNames = roles
            .Select(role => role.RoleName)
            .Distinct(StringComparer.OrdinalIgnoreCase)
            .Order(StringComparer.OrdinalIgnoreCase)
            .ToArray();

        var byBranch = roles
            .GroupBy(role => role.BranchId)
            .ToDictionary(
                g => g.Key,
                g => (IReadOnlySet<string>)OrganizationPermissionCatalog
                    .GetPermissions(g.Select(r => r.RoleName).Distinct(StringComparer.OrdinalIgnoreCase))
                    .ToHashSet(StringComparer.OrdinalIgnoreCase));

        return new StaffContext(
            StaffUserId: user.StaffUserId,
            OrganizationId: user.OrganizationId,
            DisplayName: user.DisplayName,
            BranchIds: byBranch.Keys.ToHashSet(),
            Permissions: OrganizationPermissionCatalog.GetPermissions(roleNames)
                .ToHashSet(StringComparer.OrdinalIgnoreCase))
        {
            RoleNames = roleNames,
            PermissionsByBranch = byBranch
        };
    }
}
