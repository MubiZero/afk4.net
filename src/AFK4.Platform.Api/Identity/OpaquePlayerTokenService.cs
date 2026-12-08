using System.Security.Cryptography;
using System.Text;
using AFK4.Platform.Api.Data;
using AFK4.Shared.Contracts.Players;
using Microsoft.EntityFrameworkCore;

namespace AFK4.Platform.Api.Identity;

public sealed class OpaquePlayerTokenService(PlatformDbContext dbContext, TimeProvider timeProvider)
{
    // Shorter access lifetime than staff (8h) — customer devices are less trusted.
    private static readonly TimeSpan AccessTokenLifetime = TimeSpan.FromHours(1);
    private static readonly TimeSpan RefreshTokenLifetime = TimeSpan.FromDays(30);

    public async Task<PlayerSignInResponse> IssueAsync(
        PlayerAccountEntity account, bool phoneVerified, CancellationToken cancellationToken)
    {
        var now = timeProvider.GetUtcNow();

        var (accessTokenId, accessToken) = OpaqueToken.CreateNew();
        var (refreshTokenId, refreshToken) = OpaqueToken.CreateNew();
        var accessExpires = now.Add(AccessTokenLifetime);
        var refreshExpires = now.Add(RefreshTokenLifetime);

        dbContext.PlayerAccessTokens.Add(new PlayerAccessTokenEntity
        {
            PlayerAccessTokenId = accessTokenId,
            PlayerAccountId = account.PlayerAccountId,
            OrganizationId = account.OrganizationId,
            TokenHash = OpaqueToken.Hash(accessToken),
            CreatedAtUtc = now,
            ExpiresAtUtc = accessExpires
        });
        dbContext.PlayerRefreshTokens.Add(new PlayerRefreshTokenEntity
        {
            PlayerRefreshTokenId = refreshTokenId,
            PlayerAccountId = account.PlayerAccountId,
            OrganizationId = account.OrganizationId,
            TokenHash = OpaqueToken.Hash(refreshToken),
            CreatedAtUtc = now,
            ExpiresAtUtc = refreshExpires
        });
        await dbContext.SaveChangesAsync(cancellationToken);

        return new PlayerSignInResponse(
            account.PlayerAccountId,
            account.OrganizationId,
            account.DisplayName,
            phoneVerified,
            accessToken,
            accessExpires,
            refreshToken,
            refreshExpires);
    }

    public async Task<PlayerSignInResponse?> RefreshAsync(
        PlayerRefreshRequest request, CancellationToken cancellationToken)
    {
        if (string.IsNullOrWhiteSpace(request.RefreshToken))
        {
            return null;
        }

        if (!OpaqueToken.TryReadId(request.RefreshToken, out var tokenId))
        {
            return null;
        }

        var now = timeProvider.GetUtcNow();
        // No AsNoTracking — we mutate RevokedAtUtc below.
        var stored = await dbContext.PlayerRefreshTokens
            .SingleOrDefaultAsync(t => t.PlayerRefreshTokenId == tokenId, cancellationToken);

        if (stored is null || stored.RevokedAtUtc is not null || stored.ExpiresAtUtc <= now)
        {
            return null;
        }

        if (!stored.TokenHash.SequenceEqual(OpaqueToken.Hash(request.RefreshToken)))
        {
            return null;
        }

        var account = await dbContext.PlayerAccounts
            .SingleOrDefaultAsync(p => p.PlayerAccountId == stored.PlayerAccountId, cancellationToken);
        if (account is null || !account.IsActive)
        {
            return null;
        }

        if (await IsNetworkBannedAsync(account.PlatformPersonId, cancellationToken))
        {
            return null;
        }

        stored.RevokedAtUtc = now;
        var credential = await dbContext.PlayerCredentials
            .SingleOrDefaultAsync(c => c.PlayerAccountId == account.PlayerAccountId, cancellationToken);
        return await IssueAsync(account, credential?.PhoneVerified ?? false, cancellationToken);
    }

    public async Task<PlayerContext?> ValidateAsync(string? bearerToken, CancellationToken cancellationToken)
    {
        if (string.IsNullOrWhiteSpace(bearerToken))
        {
            return null;
        }

        if (!OpaqueToken.TryReadId(bearerToken, out var tokenId))
        {
            return null;
        }

        var now = timeProvider.GetUtcNow();
        var stored = await dbContext.PlayerAccessTokens
            .AsNoTracking()
            .SingleOrDefaultAsync(t => t.PlayerAccessTokenId == tokenId, cancellationToken);

        if (stored is null || stored.RevokedAtUtc is not null || stored.ExpiresAtUtc <= now)
        {
            return null;
        }

        if (!stored.TokenHash.SequenceEqual(OpaqueToken.Hash(bearerToken)))
        {
            return null;
        }

        var account = await dbContext.PlayerAccounts
            .AsNoTracking()
            .SingleOrDefaultAsync(p => p.PlayerAccountId == stored.PlayerAccountId, cancellationToken);
        if (account is null || !account.IsActive)
        {
            return null;
        }

        // Токен, выданный до появления личностей, не знает, чей он, — поэтому сетевой запрет для
        // него не «только чтение», а конец: клиент возвращается на вход, получает нынешний токен
        // личности и дальше живёт по общему правилу.
        if (await IsNetworkBannedAsync(account.PlatformPersonId, cancellationToken))
        {
            return null;
        }

        var credential = await dbContext.PlayerCredentials
            .AsNoTracking()
            .SingleOrDefaultAsync(c => c.PlayerAccountId == stored.PlayerAccountId, cancellationToken);

        return new PlayerContext(stored.PlayerAccountId, stored.OrganizationId, credential?.PhoneVerified ?? false);
    }

    private async Task<bool> IsNetworkBannedAsync(Guid? platformPersonId, CancellationToken cancellationToken) =>
        platformPersonId is { } personId
        && await dbContext.PlatformPersons
            .AsNoTracking()
            .AnyAsync(person => person.PlatformPersonId == personId && person.NetworkBanAtUtc != null,
                cancellationToken);
}
