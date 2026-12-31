using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using AFK4.Platform.Api.Data;
using AFK4.Shared.Contracts.Devices;
using AFK4.Shared.Contracts.Identity;
using AFK4.Shared.Contracts.Install;
using AFK4.Shared.Contracts.Players;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;

namespace AFK4.Platform.Api.Tests.Devices;

/// <summary>
/// Вход в Steam за аккаунтом игрока (docs/design/2026-12-20-player-shell-journey.md, §3). Граница:
/// тело уходит только на ПК, где этот игрок сейчас сидит в своей сессии, и принимается только от
/// ПК его сессии, при его согласии и разрешении клуба.
/// </summary>
public sealed class LauncherSignInEndpointTests
{
    private const string SteamFiles = "bG9naW51c2Vycy52ZGY="; // base64 «loginusers.vdf»

    private static string ProtectionRoute =>
        $"/api/organizations/{TestIds.OrganizationId:D}/branches/{TestIds.BranchId:D}/settings/protection";

    [Fact]
    public async Task ACapturedSignIn_ComesBack_AtTheOwnersNextSession()
    {
        await using var fixture = DevicePlayerFixture.Create();
        await fixture.SeedAsync();
        await KeepSteamAsync(fixture);
        await ConsentAsync(fixture, fixture.PlayerAccountId);
        var first = await fixture.StartSessionAsync(fixture.PlayerAccountId);
        await fixture.EndSessionAsync(first);
        fixture.Clock.Advance(TimeSpan.FromMinutes(2));

        var captured = await CaptureAsync(fixture, first, SteamFiles);

        Assert.Equal(HttpStatusCode.NoContent, captured.StatusCode);
        fixture.Clock.Advance(TimeSpan.FromDays(3));
        var next = await fixture.StartSessionAsync(fixture.PlayerAccountId);
        var restored = await RestoreAsync(fixture, next);
        var item = Assert.Single(restored.Items);
        Assert.Equal(LauncherSignInNames.Steam, item.Launcher);
        Assert.Equal(SteamFiles, item.PayloadBase64);

        // В базе тело зашифровано: открытым текстом его там нет.
        await using var scope = fixture.Factory.Services.CreateAsyncScope();
        var db = scope.ServiceProvider.GetRequiredService<PlatformDbContext>();
        var row = await db.PlayerLauncherSignIns.AsNoTracking().SingleAsync();
        Assert.DoesNotContain(SteamFiles, row.Ciphertext);
        Assert.Equal(14, row.SizeBytes);
        Assert.Equal(fixture.Device.DeviceId, row.CapturedDeviceId);
    }

    // Гость, сессия без согласия, ПК клуба, который входы не помнит, закончившаяся сессия: ничего
    // не возвращается, и это не ошибка — агент начинает с чистого лаунчера.
    [Fact]
    public async Task NothingComesBack_WithoutConsent_ClubPermission_OrALiveSessionOfTheOwner()
    {
        await using var fixture = DevicePlayerFixture.Create();
        await fixture.SeedAsync();
        var personId = await PersonOfAsync(fixture, fixture.PlayerAccountId);
        await StoreSignInAsync(fixture, personId);

        // Согласие есть, а клуб Steam не помнит.
        await ConsentAsync(fixture, fixture.PlayerAccountId);
        var session = await fixture.StartSessionAsync(fixture.PlayerAccountId);
        Assert.Empty((await RestoreAsync(fixture, session)).Items);

        // Клуб помнит — теперь возвращается.
        await KeepSteamAsync(fixture);
        Assert.Single((await RestoreAsync(fixture, session)).Items);

        // Сессия кончилась — за ПК уже следующий.
        await fixture.EndSessionAsync(session);
        Assert.Empty((await RestoreAsync(fixture, session)).Items);

        // Гость без аккаунта.
        var guest = await fixture.StartSessionAsync(playerAccountId: null);
        Assert.Empty((await RestoreAsync(fixture, guest)).Items);

        // Игрок выключил согласие.
        await ConsentAsync(fixture, fixture.PlayerAccountId, remember: false);
        var again = await fixture.StartSessionAsync(fixture.PlayerAccountId);
        Assert.Empty((await RestoreAsync(fixture, again)).Items);
    }

