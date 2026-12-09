using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Security.Cryptography;
using System.Text;
using AFK4.Platform.Api.Data;
using AFK4.Platform.Api.Identity;
using AFK4.Shared.Contracts.Identity;
using AFK4.Shared.Contracts.Players;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;

namespace AFK4.Platform.Api.Tests.Identity;

/// <summary>
/// Какой клуб человек имеет в виду. Токен теперь принадлежит человеку, поэтому клуб приходится
/// выбирать на каждом запросе, и порядок выбора — это вся совместимость со старыми клиентами.
/// Ошибка здесь показывает игроку чужой кошелёк или разлогинивает всех разом, поэтому проверяются
/// все четыре ветки, а не «основная».
/// </summary>
public sealed class PlayerAuthenticationContextTests
{
    [Fact]
    public async Task RequestedClubWins_EvenWhenTheTokenRemembersAnother()
    {
        await using var factory = new PlatformApiFactory();
        var person = await PlatformPersonTestData.AddPersonAsync(factory, "+992900000201");
        var pinned = await PlatformPersonTestData.AddClubAsync(factory, person.PlatformPersonId, "Клуб входа");
        var other = await PlatformPersonTestData.AddClubAsync(factory, person.PlatformPersonId, "Соседний клуб");

        using var client = factory.CreateClient();
        Authorize(client, await IssueAsync(factory, person.PlatformPersonId, pinned.PlayerAccountId));
        client.DefaultRequestHeaders.Add(
            PlayerAuthenticationMiddleware.OrganizationHeader, other.OrganizationId.ToString());

        var profile = await client.GetFromJsonAsync<PlayerProfileDto>("/api/me/profile");
        Assert.Equal(other.PlayerAccountId, profile!.PlayerAccountId);
    }

    [Fact]
    public async Task WithoutAHeader_TheClubChosenAtSignInIsUsed()
    {
        await using var factory = new PlatformApiFactory();
        var person = await PlatformPersonTestData.AddPersonAsync(factory, "+992900000202");
        var pinned = await PlatformPersonTestData.AddClubAsync(factory, person.PlatformPersonId, "Клуб входа");
        await PlatformPersonTestData.AddClubAsync(factory, person.PlatformPersonId, "Соседний клуб");

        using var client = factory.CreateClient();
        Authorize(client, await IssueAsync(factory, person.PlatformPersonId, pinned.PlayerAccountId));

        // Старый клиент про заголовок не знает и обязан попасть туда же, куда попадал вчера.
        var profile = await client.GetFromJsonAsync<PlayerProfileDto>("/api/me/profile");
        Assert.Equal(pinned.PlayerAccountId, profile!.PlayerAccountId);
    }

    [Fact]
    public async Task WithNothingNamed_ASingleClubNeedsNoChoosing()
    {
        await using var factory = new PlatformApiFactory();
        var person = await PlatformPersonTestData.AddPersonAsync(factory, "+992900000203");
        var only = await PlatformPersonTestData.AddClubAsync(factory, person.PlatformPersonId);

        using var client = factory.CreateClient();
        Authorize(client, await IssueUnpinnedTokenAsync(factory, person.PlatformPersonId));

        var profile = await client.GetFromJsonAsync<PlayerProfileDto>("/api/me/profile");
        Assert.Equal(only.PlayerAccountId, profile!.PlayerAccountId);
    }

    [Fact]
    public async Task WithSeveralClubsAndNothingNamed_TheAnswerIsWhichClub_NotWhoAreYou()
    {
        await using var factory = new PlatformApiFactory();
        var person = await PlatformPersonTestData.AddPersonAsync(factory, "+992900000204");
        await PlatformPersonTestData.AddClubAsync(factory, person.PlatformPersonId, "Первый");
        await PlatformPersonTestData.AddClubAsync(factory, person.PlatformPersonId, "Второй");

        using var client = factory.CreateClient();
        Authorize(client, await IssueUnpinnedTokenAsync(factory, person.PlatformPersonId));

        var response = await client.GetAsync("/api/me/profile");

        // 401 отправил бы приложение на повторный вход, из которого оно вернулось бы с тем же.
        Assert.Equal(HttpStatusCode.Conflict, response.StatusCode);
        Assert.Contains("club_not_selected", await response.Content.ReadAsStringAsync());
    }

    [Fact]
    public async Task ClubNamedButNotHis_IsRefused_NotSilentlySwappedForAnother()
    {
        await using var factory = new PlatformApiFactory();
        var person = await PlatformPersonTestData.AddPersonAsync(factory, "+992900000205");
        var his = await PlatformPersonTestData.AddClubAsync(factory, person.PlatformPersonId);
        var stranger = await PlatformPersonTestData.AddClubAsync(factory, Guid.NewGuid(), "Чужой клуб");

        using var client = factory.CreateClient();
        Authorize(client, await IssueAsync(factory, person.PlatformPersonId, his.PlayerAccountId));
        client.DefaultRequestHeaders.Add(
            PlayerAuthenticationMiddleware.OrganizationHeader, stranger.OrganizationId.ToString());

        var response = await client.GetAsync("/api/me/profile");
        Assert.Equal(HttpStatusCode.Conflict, response.StatusCode);
    }

