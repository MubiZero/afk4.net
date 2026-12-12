using System.Security.Cryptography;
using System.Text;
using AFK4.Platform.Api.Data;
using AFK4.Shared.Contracts.Identity;
using Microsoft.EntityFrameworkCore;

namespace AFK4.Platform.Api.Identity;

/// <summary>
/// Непрозрачные токены личности: единственные токены игрока. Токен — строка «идентификатор.секрет»,
/// в базе лежит только хеш; refresh одноразовый.
/// </summary>
public sealed class OpaquePlatformPersonTokenService(PlatformDbContext dbContext, TimeProvider timeProvider)
{
    private static readonly TimeSpan AccessTokenLifetime = TimeSpan.FromHours(1);
    private static readonly TimeSpan RefreshTokenLifetime = TimeSpan.FromDays(30);

    // У ПК клуба сроки короче: машиной пользуется следующий, и токен, живущий месяц, пережил бы
    // десяток чужих сессий. Настоящую границу держит гашение на сервере, срок — запасная.
    private static readonly TimeSpan DeviceAccessTokenLifetime = TimeSpan.FromMinutes(15);
    private static readonly TimeSpan DeviceRefreshTokenLifetime = TimeSpan.FromHours(12);

    /// <summary>
    /// Выдаёт пару токенов личности. <paramref name="pinnedAccount"/> — клуб, который клиент
    /// назвал при входе: он закрепляется в токене, чтобы клиент, ещё не умеющий выбирать клуб
    /// заголовком, продолжал попадать туда же, куда и вчера. <c>null</c> — человек, у которого
    /// клуба пока нет вовсе или их несколько: он зарегистрировался дома и выберет клуб сам.
    /// </summary>
    public Task<PlatformPersonSessionResponse> IssueAsync(
        PlatformPersonEntity person,
        PlayerAccountEntity? pinnedAccount,
        CancellationToken cancellationToken) =>
        IssueCoreAsync(person, pinnedAccount, device: null, cancellationToken);

    /// <summary>
    /// Выдаёт пару токенов, привязанную к игровому ПК: сроки короче, а гасит их сервер сам, когда
    /// за машиной больше некому сидеть (<see cref="EfDeviceBoundPlayerTokens"/>). Обновление
    /// сохраняет привязку и время входа.
    /// </summary>
    public Task<PlatformPersonSessionResponse> IssueOnDeviceAsync(
        PlatformPersonEntity person,
        PlayerAccountEntity pinnedAccount,
        Guid deviceId,
        CancellationToken cancellationToken) =>
        IssueCoreAsync(
            person,
            pinnedAccount,
            new DeviceBinding(deviceId, timeProvider.GetUtcNow()),
            cancellationToken);

    private async Task<PlatformPersonSessionResponse> IssueCoreAsync(
        PlatformPersonEntity person,
        PlayerAccountEntity? pinnedAccount,
        DeviceBinding? device,
        CancellationToken cancellationToken)
    {
        var now = timeProvider.GetUtcNow();

        var (accessTokenId, accessToken) = OpaqueToken.CreateNew();
        var (refreshTokenId, refreshToken) = OpaqueToken.CreateNew();
        var accessExpires = now.Add(device is null ? AccessTokenLifetime : DeviceAccessTokenLifetime);
        var refreshExpires = now.Add(device is null ? RefreshTokenLifetime : DeviceRefreshTokenLifetime);

        dbContext.PlatformPersonAccessTokens.Add(new PlatformPersonAccessTokenEntity
        {
            PlatformPersonAccessTokenId = accessTokenId,
            PlatformPersonId = person.PlatformPersonId,
            PinnedOrganizationId = pinnedAccount?.OrganizationId,
            TokenHash = OpaqueToken.Hash(accessToken),
            CreatedAtUtc = now,
            ExpiresAtUtc = accessExpires,
            DeviceId = device?.DeviceId,
            DeviceSignedInAtUtc = device?.SignedInAtUtc
        });
        dbContext.PlatformPersonRefreshTokens.Add(new PlatformPersonRefreshTokenEntity
        {
            PlatformPersonRefreshTokenId = refreshTokenId,
            PlatformPersonId = person.PlatformPersonId,
            PinnedOrganizationId = pinnedAccount?.OrganizationId,
            TokenHash = OpaqueToken.Hash(refreshToken),
            CreatedAtUtc = now,
            ExpiresAtUtc = refreshExpires,
            DeviceId = device?.DeviceId,
            DeviceSignedInAtUtc = device?.SignedInAtUtc
        });
        await dbContext.SaveChangesAsync(cancellationToken);

        // Первые восемь полей стоят там же, где вчера: клуб, счёт и имя клиент читает как читал.
        // Клуба может не быть вовсе — так выглядит человек, зарегистрировавшийся дома.
        return new PlatformPersonSessionResponse(
            pinnedAccount?.PlayerAccountId,
            pinnedAccount?.OrganizationId,
            person.DisplayName,
            person.PhoneVerifiedAtUtc is not null,
            accessToken,
            accessExpires,
            refreshToken,
            refreshExpires,
            person.PlatformPersonId,
            person.PreferredLocale,
            !string.IsNullOrWhiteSpace(person.DisplayName));
    }