    // Чужой игрок за этим ПК не получает вход владельца сохранённого.
    [Fact]
    public async Task AnotherPlayersSession_GetsNothingOfTheOwner()
    {
        await using var fixture = DevicePlayerFixture.Create();
        await fixture.SeedAsync();
        await KeepSteamAsync(fixture);
        await ConsentAsync(fixture, fixture.PlayerAccountId);
        await StoreSignInAsync(fixture, await PersonOfAsync(fixture, fixture.PlayerAccountId));
        var other = await fixture.AddPlayerAsync();
        await ConsentAsync(fixture, other.PlayerAccountId);

        var session = await fixture.StartSessionAsync(other.PlayerAccountId);

        Assert.Empty((await RestoreAsync(fixture, session)).Items);
    }

    [Fact]
    public async Task ASessionOfAnotherPc_IsNeitherReadNorWritten()
    {
        await using var fixture = DevicePlayerFixture.Create();
        await fixture.SeedAsync();
        await KeepSteamAsync(fixture);
        await ConsentAsync(fixture, fixture.PlayerAccountId);
        await StoreSignInAsync(fixture, await PersonOfAsync(fixture, fixture.PlayerAccountId));
        var session = await fixture.StartSessionAsync(fixture.PlayerAccountId);
        var stranger = await fixture.EnrollAnotherDeviceAsync();

        var write = await CaptureAsync(fixture, session, SteamFiles, device: stranger);
        var read = await RestoreAsync(fixture, session, device: stranger);

        Assert.Equal(HttpStatusCode.Conflict, write.StatusCode);
        Assert.Contains(LauncherSignInErrorCodeNames.SessionNotOnDevice, await write.Content.ReadAsStringAsync());
        Assert.Empty(read.Items);
    }

    // Окно после конца сессии короткое: позже за ПК мог сесть следующий.
    [Fact]
    public async Task ACaptureAfterTheWindow_IsRefused()
    {
        await using var fixture = DevicePlayerFixture.Create();
        await fixture.SeedAsync();
        await KeepSteamAsync(fixture);
        await ConsentAsync(fixture, fixture.PlayerAccountId);
        var session = await fixture.StartSessionAsync(fixture.PlayerAccountId);
        await fixture.EndSessionAsync(session);
        fixture.Clock.Advance(TimeSpan.FromMinutes(LauncherSignInLimits.CaptureWindowMinutes + 1));

        var response = await CaptureAsync(fixture, session, SteamFiles);

        Assert.Equal(HttpStatusCode.Forbidden, response.StatusCode);
        Assert.Contains(LauncherSignInErrorCodeNames.NotAllowed, await response.Content.ReadAsStringAsync());
        await AssertNothingStoredAsync(fixture);
    }

    [Fact]
    public async Task ACapture_WithoutConsentOrClubPermission_IsRefused()
    {
        await using var fixture = DevicePlayerFixture.Create();
        await fixture.SeedAsync();
        var session = await fixture.StartSessionAsync(fixture.PlayerAccountId);

        // Клуб помнит, игрок не соглашался.
        await KeepSteamAsync(fixture);
        Assert.Equal(HttpStatusCode.Forbidden, (await CaptureAsync(fixture, session, SteamFiles)).StatusCode);

        // Гость без аккаунта.
        var guest = await fixture.StartSessionAsync(playerAccountId: null);
        Assert.Equal(HttpStatusCode.Forbidden, (await CaptureAsync(fixture, guest, SteamFiles)).StatusCode);
        await AssertNothingStoredAsync(fixture);
    }