    [Fact]
    public async Task UnreadableClubHeader_IsARefusal_NotAFallback()
    {
        await using var factory = new PlatformApiFactory();
        var person = await PlatformPersonTestData.AddPersonAsync(factory, "+992900000206");
        var pinned = await PlatformPersonTestData.AddClubAsync(factory, person.PlatformPersonId);

        using var client = factory.CreateClient();
        Authorize(client, await IssueAsync(factory, person.PlatformPersonId, pinned.PlayerAccountId));
        client.DefaultRequestHeaders.Add(PlayerAuthenticationMiddleware.OrganizationHeader, "не-клуб");

        var response = await client.GetAsync("/api/me/profile");
        Assert.Equal(HttpStatusCode.BadRequest, response.StatusCode);
        Assert.Contains("invalid_organization", await response.Content.ReadAsStringAsync());
    }

    [Fact]
    public async Task NoTokenAtAll_IsStillUnauthorized()
    {
        await using var factory = new PlatformApiFactory();
        using var client = factory.CreateClient();

        Assert.Equal(HttpStatusCode.Unauthorized, (await client.GetAsync("/api/me/profile")).StatusCode);
        Assert.Equal(HttpStatusCode.Unauthorized, (await client.GetAsync("/api/me")).StatusCode);
    }

    /// <summary>
    /// Клубного входа больше нет: пара токенов из старых таблиц ничего не открывает, а продлить
    /// её нельзя. Отказ такой же, как у любого чужого токена: 401 без тела, не 500.
    /// </summary>
    [Fact]
    public async Task TokensFromTheOldClubLogin_AreRefused_NotRefreshedAndNotAccepted()
    {
        await using var factory = new PlatformApiFactory();
        var person = await PlatformPersonTestData.AddPersonAsync(factory, "+992900000220");
        var club = await PlatformPersonTestData.AddClubAsync(factory, person.PlatformPersonId);
        var (accessToken, refreshToken) = await AddOldClubTokensAsync(factory, club);
        using var client = factory.CreateClient();

        var refresh = await client.PostAsJsonAsync(
            "/api/public/player/refresh", new PlayerRefreshRequest(refreshToken));
        Assert.Equal(HttpStatusCode.Unauthorized, refresh.StatusCode);
        Assert.Equal(string.Empty, await refresh.Content.ReadAsStringAsync());

        client.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer", accessToken);
        var me = await client.GetAsync("/api/me");
        Assert.Equal(HttpStatusCode.Unauthorized, me.StatusCode);
        Assert.Equal(string.Empty, await me.Content.ReadAsStringAsync());
        Assert.Equal(HttpStatusCode.Unauthorized, (await client.GetAsync("/api/me/profile")).StatusCode);
    }

    private static async Task<(string AccessToken, string RefreshToken)> AddOldClubTokensAsync(
        PlatformApiFactory factory, PlayerAccountEntity account)
    {
        var accessTokenId = Guid.NewGuid();
        var accessToken = $"{accessTokenId:N}.{Convert.ToHexString(RandomNumberGenerator.GetBytes(32))}";
        var refreshTokenId = Guid.NewGuid();
        var refreshToken = $"{refreshTokenId:N}.{Convert.ToHexString(RandomNumberGenerator.GetBytes(32))}";

        await using var scope = factory.Services.CreateAsyncScope();
        var db = scope.ServiceProvider.GetRequiredService<PlatformDbContext>();
        var now = DateTimeOffset.UtcNow;
        db.PlayerAccessTokens.Add(new PlayerAccessTokenEntity
        {
            PlayerAccessTokenId = accessTokenId,
            PlayerAccountId = account.PlayerAccountId,
            OrganizationId = account.OrganizationId,
            TokenHash = SHA256.HashData(Encoding.UTF8.GetBytes(accessToken)),
            CreatedAtUtc = now,
            ExpiresAtUtc = now.AddHours(1),
        });
        db.PlayerRefreshTokens.Add(new PlayerRefreshTokenEntity
        {
            PlayerRefreshTokenId = refreshTokenId,
            PlayerAccountId = account.PlayerAccountId,
            OrganizationId = account.OrganizationId,
            TokenHash = SHA256.HashData(Encoding.UTF8.GetBytes(refreshToken)),
            CreatedAtUtc = now,
            ExpiresAtUtc = now.AddDays(30),
        });
        await db.SaveChangesAsync();
        return (accessToken, refreshToken);
    }

