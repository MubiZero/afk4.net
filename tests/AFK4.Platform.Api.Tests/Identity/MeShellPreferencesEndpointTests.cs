using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using AFK4.Platform.Api.Data;
using AFK4.Platform.Api.Identity;
using AFK4.Shared.Contracts.Devices;
using AFK4.Shared.Contracts.Players;
using AFK4.Shared.Contracts.Shell;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;

namespace AFK4.Platform.Api.Tests.Identity;

/// <summary>
/// «Мои настройки» и сохранённые входы в лаунчеры живут у аккаунта AFK4, а не у клуба
/// (docs/design/2026-12-20-player-shell-journey.md, §2–3): клуб для них не нужен.
/// </summary>
public sealed class MeShellPreferencesEndpointTests
{
    private static UpdatePlayerShellPreferencesRequest Everything(bool remember = false) => new(
        MouseSpeed: 14,
        MouseAcceleration: false,
        MouseSwapButtons: true,
        DoubleClickMs: 450,
        Volume: 35,
        MicMuted: true,
        KeyboardLayout: ShellKeyboardLayoutNames.English,
        Locale: "tg",
        FavoriteGames: [" 7c8d0a8e-0d4e-4b8e-9b3a-2f1d6c5b4a39 ", "own-app", "own-app"],
        RecentGames: ["own-app"],
        RememberLauncherSignIns: remember);

    [Fact]
    public async Task APersonWhoChangedNothing_GetsClubDefaults_AndNoConsent()
    {
        await using var factory = new PlatformApiFactory();
        var person = await PlatformPersonTestData.AddPersonAsync(factory, "+992900000951");
        using var client = factory.CreateClient();
        await AuthorizeAsync(factory, client, person.PlatformPersonId);

        var preferences = await client.GetFromJsonAsync<PlayerShellPreferencesDto>(PlayerShellPreferencesRoutes.Preferences);

        Assert.Null(preferences!.MouseSpeed);
        Assert.Null(preferences.KeyboardLayout);
        Assert.Empty(preferences.FavoriteGames);
        Assert.Empty(preferences.RecentGames);
        Assert.False(preferences.RememberLauncherSignIns);
        Assert.Null(preferences.UpdatedAtUtc);
    }

    // У человека ни одного клуба: настройки его, и в любом клубе сети они те же.
    [Fact]
    public async Task Preferences_AreSaved_AndReadBack_WithTidyGameLists()
    {
        await using var factory = new PlatformApiFactory();
        var person = await PlatformPersonTestData.AddPersonAsync(factory, "+992900000952");
        using var client = factory.CreateClient();
        await AuthorizeAsync(factory, client, person.PlatformPersonId);

        var response = await client.PutAsJsonAsync(PlayerShellPreferencesRoutes.Preferences, Everything(remember: true));

        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        var read = await client.GetFromJsonAsync<PlayerShellPreferencesDto>(PlayerShellPreferencesRoutes.Preferences);
        Assert.Equal(14, read!.MouseSpeed);
        Assert.False(read.MouseAcceleration);
        Assert.True(read.MouseSwapButtons);
        Assert.Equal(450, read.DoubleClickMs);
        Assert.Equal(35, read.Volume);
        Assert.True(read.MicMuted);
        Assert.Equal(ShellKeyboardLayoutNames.English, read.KeyboardLayout);
        Assert.Equal("tg", read.Locale);
        Assert.Equal(["7c8d0a8e-0d4e-4b8e-9b3a-2f1d6c5b4a39", "own-app"], read.FavoriteGames);
        Assert.Equal(["own-app"], read.RecentGames);
        Assert.True(read.RememberLauncherSignIns);
        Assert.NotNull(read.UpdatedAtUtc);

        // Сохраняется целиком: что не прислано — снова «как у клуба».
        await client.PutAsJsonAsync(PlayerShellPreferencesRoutes.Preferences,
            new UpdatePlayerShellPreferencesRequest(null, null, null, null, null, null, null, null, null, null, true));
        var cleared = await client.GetFromJsonAsync<PlayerShellPreferencesDto>(PlayerShellPreferencesRoutes.Preferences);
        Assert.Null(cleared!.MouseSpeed);
        Assert.Empty(cleared.FavoriteGames);
    }