    public async Task<PlatformPersonSessionResponse?> RefreshAsync(string? refreshToken, CancellationToken cancellationToken)
    {
        if (!OpaqueToken.TryReadId(refreshToken, out var tokenId))
        {
            return null;
        }

        var now = timeProvider.GetUtcNow();
        // Без AsNoTracking: RevokedAtUtc ниже проставляется, refresh одноразовый.
        var stored = await dbContext.PlatformPersonRefreshTokens
            .SingleOrDefaultAsync(token => token.PlatformPersonRefreshTokenId == tokenId, cancellationToken);
        if (stored is null || stored.RevokedAtUtc is not null || stored.ExpiresAtUtc <= now)
        {
            return null;
        }

        if (!stored.TokenHash.SequenceEqual(OpaqueToken.Hash(refreshToken!)))
        {
            return null;
        }

        var person = await dbContext.PlatformPersons
            .SingleOrDefaultAsync(candidate => candidate.PlatformPersonId == stored.PlatformPersonId, cancellationToken);
        if (person is null || !person.IsActive)
        {
            return null;
        }

        // Закреплённый клуб продлевается закреплённым, а незакреплённый так и остаётся
        // незакреплённым: подобрать клуб на продлении значило бы решить за человека то, чего он
        // не выбирал. Если закреплённая карточка закрыта клубом — продлевать нечего.
        PlayerAccountEntity? account = null;
        if (stored.PinnedOrganizationId is { } pinnedOrganizationId)
        {
            account = await FindPinnedAccountAsync(
                person.PlatformPersonId, pinnedOrganizationId, cancellationToken);
            if (account is null)
            {
                return null;
            }
        }

        // Refresh одноразовый: гасится одним условным UPDATE, а не чтением и записью. Два
        // параллельных /refresh с одним токеном оба прочли бы его живым и выдали бы по паре.
        if (!await TryClaimRefreshTokenAsync(stored, now, cancellationToken))
        {
            return null;
        }

        // Привязка к ПК переживает обновление вместе со временем входа: иначе хост обновлял бы
        // токен и каждый раз оказывался «только что вошедшим», а сервер не погасил бы его никогда.
        var device = stored.DeviceId is { } deviceId
            ? new DeviceBinding(deviceId, stored.DeviceSignedInAtUtc ?? stored.CreatedAtUtc)
            : null;
        return await IssueCoreAsync(person, account, device, cancellationToken);
    }

    private async Task<bool> TryClaimRefreshTokenAsync(
        PlatformPersonRefreshTokenEntity stored,
        DateTimeOffset now,
        CancellationToken cancellationToken)
    {
        if (!dbContext.Database.IsRelational())
        {
            // InMemory условного обновления не умеет; гонки в нём нет, её проверяет Postgres-тест.
            stored.RevokedAtUtc = now;
            return true;
        }

        var tokenId = stored.PlatformPersonRefreshTokenId;
        var affected = await dbContext.PlatformPersonRefreshTokens
            .Where(candidate => candidate.PlatformPersonRefreshTokenId == tokenId && candidate.RevokedAtUtc == null)
            .ExecuteUpdateAsync(setters => setters.SetProperty(candidate => candidate.RevokedAtUtc, now), cancellationToken);
        return affected == 1;
    }

