using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using AFK4.Platform.Api.Data;
using AFK4.Platform.Api.Identity;
using AFK4.Shared.Contracts.Platform.Auth;
using Microsoft.EntityFrameworkCore;

namespace AFK4.Platform.Api.Platform.Identity;

public sealed class OpaquePlatformAdminTokenService(
    PlatformDbContext dbContext,
    TimeProvider timeProvider,
    IPlatformRolePermissionResolver rolePermissionResolver)
{
    private static readonly TimeSpan AccessTokenLifetime = TimeSpan.FromHours(8);
    private static readonly TimeSpan RefreshTokenLifetime = TimeSpan.FromDays(30);

    public async Task<PlatformAdminSignInResponse> IssueAsync(
        PlatformAdminUserEntity user,
        CancellationToken cancellationToken)
    {
        return await IssueTokenPairAsync(user, cancellationToken);
    }

    public async Task<PlatformAdminSignInResponse?> RefreshAsync(
        PlatformAdminRefreshTokenRequest request,
        CancellationToken cancellationToken)
    {
        if (string.IsNullOrWhiteSpace(request.RefreshToken))
        {
            return null;
        }

        var now = timeProvider.GetUtcNow();
        var refreshTokenHash = OpaqueToken.Hash(request.RefreshToken);
        var refreshToken = await dbContext.PlatformAdminRefreshTokens
            .Where(candidate => candidate.TokenHash == refreshTokenHash && candidate.RevokedAtUtc == null && candidate.ExpiresAtUtc > now)
            .SingleOrDefaultAsync(cancellationToken);

        if (refreshToken is null)
        {
            return null;
        }

        var user = await dbContext.PlatformAdminUsers.SingleOrDefaultAsync(
            candidate => candidate.PlatformAdminUserId == refreshToken.PlatformAdminUserId && candidate.IsActive,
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
        PlatformAdminRefreshTokenEntity refreshToken,
        DateTimeOffset now,
        CancellationToken cancellationToken)
    {
        if (!dbContext.Database.IsRelational())
        {
            // InMemory условного обновления не умеет; гонки в нём нет, её проверяет Postgres-тест.
            refreshToken.RevokedAtUtc = now;
            return true;
        }

        var tokenId = refreshToken.PlatformAdminRefreshTokenId;
        var affected = await dbContext.PlatformAdminRefreshTokens
            .Where(candidate => candidate.PlatformAdminRefreshTokenId == tokenId && candidate.RevokedAtUtc == null)
            .ExecuteUpdateAsync(setters => setters.SetProperty(candidate => candidate.RevokedAtUtc, now), cancellationToken);
        return affected == 1;
    }

    public async Task<PlatformAdminContext?> ValidateAsync(string? bearerToken, CancellationToken cancellationToken)
    {
        if (string.IsNullOrWhiteSpace(bearerToken))
        {
            return null;
        }

        var now = timeProvider.GetUtcNow();
        var tokenHash = OpaqueToken.Hash(bearerToken);
        var token = await dbContext.PlatformAdminAccessTokens
            .AsNoTracking()
            .Where(candidate => candidate.TokenHash == tokenHash && candidate.RevokedAtUtc == null && candidate.ExpiresAtUtc > now)
            .SingleOrDefaultAsync(cancellationToken);

        if (token is null)
        {
            return null;
        }

        var user = await dbContext.PlatformAdminUsers
            .AsNoTracking()
            .SingleOrDefaultAsync(
                candidate => candidate.PlatformAdminUserId == token.PlatformAdminUserId && candidate.IsActive,
                cancellationToken);

        return user is null
            ? null
            : await CreateContextAsync(user, cancellationToken);
    }

    /// <returns>Администратор, чей refresh отозван; null, если такого живого refresh нет.</returns>
    public async Task<Guid?> RevokeAsync(PlatformAdminSignOutRequest request, CancellationToken cancellationToken)
    {
        if (string.IsNullOrWhiteSpace(request.RefreshToken))
        {
            return null;
        }

        var now = timeProvider.GetUtcNow();
        var refreshTokenHash = OpaqueToken.Hash(request.RefreshToken);
        var refreshToken = await dbContext.PlatformAdminRefreshTokens
            .Where(candidate => candidate.TokenHash == refreshTokenHash && candidate.RevokedAtUtc == null)
            .SingleOrDefaultAsync(cancellationToken);

        if (refreshToken is null)
        {
            return null;
        }

        refreshToken.RevokedAtUtc = now;

        var matchingAccessTokens = await dbContext.PlatformAdminAccessTokens
            .Where(accessToken =>
                accessToken.PlatformAdminUserId == refreshToken.PlatformAdminUserId &&
                accessToken.RevokedAtUtc == null &&
                accessToken.CreatedAtUtc >= refreshToken.CreatedAtUtc.AddSeconds(-1) &&
                accessToken.CreatedAtUtc <= refreshToken.CreatedAtUtc.AddSeconds(1))
            .ToArrayAsync(cancellationToken);

        foreach (var accessToken in matchingAccessTokens)
        {
            accessToken.RevokedAtUtc = now;
        }

        await dbContext.SaveChangesAsync(cancellationToken);
        return refreshToken.PlatformAdminUserId;
    }

    private async Task<PlatformAdminSignInResponse> IssueTokenPairAsync(
        PlatformAdminUserEntity user,
        CancellationToken cancellationToken)
    {
        var now = timeProvider.GetUtcNow();
        var accessTokenExpiresAt = now.Add(AccessTokenLifetime);
        var refreshTokenExpiresAt = now.Add(RefreshTokenLifetime);
        var accessToken = OpaqueToken.Create(Guid.NewGuid());
        var refreshToken = OpaqueToken.Create(Guid.NewGuid());

        dbContext.PlatformAdminAccessTokens.Add(new PlatformAdminAccessTokenEntity
        {
            PlatformAdminAccessTokenId = Guid.NewGuid(),
            PlatformAdminUserId = user.PlatformAdminUserId,
            TokenHash = OpaqueToken.Hash(accessToken),
            CreatedAtUtc = now,
            ExpiresAtUtc = accessTokenExpiresAt
        });
        dbContext.PlatformAdminRefreshTokens.Add(new PlatformAdminRefreshTokenEntity
        {
            PlatformAdminRefreshTokenId = Guid.NewGuid(),
            PlatformAdminUserId = user.PlatformAdminUserId,
            TokenHash = OpaqueToken.Hash(refreshToken),
            CreatedAtUtc = now,
            ExpiresAtUtc = refreshTokenExpiresAt
        });

        await dbContext.SaveChangesAsync(cancellationToken);

        var context = await CreateContextAsync(user, cancellationToken);

        return new PlatformAdminSignInResponse(
            PlatformAdminId: user.PlatformAdminUserId,
            UserName: user.UserName,
            DisplayName: user.DisplayName,
            AccessToken: accessToken,
            AccessTokenExpiresAtUtc: accessTokenExpiresAt,
            RefreshToken: refreshToken,
            RefreshTokenExpiresAtUtc: refreshTokenExpiresAt,
            Roles: context.Roles.Order(StringComparer.OrdinalIgnoreCase).ToArray(),
            Permissions: context.Permissions.Order(StringComparer.OrdinalIgnoreCase).ToArray());
    }

    private async Task<PlatformAdminContext> CreateContextAsync(
        PlatformAdminUserEntity user,
        CancellationToken cancellationToken)
    {
        var roles = ParseRoles(user.RolesJson);
        var permissions = await rolePermissionResolver.ResolveAsync(roles, cancellationToken);
        return new PlatformAdminContext(
            PlatformAdminUserId: user.PlatformAdminUserId,
            UserName: user.UserName,
            DisplayName: user.DisplayName,
            Roles: roles,
            Permissions: permissions);
    }

    internal static IReadOnlySet<string> ParseRoles(string rolesJson)
    {
        if (string.IsNullOrWhiteSpace(rolesJson))
        {
            return new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        }

        try
        {
            var names = JsonSerializer.Deserialize<string[]>(rolesJson) ?? [];
            return new HashSet<string>(names, StringComparer.OrdinalIgnoreCase);
        }
        catch (JsonException)
        {
            return new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        }
    }

    internal static string SerializeRoles(IEnumerable<string> roles)
    {
        var distinct = roles
            .Where(name => !string.IsNullOrWhiteSpace(name))
            .Select(name => name.Trim())
            .Distinct(StringComparer.OrdinalIgnoreCase)
            .OrderBy(name => name, StringComparer.Ordinal)
            .ToArray();
        return JsonSerializer.Serialize(distinct);
    }
}