    public static TheoryData<UpdatePlayerShellPreferencesRequest> Nonsense => new()
    {
        Everything() with { MouseSpeed = 0 },
        Everything() with { MouseSpeed = 21 },
        Everything() with { DoubleClickMs = 100 },
        Everything() with { Volume = 101 },
        Everything() with { KeyboardLayout = "DE" },
        Everything() with { Locale = "fr" },
        Everything() with { FavoriteGames = [" "] },
        Everything() with { FavoriteGames = [new string('a', PlayerShellPreferencesLimits.MaxGameKeyLength + 1)] },
        Everything() with { RecentGames = Enumerable.Range(0, PlayerShellPreferencesLimits.MaxRecentGames + 1).Select(index => $"game-{index}").ToList() }
    };

    // Значение вне предела не подрезается молча: человек думал бы, что выбрал одно, а получил другое.
    [Theory]
    [MemberData(nameof(Nonsense))]
    public async Task NonsensePreferences_AreRefused(UpdatePlayerShellPreferencesRequest request)
    {
        await using var factory = new PlatformApiFactory();
        var person = await PlatformPersonTestData.AddPersonAsync(factory, "+992900000953");
        using var client = factory.CreateClient();
        await AuthorizeAsync(factory, client, person.PlatformPersonId);

        var response = await client.PutAsJsonAsync(PlayerShellPreferencesRoutes.Preferences, request);

        Assert.Equal(HttpStatusCode.BadRequest, response.StatusCode);
        Assert.Contains(PlayerShellPreferencesErrorCodeNames.InvalidPreferences, await response.Content.ReadAsStringAsync());
        Assert.Null((await client.GetFromJsonAsync<PlayerShellPreferencesDto>(PlayerShellPreferencesRoutes.Preferences))!.UpdatedAtUtc);
    }

    // Выключил согласие — сохранённое стёрто сразу, а не «когда-нибудь».
    [Fact]
    public async Task TurningConsentOff_WipesEverySavedSignIn()
    {
        await using var factory = new PlatformApiFactory();
        var person = await PlatformPersonTestData.AddPersonAsync(factory, "+992900000954");
        using var client = factory.CreateClient();
        await AuthorizeAsync(factory, client, person.PlatformPersonId);
        await client.PutAsJsonAsync(PlayerShellPreferencesRoutes.Preferences, Everything(remember: true));
        await AddSignInAsync(factory, person.PlatformPersonId);
        Assert.Single((await client.GetFromJsonAsync<PlayerLauncherSignInDto[]>(LauncherSignInRoutes.Mine))!);

        var off = await client.PutAsJsonAsync(PlayerShellPreferencesRoutes.Preferences, Everything(remember: false));

        Assert.Equal(HttpStatusCode.OK, off.StatusCode);
        Assert.Empty((await client.GetFromJsonAsync<PlayerLauncherSignInDto[]>(LauncherSignInRoutes.Mine))!);
        await using var scope = factory.Services.CreateAsyncScope();
        var db = scope.ServiceProvider.GetRequiredService<PlatformDbContext>();
        Assert.False(await db.PlayerLauncherSignIns.AnyAsync(row => row.PlatformPersonId == person.PlatformPersonId));
    }