    [Fact]
    public async Task ABigOrUnknownCapture_IsRefused_AndAnEmptyOneForgets()
    {
        await using var fixture = DevicePlayerFixture.Create();
        await fixture.SeedAsync();
        await KeepSteamAsync(fixture);
        await ConsentAsync(fixture, fixture.PlayerAccountId);
        var session = await fixture.StartSessionAsync(fixture.PlayerAccountId);

        var big = await CaptureAsync(fixture, session, Convert.ToBase64String(new byte[LauncherSignInLimits.MaxPayloadBytes + 1]));
        var epic = await CaptureAsync(fixture, session, SteamFiles, launcher: "epic");

        Assert.Equal(HttpStatusCode.RequestEntityTooLarge, big.StatusCode);
        Assert.Contains(LauncherSignInErrorCodeNames.PayloadTooLarge, await big.Content.ReadAsStringAsync());
        Assert.Equal(HttpStatusCode.BadRequest, epic.StatusCode);
        Assert.Contains(LauncherSignInErrorCodeNames.UnknownLauncher, await epic.Content.ReadAsStringAsync());
        await AssertNothingStoredAsync(fixture);

        Assert.Equal(HttpStatusCode.NoContent, (await CaptureAsync(fixture, session, SteamFiles)).StatusCode);
        // Игрок вышел из Steam сам: агент присылает пустое тело — сохранённое стирается.
        Assert.Equal(HttpStatusCode.NoContent, (await CaptureAsync(fixture, session, payload: null)).StatusCode);
        await AssertNothingStoredAsync(fixture);
    }

    [Fact]
    public async Task WithoutTheDeviceKey_NothingIsReadOrWritten()
    {
        await using var fixture = DevicePlayerFixture.Create();
        await fixture.SeedAsync();
        var session = await fixture.StartSessionAsync(fixture.PlayerAccountId);

        using var read = new HttpRequestMessage(HttpMethod.Get, LauncherSignInRoutes.Device(
            fixture.Device.DeviceId, fixture.Device.OrganizationId, fixture.Device.BranchId, session));
        read.Headers.Add(DeviceCredentialHeaders.CredentialSecret, "не-тот-ключ");
        Assert.Equal(HttpStatusCode.Unauthorized, (await fixture.Client.SendAsync(read)).StatusCode);
        Assert.Equal(HttpStatusCode.Unauthorized, (await CaptureAsync(fixture, session, SteamFiles, credential: "не-тот-ключ")).StatusCode);
    }

    // Оболочка на ПК ходит в «Мои настройки» токеном, привязанным к этому ПК: такой токен туда пускают.
    [Fact]
    public async Task ThePcBoundToken_ReadsAndSavesMyPreferences()
    {
        await using var fixture = DevicePlayerFixture.Create();
        await fixture.SeedAsync();
        var signIn = await fixture.SignInAsync(fixture.Pin);
        var token = (await signIn.Content.ReadFromJsonAsync<PlatformPersonSessionResponse>())!.AccessToken;
        using var shell = fixture.Factory.CreateClient();
        shell.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer", token);

        var saved = await shell.PutAsJsonAsync(PlayerShellPreferencesRoutes.Preferences,
            new UpdatePlayerShellPreferencesRequest(8, false, null, null, 40, null, null, null, ["own-app"], null, true));

        Assert.Equal(HttpStatusCode.OK, saved.StatusCode);
        Assert.Equal(8, (await shell.GetFromJsonAsync<PlayerShellPreferencesDto>(PlayerShellPreferencesRoutes.Preferences))!.MouseSpeed);
        Assert.Equal(HttpStatusCode.OK, (await shell.GetAsync(LauncherSignInRoutes.Mine)).StatusCode);
    }

    private static async Task KeepSteamAsync(DevicePlayerFixture fixture)
    {
        var current = (await fixture.Client.GetFromJsonAsync<BranchProtectionProfileDto>(ProtectionRoute))!.Profile;
        var response = await fixture.Client.PutAsJsonAsync(ProtectionRoute, new UpdateBranchProtectionProfileRequest(
            TestIds.OrganizationId,
            current.Version,
            BlockRemovableStorage: false,
            BlockBrowserDownloads: false,
            BlockBrowserIncognito: false,
            DisableRunDialog: true,
            HiddenDrives: [],
            UrlBlocklist: [],
            BlockedWindows: [],
            ClearAfterSession: SessionTraceNames.All,
            KeepLauncherSignIns: [LauncherSignInNames.Steam]));
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
    }