    public async Task<PlatformPersonContext?> ValidateAsync(string? bearerToken, CancellationToken cancellationToken)
    {
        if (!OpaqueToken.TryReadId(bearerToken, out var tokenId))
        {
            return null;
        }

        var now = timeProvider.GetUtcNow();
        var stored = await dbContext.PlatformPersonAccessTokens
            .AsNoTracking()
            .SingleOrDefaultAsync(token => token.PlatformPersonAccessTokenId == tokenId, cancellationToken);
        if (stored is null || stored.RevokedAtUtc is not null || stored.ExpiresAtUtc <= now)
        {
            return null;
        }

        if (!stored.TokenHash.SequenceEqual(OpaqueToken.Hash(bearerToken!)))
        {
            return null;
        }

        // Отзыв идёт по самой личности, а не по клубному счёту: клуб не вправе закрыть человеку
        // вход в чужие клубы.
        var person = await dbContext.PlatformPersons
            .AsNoTracking()
            .SingleOrDefaultAsync(candidate => candidate.PlatformPersonId == stored.PlatformPersonId, cancellationToken);
        if (person is null || !person.IsActive)
        {
            return null;
        }

        return new PlatformPersonContext(
            person.PlatformPersonId,
            stored.PinnedOrganizationId,
            person.PhoneVerifiedAtUtc is not null,
            NetworkBanned: person.NetworkBanAtUtc is not null,
            DeviceId: stored.DeviceId);
    }

    /// <summary>
    /// Выход гасит предъявленную пару токенов. Телефон бывает общим, и «выйти» должно значить
    /// «этим токеном больше не войти», а не «убрал с экрана».
    /// </summary>
    public async Task<bool> RevokeAsync(
        string? refreshToken,
        string? accessToken,
        CancellationToken cancellationToken)
    {
        var now = timeProvider.GetUtcNow();
        var revokedAnything = false;

        if (OpaqueToken.TryReadId(refreshToken, out var refreshTokenId))
        {
            var stored = await dbContext.PlatformPersonRefreshTokens
                .SingleOrDefaultAsync(token => token.PlatformPersonRefreshTokenId == refreshTokenId, cancellationToken);
            if (stored is not null
                && stored.RevokedAtUtc is null
                && stored.TokenHash.SequenceEqual(OpaqueToken.Hash(refreshToken!)))
            {
                stored.RevokedAtUtc = now;
                revokedAnything = true;
            }
        }

        if (OpaqueToken.TryReadId(accessToken, out var accessTokenId))
        {
            var stored = await dbContext.PlatformPersonAccessTokens
                .SingleOrDefaultAsync(token => token.PlatformPersonAccessTokenId == accessTokenId, cancellationToken);
            if (stored is not null
                && stored.RevokedAtUtc is null
                && stored.TokenHash.SequenceEqual(OpaqueToken.Hash(accessToken!)))
            {
                stored.RevokedAtUtc = now;
                revokedAnything = true;
            }
        }

        if (revokedAnything)
        {
            await dbContext.SaveChangesAsync(cancellationToken);
        }

        return revokedAnything;
    }

    private Task<PlayerAccountEntity?> FindPinnedAccountAsync(
        Guid platformPersonId,
        Guid pinnedOrganizationId,
        CancellationToken cancellationToken) =>
        dbContext.PlayerAccounts
            .Where(account => account.PlatformPersonId == platformPersonId
                && account.IsActive
                && account.OrganizationId == pinnedOrganizationId)
            .SingleOrDefaultAsync(cancellationToken);

    private sealed record DeviceBinding(Guid DeviceId, DateTimeOffset SignedInAtUtc);
}