    // Список показывает, где вход сохранён, но не само тело; «Забыть» стирает один вход или все.
    [Fact]
    public async Task SavedSignIns_AreListedWithTheClub_AndCanBeForgotten()
    {
        await using var factory = new PlatformApiFactory();
        var person = await PlatformPersonTestData.AddPersonAsync(factory, "+992900000955");
        var stranger = await PlatformPersonTestData.AddPersonAsync(factory, "+992900000956");
        using var client = factory.CreateClient();
        await AuthorizeAsync(factory, client, person.PlatformPersonId);
        await AddSignInAsync(factory, person.PlatformPersonId);
        await AddSignInAsync(factory, stranger.PlatformPersonId);

        var listed = await client.GetFromJsonAsync<PlayerLauncherSignInDto[]>(LauncherSignInRoutes.Mine);

        var signIn = Assert.Single(listed!);
        Assert.Equal(LauncherSignInNames.Steam, signIn.Launcher);
        Assert.Equal("CyberX", signIn.CapturedAtClubName);
        Assert.DoesNotContain("secret", await (await client.GetAsync(LauncherSignInRoutes.Mine)).Content.ReadAsStringAsync());

        Assert.Equal(HttpStatusCode.NoContent, (await client.DeleteAsync(LauncherSignInRoutes.MineOne(LauncherSignInNames.Steam))).StatusCode);
        Assert.Empty((await client.GetFromJsonAsync<PlayerLauncherSignInDto[]>(LauncherSignInRoutes.Mine))!);

        await AddSignInAsync(factory, person.PlatformPersonId);
        Assert.Equal(HttpStatusCode.NoContent, (await client.DeleteAsync(LauncherSignInRoutes.Mine)).StatusCode);
        Assert.Empty((await client.GetFromJsonAsync<PlayerLauncherSignInDto[]>(LauncherSignInRoutes.Mine))!);

        // Чужие входы не тронуты.
        await using var scope = factory.Services.CreateAsyncScope();
        var db = scope.ServiceProvider.GetRequiredService<PlatformDbContext>();
        Assert.True(await db.PlayerLauncherSignIns.AnyAsync(row => row.PlatformPersonId == stranger.PlatformPersonId));
    }

    [Fact]
    public async Task WithoutSigningIn_NothingIsReadOrChanged()
    {
        await using var factory = new PlatformApiFactory();
        using var client = factory.CreateClient();

        Assert.Equal(HttpStatusCode.Unauthorized, (await client.GetAsync(PlayerShellPreferencesRoutes.Preferences)).StatusCode);
        Assert.Equal(HttpStatusCode.Unauthorized, (await client.PutAsJsonAsync(PlayerShellPreferencesRoutes.Preferences, Everything())).StatusCode);
        Assert.Equal(HttpStatusCode.Unauthorized, (await client.GetAsync(LauncherSignInRoutes.Mine)).StatusCode);
        Assert.Equal(HttpStatusCode.Unauthorized, (await client.DeleteAsync(LauncherSignInRoutes.Mine)).StatusCode);
    }

    private static async Task AddSignInAsync(PlatformApiFactory factory, Guid platformPersonId)
    {
        await using var scope = factory.Services.CreateAsyncScope();
        var db = scope.ServiceProvider.GetRequiredService<PlatformDbContext>();
        var organizationId = Guid.NewGuid();
        db.Organizations.Add(new OrganizationEntity
        {
            OrganizationId = organizationId,
            Slug = $"club-{organizationId.ToString("N")[..6]}",
            Name = "CyberX",
            Status = "active",
            CreatedAtUtc = DateTimeOffset.UtcNow,
            UpdatedAtUtc = DateTimeOffset.UtcNow
        });
        db.PlayerLauncherSignIns.Add(new PlayerLauncherSignInEntity
        {
            PlatformPersonId = platformPersonId,
            Launcher = LauncherSignInNames.Steam,
            Ciphertext = "secret",
            SizeBytes = 6,
            CapturedAtUtc = DateTimeOffset.UtcNow,
            CapturedDeviceId = Guid.NewGuid(),
            CapturedOrganizationId = organizationId,
            CapturedBranchId = TestIds.BranchId
        });
        await db.SaveChangesAsync();
    }

    private static async Task AuthorizeAsync(PlatformApiFactory factory, HttpClient client, Guid platformPersonId)
    {
        await using var scope = factory.Services.CreateAsyncScope();
        var db = scope.ServiceProvider.GetRequiredService<PlatformDbContext>();
        var tokens = scope.ServiceProvider.GetRequiredService<OpaquePlatformPersonTokenService>();
        var person = await db.PlatformPersons.SingleAsync(candidate => candidate.PlatformPersonId == platformPersonId);
        var session = await tokens.IssueAsync(person, null, CancellationToken.None);
        client.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer", session.AccessToken);
    }
}