    private static async Task ConsentAsync(DevicePlayerFixture fixture, Guid playerAccountId, bool remember = true)
    {
        var personId = await PersonOfAsync(fixture, playerAccountId);
        await using var scope = fixture.Factory.Services.CreateAsyncScope();
        var db = scope.ServiceProvider.GetRequiredService<PlatformDbContext>();
        var row = await db.PlayerShellPreferences.SingleOrDefaultAsync(candidate => candidate.PlatformPersonId == personId);
        if (row is null)
        {
            row = new PlayerShellPreferencesEntity { PlatformPersonId = personId };
            db.PlayerShellPreferences.Add(row);
        }

        row.RememberLauncherSignIns = remember;
        row.UpdatedAtUtc = fixture.Clock.GetUtcNow();
        await db.SaveChangesAsync();
    }

    private static async Task<Guid> PersonOfAsync(DevicePlayerFixture fixture, Guid playerAccountId)
    {
        await using var scope = fixture.Factory.Services.CreateAsyncScope();
        var db = scope.ServiceProvider.GetRequiredService<PlatformDbContext>();
        return (await db.PlayerAccounts.AsNoTracking().SingleAsync(account => account.PlayerAccountId == playerAccountId)).PlatformPersonId!.Value;
    }

    /// <summary>Вход, снятый когда-то раньше, в другом визите: тем же путём, что и снятие агентом.</summary>
    private static async Task StoreSignInAsync(DevicePlayerFixture fixture, Guid personId)
    {
        await using var scope = fixture.Factory.Services.CreateAsyncScope();
        var db = scope.ServiceProvider.GetRequiredService<PlatformDbContext>();
        var protector = scope.ServiceProvider.GetRequiredService<AFK4.Platform.Api.Security.AesGcmSecretProtector>();
        db.PlayerLauncherSignIns.Add(new PlayerLauncherSignInEntity
        {
            PlatformPersonId = personId,
            Launcher = LauncherSignInNames.Steam,
            Ciphertext = protector.Protect(SteamFiles),
            SizeBytes = 14,
            CapturedAtUtc = fixture.Clock.GetUtcNow(),
            CapturedDeviceId = fixture.Device.DeviceId,
            CapturedOrganizationId = fixture.Device.OrganizationId,
            CapturedBranchId = fixture.Device.BranchId
        });
        await db.SaveChangesAsync();
    }

    private static async Task AssertNothingStoredAsync(DevicePlayerFixture fixture)
    {
        await using var scope = fixture.Factory.Services.CreateAsyncScope();
        var db = scope.ServiceProvider.GetRequiredService<PlatformDbContext>();
        Assert.False(await db.PlayerLauncherSignIns.AnyAsync());
    }

    private static Task<HttpResponseMessage> CaptureAsync(
        DevicePlayerFixture fixture,
        Guid sessionId,
        string? payload,
        string launcher = LauncherSignInNames.Steam,
        InstallEnrollResponse? device = null,
        string? credential = null)
    {
        device ??= fixture.Device;
        var message = new HttpRequestMessage(HttpMethod.Put, LauncherSignInRoutes.DeviceUpload(device.DeviceId))
        {
            Content = JsonContent.Create(new CaptureDeviceLauncherSignInsRequest(
                device.OrganizationId, device.BranchId, sessionId, [new DeviceLauncherSignInUploadDto(launcher, payload)]))
        };
        message.Headers.Add(DeviceCredentialHeaders.CredentialSecret, credential ?? device.CredentialSecret);
        return fixture.Client.SendAsync(message);
    }

    private static async Task<DeviceLauncherSignInsDto> RestoreAsync(
        DevicePlayerFixture fixture, Guid sessionId, InstallEnrollResponse? device = null)
    {
        device ??= fixture.Device;
        using var message = new HttpRequestMessage(HttpMethod.Get, LauncherSignInRoutes.Device(
            device.DeviceId, device.OrganizationId, device.BranchId, sessionId));
        message.Headers.Add(DeviceCredentialHeaders.CredentialSecret, device.CredentialSecret);
        var response = await fixture.Client.SendAsync(message);
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        var body = (await response.Content.ReadFromJsonAsync<DeviceLauncherSignInsDto>())!;
        Assert.Equal(sessionId, body.SessionId);
        return body;
    }
}