    /// <summary>
    /// Язык принадлежит человеку: сменил его в одном клубе, и он тот же в любом другом и в
    /// <c>/api/me</c>. Согласие на рекламу остаётся клубным: это согласие конкретному клубу.
    /// </summary>
    [Fact]
    public async Task LanguageChangedInOneClub_IsTheSameEverywhere_ButMarketingConsentStaysWithTheClub()
    {
        await using var factory = new PlatformApiFactory();
        var person = await PlatformPersonTestData.AddPersonAsync(factory, "+992900000210");
        var clubX = await PlatformPersonTestData.AddClubAsync(factory, person.PlatformPersonId, "Клуб X");
        var clubY = await PlatformPersonTestData.AddClubAsync(factory, person.PlatformPersonId, "Клуб Y");
        using var client = factory.CreateClient();
        Authorize(client, await IssueAsync(factory, person.PlatformPersonId, clubX.PlayerAccountId));

        var patched = await client.PatchAsJsonAsync(
            "/api/me/profile", new UpdatePlayerProfileRequest(PreferredLocale: "en", MarketingOptIn: true));
        Assert.Equal(HttpStatusCode.OK, patched.StatusCode);
        Assert.Equal("en", (await patched.Content.ReadFromJsonAsync<PlayerProfileDto>())!.PreferredLocale);

        var me = await client.GetFromJsonAsync<MeDto>("/api/me");
        Assert.Equal("en", me!.Person.PreferredLocale);

        client.DefaultRequestHeaders.Add(
            PlayerAuthenticationMiddleware.OrganizationHeader, clubY.OrganizationId.ToString());
        var inY = await client.GetFromJsonAsync<PlayerProfileDto>("/api/me/profile");
        Assert.Equal("en", inY!.PreferredLocale);
        Assert.False(inY.MarketingOptIn);
    }

    [Fact]
    public async Task LanguageWeDoNotHave_IsRefused_RatherThanSilentlyStored()
    {
        await using var factory = new PlatformApiFactory();
        var person = await PlatformPersonTestData.AddPersonAsync(factory, "+992900000211");
        var club = await PlatformPersonTestData.AddClubAsync(factory, person.PlatformPersonId);
        using var client = factory.CreateClient();
        Authorize(client, await IssueAsync(factory, person.PlatformPersonId, club.PlayerAccountId));

        var patched = await client.PatchAsJsonAsync(
            "/api/me/profile", new UpdatePlayerProfileRequest(PreferredLocale: "xx", MarketingOptIn: null));

        Assert.Equal(HttpStatusCode.BadRequest, patched.StatusCode);
        Assert.Equal("tg", (await client.GetFromJsonAsync<MeDto>("/api/me"))!.Person.PreferredLocale);
    }

    private static void Authorize(HttpClient client, PlatformPersonSessionResponse tokens) =>
        client.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer", tokens.AccessToken);

    private static async Task<PlatformPersonSessionResponse> IssueAsync(
        PlatformApiFactory factory, Guid platformPersonId, Guid playerAccountId)
    {
        await using var scope = factory.Services.CreateAsyncScope();
        var db = scope.ServiceProvider.GetRequiredService<PlatformDbContext>();
        var service = scope.ServiceProvider.GetRequiredService<OpaquePlatformPersonTokenService>();
        var person = await db.PlatformPersons.SingleAsync(
            candidate => candidate.PlatformPersonId == platformPersonId);
        var account = await db.PlayerAccounts.SingleAsync(
            candidate => candidate.PlayerAccountId == playerAccountId);
        return await service.IssueAsync(person, account, CancellationToken.None);
    }

    /// <summary>
    /// Токен без закреплённого клуба. Такие выдаёт самостоятельная регистрация: человек скачал
    /// приложение дома и ни в один клуб ещё не заходил.
    /// </summary>
    private static async Task<PlatformPersonSessionResponse> IssueUnpinnedTokenAsync(
        PlatformApiFactory factory, Guid platformPersonId)
    {
        var tokenId = Guid.NewGuid();
        var token = $"{tokenId:N}.{Convert.ToHexString(RandomNumberGenerator.GetBytes(32))}";

        await using var scope = factory.Services.CreateAsyncScope();
        var db = scope.ServiceProvider.GetRequiredService<PlatformDbContext>();
        db.PlatformPersonAccessTokens.Add(new PlatformPersonAccessTokenEntity
        {
            PlatformPersonAccessTokenId = tokenId,
            PlatformPersonId = platformPersonId,
            PinnedOrganizationId = null,
            TokenHash = SHA256.HashData(Encoding.UTF8.GetBytes(token)),
            CreatedAtUtc = PlatformPersonTestData.Now,
            ExpiresAtUtc = DateTimeOffset.UtcNow.AddHours(1)
        });
        await db.SaveChangesAsync();

        return new PlatformPersonSessionResponse(
            null, null, "Фаррух", true,
            token, DateTimeOffset.UtcNow.AddHours(1), "unused", DateTimeOffset.UtcNow.AddDays(30),
            platformPersonId, "tg", ProfileCompleted: true);
    }
}
