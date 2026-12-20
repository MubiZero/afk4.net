using AFK4.Agent.Service.Enforcement;
using AFK4.Agent.Service.Shell;
using AFK4.Shared.Contracts.Sessions;
using AFK4.Shared.Contracts.Shell;

namespace AFK4.Agent.Service.Tests;

/// <summary>
/// Сборщик состояния оболочки — то, что игрок видит на экране. Раньше оно собиралось внутри
/// работника и проверялось только прогоном всего цикла с HTTP-заглушкой: минута ожидания на
/// кадр и ни одной проверки того, что агент говорит правду о связи.
/// </summary>
public sealed class PlayerShellStateBuilderTests
{
    private static readonly DateTimeOffset Now = DateTimeOffset.Parse("2026-09-24T20:00:00Z");
    private static readonly Guid SessionId = Guid.Parse("992624cf-77d1-413b-8e51-6f88872183eb");

    [Fact]
    public void Locked_WithFreshContact_IsLockedAndShowsTheSeatingCode()
    {
        var fixture = new Fixture();
        fixture.Contact(Now.AddSeconds(-5), intervalSeconds: 10);
        fixture.Heartbeat.Record("418207", Now.AddMinutes(1), branding: null, intervalSeconds: 10);

        var state = fixture.Build();

        Assert.Equal(PlayerShellStateNames.Locked, state.State);
        Assert.True(state.IsOnline);
        Assert.Equal("418207", state.SeatingCode);
        Assert.Equal(Now.AddMinutes(1), state.SeatingCodeExpiresAtUtc);
        Assert.Equal(Now.AddSeconds(-5), state.LastContactUtc);
        Assert.Equal(Now, state.ObservedAtUtc);
    }

    [Fact]
    public void Locked_WithoutContactForTwoIntervals_IsOfflineAndHidesTheSeatingCode()
    {
        // Показать старый код значит позвать человека к машине, которую сервер ему не отдаст.
        var fixture = new Fixture();
        fixture.Heartbeat.Record("418207", Now.AddMinutes(1), branding: null, intervalSeconds: 10);
        fixture.Contact(Now.AddSeconds(-40), intervalSeconds: 10);

        var state = fixture.Build();

        Assert.Equal(PlayerShellStateNames.Offline, state.State);
        Assert.False(state.IsOnline);
        Assert.Null(state.SeatingCode);
        Assert.Equal(PlayerShellWarningKinds.Connectivity, state.WarningKind);
    }

    [Fact]
    public void Locked_BeforeAnyContactSinceStart_IsOffline()
    {
        var state = new Fixture().Build();

        Assert.Equal(PlayerShellStateNames.Offline, state.State);
        Assert.False(state.IsOnline);
        Assert.Null(state.LastContactUtc);
    }

    [Fact]
    public void Locked_WithAnExpiredSeatingCode_HidesIt()
    {
        var fixture = new Fixture();
        fixture.Contact(Now.AddSeconds(-2), intervalSeconds: 10);
        fixture.Heartbeat.Record("418207", Now.AddSeconds(-1), branding: null, intervalSeconds: 10);

        var state = fixture.Build();

        Assert.Equal(PlayerShellStateNames.Locked, state.State);
        Assert.Null(state.SeatingCode);
    }

    [Fact]
    public void Active_WithMoreThanAMinuteLeft_IsActive()
    {
        var fixture = new Fixture();
        fixture.Contact(Now.AddSeconds(-2), intervalSeconds: 3);
        fixture.StartSession(Now.AddMinutes(30));

        var state = fixture.Build();

        Assert.Equal(PlayerShellStateNames.Active, state.State);
        Assert.Equal(SessionId, state.SessionId);
        Assert.Equal(1800, state.RemainingSeconds);
        Assert.Null(state.SeatingCode);
        Assert.Equal(PlayerShellWarningKinds.None, state.WarningKind);
    }

    [Fact]
    public void Active_InTheLastMinute_IsEnding()
    {
        var fixture = new Fixture();
        fixture.Contact(Now.AddSeconds(-2), intervalSeconds: 3);
        fixture.StartSession(Now.AddSeconds(45));

        var state = fixture.Build();

        Assert.Equal(PlayerShellStateNames.Ending, state.State);
        Assert.Equal(PlayerShellWarningKinds.LowTime, state.WarningKind);
    }

    [Fact]
    public void Active_WhenTheConnectionDrops_StaysActiveButSaysSo()
    {
        // Оплаченная сессия идёт по аренде, экран лишь честно говорит, что связи нет.
        var fixture = new Fixture();
        fixture.Contact(Now.AddMinutes(-2), intervalSeconds: 10);
        fixture.StartSession(Now.AddMinutes(30));

        var state = fixture.Build();

        Assert.Equal(PlayerShellStateNames.Active, state.State);
        Assert.False(state.IsOnline);
        Assert.Equal(PlayerShellWarningKinds.Connectivity, state.WarningKind);
    }

    [Fact]
    public void Grace_IsReportedAsConnectivity_NotAsCreditLimit()
    {
        var fixture = new Fixture();
        fixture.Contact(Now.AddMinutes(-3), intervalSeconds: 10);
        fixture.RuntimeState.Save(AgentRuntimeState.Grace(SessionId, Now.AddMinutes(-1), Now));

        var state = fixture.Build();

        Assert.Equal(PlayerShellStateNames.Grace, state.State);
        Assert.True(state.IsGraceMode);
        Assert.Equal(PlayerShellWarningKinds.Connectivity, state.WarningKind);
    }

    [Fact]
    public void ServerWarning_ShowsWhenTheMachineItselfHasNothingToSay()
    {
        var fixture = new Fixture();
        fixture.Contact(Now.AddSeconds(-2), intervalSeconds: 3);
        fixture.StartSession(Now.AddMinutes(30));
        fixture.Warnings.Warn(SessionId, PlayerShellWarningKinds.CreditLimit);

        var state = fixture.Build();

        Assert.Equal(PlayerShellWarningKinds.CreditLimit, state.WarningKind);
    }

    [Fact]
    public void Active_BelowTheClubsWarningThreshold_WarnsAboutTime()
    {
        var fixture = new Fixture();
        fixture.Contact(Now.AddSeconds(-2), intervalSeconds: 3);
        fixture.StartSession(Now.AddSeconds(200));

        var state = fixture.Build();

        Assert.Equal(PlayerShellStateNames.Active, state.State);
        Assert.Equal(300, state.WarningThresholdSeconds);
        Assert.Equal(PlayerShellWarningKinds.LowTime, state.WarningKind);
    }

    // Предупреждение прошлой сессии не должно висеть на следующем игроке.
    [Fact]
    public void ServerWarning_FromAnotherSession_IsDropped()
    {
        var fixture = new Fixture();
        fixture.Contact(Now.AddSeconds(-2), intervalSeconds: 3);
        fixture.StartSession(Now.AddMinutes(30));
        fixture.Warnings.Warn(Guid.Parse("11111111-1111-4111-8111-111111111111"), PlayerShellWarningKinds.CreditLimit);

        var state = fixture.Build();

        Assert.Equal(PlayerShellWarningKinds.None, state.WarningKind);
        Assert.Null(fixture.Warnings.Current);
    }

    // Оформление меняют в панели, и на игровой ПК оно приезжает сердцебиением. Конфиг машины
    // остаётся запасным вариантом для самого первого запуска — до первого ответа сервера.
    [Fact]
    public void Branding_FromTheHeartbeat_BeatsTheConfiguredOne()
    {
        var fixture = new Fixture(clubName: "Из конфига");
        Assert.Equal("Из конфига", fixture.Build().Branding!.ClubName);

        fixture.Heartbeat.Record(null, null, new ShellBrandingDto("Клуб «Орион»", "https://api.afk4.net/branding/presets/bolt.svg", "#C8FF00"), 10);

        var branding = fixture.Build().Branding!;
        Assert.Equal("Клуб «Орион»", branding.ClubName);
        Assert.Equal("#C8FF00", branding.AccentColor);
    }

    // Список игр берётся из той же настройки, по которой агент решает, что ему разрешено
    // запускать. Игра, которой на машине больше нет, показывается недоступной, а не прячется:
    // «вчера была, сегодня нет» должно быть видно и игроку, и клубу.
    [Fact]
    public void LauncherApps_FollowTheSameListTheAgentLaunchesFrom()
    {
        var presentExecutable = Path.Combine(Path.GetTempPath(), $"afk4-launcher-{Guid.NewGuid():N}.exe");
        File.WriteAllText(presentExecutable, "not a real game");
        try
        {
            var fixture = new Fixture();
            fixture.Options.LauncherApps.Add(new AgentLauncherAppOptions
            {
                AppId = "cs2",
                DisplayName = "Counter-Strike 2",
                Category = "Шутеры",
                ExecutablePath = presentExecutable
            });
            fixture.Options.LauncherApps.Add(new AgentLauncherAppOptions
            {
                AppId = "removed-game",
                DisplayName = "Снесённая игра",
                ExecutablePath = Path.Combine(Path.GetTempPath(), $"afk4-missing-{Guid.NewGuid():N}.exe")
            });
            fixture.Options.LauncherApps.Add(new AgentLauncherAppOptions
            {
                AppId = "disabled-game",
                DisplayName = "Выключенная игра",
                ExecutablePath = presentExecutable,
                IsEnabled = false
            });

            var apps = fixture.Build().LauncherApps;

            Assert.Equal(2, apps.Count);
            var live = apps.Single(app => app.AppId == "cs2");
            Assert.Equal("Шутеры", live.Category);
            Assert.True(live.IsAvailable);
            // Жанр не задан — значит, пусто: прежнее английское «Games» попадало в русский экран.
            Assert.Equal(string.Empty, apps.Single(app => app.AppId == "removed-game").Category);
            Assert.False(apps.Single(app => app.AppId == "removed-game").IsAvailable);
            Assert.DoesNotContain(apps, app => app.AppId == "disabled-game");
        }
        finally
        {
            File.Delete(presentExecutable);
        }
    }

    [Fact]
    public void ApiBaseUrl_ComesFromTheAgentsOwnSettings()
    {
        var state = new Fixture().Build();

        Assert.Equal("https://api.example.test/", state.ApiBaseUrl);
    }

    [Fact]
    public void OnlineWindow_FollowsTheIntervalTheServerNamed()
    {
        // Сервер ускоряет сердцебиение до 3 с, пока команды в пути, и замедляет до минуты.
        // Окно «на связи» идёт за ним, а не за жёсткой цифрой.
        Assert.True(ShellConnectivity.IsOnline(Now.AddSeconds(-100), intervalSeconds: 60, Now));
        Assert.False(ShellConnectivity.IsOnline(Now.AddSeconds(-20), intervalSeconds: 3, Now));
        Assert.True(ShellConnectivity.IsOnline(Now.AddSeconds(-14), intervalSeconds: 3, Now));
        Assert.False(ShellConnectivity.IsOnline(null, intervalSeconds: 10, Now));
    }

    [Fact]
    public void SeatOwnerAndFeatures_FromTheHeartbeat_ReachTheScreen()
    {
        var fixture = new Fixture();
        fixture.Contact(Now.AddSeconds(-2), intervalSeconds: 10);
        var owner = Guid.NewGuid();
        fixture.Heartbeat.RecordPlace(
            new AFK4.Shared.Contracts.Devices.DeviceSeatDto("ПК 07", "Общий зал"),
            new AFK4.Shared.Contracts.Devices.DeviceSessionOwnerDto(AFK4.Shared.Contracts.Devices.DeviceSessionOwnerKindNames.Player, owner),
            ["player_shop"]);

        var state = fixture.Build();

        Assert.Equal("ПК 07", state.SeatLabel);
        Assert.Equal("Общий зал", state.ZoneName);
        Assert.Equal(AFK4.Shared.Contracts.Devices.DeviceSessionOwnerKindNames.Player, state.SessionOwnerKind);
        Assert.Equal(owner, state.SessionOwnerPlayerAccountId);
        Assert.Equal(["player_shop"], state.Features);
    }

    // Сразу после старта аренда уже на ПК, а последнее сердцебиение ещё о прошлой сессии: её
    // владелец — не владелец новой. Ни роли, ни возраста до сердцебиения о новой сессии.
    [Fact]
    public void RightAfterStart_ThePreviousSessionOwner_IsNotTheNewOnes()
    {
        var fixture = new Fixture(catalog: new FixedCatalog(
        [
            new AFK4.Agent.Service.Games.LauncherEntry("g1", "CS2", "Шутер", null, "", false, null, 18)
        ]));
        fixture.Contact(Now.AddSeconds(-2), intervalSeconds: 10);
        var previousOwner = Guid.NewGuid();
        fixture.Heartbeat.RecordPlace(
            seat: null,
            new AFK4.Shared.Contracts.Devices.DeviceSessionOwnerDto(
                AFK4.Shared.Contracts.Devices.DeviceSessionOwnerKindNames.Player, previousOwner, PlayerAge: 14),
            features: null);
        fixture.Heartbeat.RecordLiveSession(new AFK4.Shared.Contracts.Devices.DeviceLiveSessionDto(Guid.NewGuid(), Now.AddHours(-2), Now.AddMinutes(-1)));
        fixture.StartSession(Now.AddMinutes(15));

        var justStarted = fixture.Build();

        Assert.Null(justStarted.SessionOwnerKind);
        Assert.Null(justStarted.SessionOwnerPlayerAccountId);
        Assert.False(justStarted.LauncherApps[0].AgeLocked);

        var owner = Guid.NewGuid();
        fixture.Heartbeat.RecordPlace(
            seat: null,
            new AFK4.Shared.Contracts.Devices.DeviceSessionOwnerDto(
                AFK4.Shared.Contracts.Devices.DeviceSessionOwnerKindNames.Player, owner, PlayerAge: 16),
            features: null);
        fixture.Heartbeat.RecordLiveSession(new AFK4.Shared.Contracts.Devices.DeviceLiveSessionDto(SessionId, Now.AddMinutes(-1), Now.AddHours(2)));

        var known = fixture.Build();

        Assert.Equal(owner, known.SessionOwnerPlayerAccountId);
        Assert.True(known.LauncherApps[0].AgeLocked);
    }

    // Пауза и блокировка администратора держат ПК запертым, но за ним чужая сессия: экран не должен
    // рисовать витрину свободного места — сервер называет причину, агент её передаёт.
    [Theory]
    [InlineData(AFK4.Shared.Contracts.Devices.DeviceLiveSessionHoldNames.Paused)]
    [InlineData(AFK4.Shared.Contracts.Devices.DeviceLiveSessionHoldNames.Operator)]
    public void LockedPc_WithSomeonesSession_ReportsWhyItIsHeld(string hold)
    {
        var fixture = new Fixture();
        fixture.Contact(Now.AddSeconds(-2), intervalSeconds: 10);
        fixture.Heartbeat.RecordLiveSession(new AFK4.Shared.Contracts.Devices.DeviceLiveSessionDto(SessionId, Now.AddMinutes(-5), Now.AddHours(1), hold));

        var state = fixture.Build();

        Assert.Equal(PlayerShellStateNames.Locked, state.State);
        Assert.Equal(hold, state.HoldKind);
        Assert.Null(state.SeatingCode);
    }

    [Fact]
    public void FreeLockedPc_HasNoHold()
    {
        var fixture = new Fixture();
        fixture.Contact(Now.AddSeconds(-2), intervalSeconds: 10);
        fixture.Heartbeat.RecordLiveSession(null);

        Assert.Null(fixture.Build().HoldKind);
    }

    [Fact]
    public void HeldPc_WithoutConnection_SaysOffline_NotAStaleHold()
    {
        var fixture = new Fixture();
        fixture.Contact(Now.AddMinutes(-5), intervalSeconds: 10);
        fixture.Heartbeat.RecordLiveSession(new AFK4.Shared.Contracts.Devices.DeviceLiveSessionDto(
            SessionId, Now.AddMinutes(-9), Now.AddHours(1), AFK4.Shared.Contracts.Devices.DeviceLiveSessionHoldNames.Paused));

        var state = fixture.Build();

        Assert.Equal(PlayerShellStateNames.Offline, state.State);
        Assert.Null(state.HoldKind);
    }

    [Fact]
    public void Maintenance_StaysMaintenanceWithoutConnection_AndShowsNoSeatingCode()
    {
        // «Нет связи» позвало бы разбираться с сетью; клуб закрыл машину сам, и код к ней звать не должен.
        var fixture = new Fixture();
        fixture.Heartbeat.Record("418207", Now.AddMinutes(1), branding: null, intervalSeconds: 10);
        fixture.RuntimeState.Save(AgentRuntimeState.Maintenance(Now));

        var state = fixture.Build();

        Assert.Equal(PlayerShellStateNames.Maintenance, state.State);
        Assert.Null(state.SeatingCode);
    }

    /// <summary>Полоса обслуживания пишет, кто и когда: оболочка берёт это из состояния.</summary>
    [Fact]
    public void Maintenance_CarriesWhoTurnedItOnAndSince_AndOnlyThere()
    {
        var fixture = new Fixture();
        fixture.Heartbeat.RecordMaintenance(Now.AddMinutes(-30), "Шерзод");
        fixture.RuntimeState.Save(AgentRuntimeState.Maintenance(Now));

        var maintenance = fixture.Build();

        Assert.Equal(Now.AddMinutes(-30), maintenance.MaintenanceSinceUtc);
        Assert.Equal("Шерзод", maintenance.MaintenanceByName);

        fixture.RuntimeState.Save(AgentRuntimeState.Locked(Now));
        var locked = fixture.Build();

        Assert.Null(locked.MaintenanceSinceUtc);
        Assert.Null(locked.MaintenanceByName);
    }

    /// <summary>Правила закрытия окон едут хосту; в обслуживании технику нужны и командная строка, и реестр.</summary>
    [Fact]
    public void BlockedWindows_TravelToTheHost_ExceptUnderMaintenance()
    {
        var rules = new List<AFK4.Shared.Contracts.Devices.BlockedWindowRuleDto> { new("Командная строка", null) };
        var fixture = new Fixture(protection: new StubProtection(rules));

        Assert.Equal(rules, fixture.Build().BlockedWindows);

        fixture.RuntimeState.Save(AgentRuntimeState.Maintenance(Now));
        Assert.Empty(fixture.Build().BlockedWindows!);
    }

    private sealed class StubProtection(IReadOnlyList<AFK4.Shared.Contracts.Devices.BlockedWindowRuleDto> rules)
        : AFK4.Agent.Service.Protection.IProtectionEnforcer
    {
        public IReadOnlyList<AFK4.Shared.Contracts.Devices.BlockedWindowRuleDto> BlockedWindows => rules;

        public IReadOnlyList<string> ClearAfterSession => [];

        public AFK4.Shared.Contracts.Devices.ProtectionProfileDto Profile => new(0, false, false, false, false, [], [], [], ClearAfterSession);

        public Task ApplyAsync(CancellationToken cancellationToken) => Task.CompletedTask;

        public Task ReleaseAsync(CancellationToken cancellationToken) => Task.CompletedTask;

        public Task SyncAsync(int serverVersion, CancellationToken cancellationToken) => Task.CompletedTask;

        public Task<SessionEnforcementResult> RefreshAsync(CancellationToken cancellationToken) =>
            Task.FromResult(SessionEnforcementResult.Accepted("ok", "protection-applied"));
    }

    private sealed class Fixture(
        string? clubName = null,
        AFK4.Agent.Service.Protection.IProtectionEnforcer? protection = null,
        AFK4.Agent.Service.Games.ILauncherCatalog? catalog = null,
        AFK4.Agent.Service.Showcase.IShowcaseSource? showcase = null,
        AFK4.Agent.Service.Games.LaunchedApps? launchedApps = null)
    {
        public AgentOptions Options { get; } = new()
        {
            OrganizationId = Guid.Parse("0c04d6c0-bfa8-4e26-9263-fc0d307d0f08"),
            BranchId = Guid.Parse("acfc0212-967f-4d84-94be-9003387b09c2"),
            DeviceId = Guid.Parse("d76eff15-9cf9-4c30-a6d4-c05fd215793f"),
            PlatformBaseUrl = new Uri("https://api.example.test/"),
            ShellWarningThresholdSeconds = 300,
            ClubName = clubName
        };

        public InMemorySessionLeaseStore Leases { get; } = new();

        public MemoryRuntimeStateStore RuntimeState { get; } = new(AgentRuntimeState.Locked(Now));

        public OfflineGraceState Grace { get; } = new();

        public ShellHeartbeatSnapshot Heartbeat { get; } = new();

        public ShellWarningStore Warnings { get; } = new();

        public void Contact(DateTimeOffset at, int intervalSeconds)
        {
            Grace.RecordSuccessfulContact(at, effectiveGraceMinutes: 15);
            Heartbeat.Record(Heartbeat.SeatingCode, Heartbeat.SeatingCodeExpiresAtUtc, branding: null, intervalSeconds);
        }

        public void StartSession(DateTimeOffset expiresAt)
        {
            var lease = new SessionLeaseDto(
                SessionId,
                OrganizationId: Guid.NewGuid(),
                BranchId: Guid.NewGuid(),
                SeatId: Guid.NewGuid(),
                DeviceId: Guid.NewGuid(),
                State: "active",
                Sequence: 1,
                IssuedAtUtc: Now.AddHours(-1),
                ExpiresAtUtc: expiresAt,
                SignatureAlgorithm: "none",
                Signature: "test");
            Leases.Save(lease);
            RuntimeState.MarkActive(lease, Now);
        }

        public PlayerShellStateDto Build() => new PlayerShellStateBuilder(
            Microsoft.Extensions.Options.Options.Create(Options),
            Leases,
            RuntimeState,
            Grace,
            Heartbeat,
            Warnings,
            new FixedTimeProvider(Now),
            protection,
            catalog,
            showcase: showcase,
            launchedApps: launchedApps).Build();
    }

    // Библиотека клуба: обложка из кэша ПК и возраст — на плитке; лаунчера на ПК нет — плитка видна
    // недоступной, а не пропадает.
    [Fact]
    public void TheClubLibrary_ReachesTheShell_WithCoversAges_AndHonestAvailability()
    {
        var present = typeof(PlayerShellStateBuilderTests).Assembly.Location;
        var catalog = new FixedCatalog(
        [
            new AFK4.Agent.Service.Games.LauncherEntry("g1", "Dota 2", "MOBA", present, "-applaunch 570", false, "https://showcase.afk4.local/covers/g1.a.webp", 12),
            new AFK4.Agent.Service.Games.LauncherEntry("g2", "Valorant", "Шутер", null, "", false, null, 16)
        ]);

        var apps = new Fixture(catalog: catalog).Build().LauncherApps;

        Assert.Equal(2, apps.Count);
        Assert.Equal("https://showcase.afk4.local/covers/g1.a.webp", apps[0].IconUri);
        Assert.Equal(12, apps[0].MinAge);
        Assert.True(apps[0].IsAvailable);
        Assert.False(apps[1].IsAvailable);
    }

    // «Мои приложения»: в состоянии — только запущенное игроком из библиотеки и только в сессии.
    [Fact]
    public void LaunchedApps_ReachTheShell_OnlyDuringASession()
    {
        var host = new Games.FakePlayerSessionHost();
        var launched = new AFK4.Agent.Service.Games.LaunchedApps(host);
        launched.Register("cs2", "Counter-Strike 2", rootProcessId: 100);
        host.Running.Add(new AFK4.Agent.Service.Cleanup.SessionProcess(
            100, "cs2.exe", @"C:\Games\cs2.exe", DateTimeOffset.UtcNow, null));
        host.Running.Add(new AFK4.Agent.Service.Cleanup.SessionProcess(
            7, "lghub.exe", @"C:\Games\lghub.exe", DateTimeOffset.UtcNow.AddHours(-3), null));
        var fixture = new Fixture(launchedApps: launched);
        fixture.Contact(Now, intervalSeconds: 10);

        Assert.Empty(fixture.Build().LaunchedApps!);

        fixture.StartSession(Now.AddHours(1));
        var app = Assert.Single(fixture.Build().LaunchedApps!);
        Assert.Equal("Counter-Strike 2", app.DisplayName);
        Assert.Equal([100], app.ProcessIds);
    }

    // Пустой жанр в русском интерфейсе не должен превращаться в английское «Games»: плитка без
    // жанра просто не пишет его.
    [Fact]
    public void AGameWithoutAGenre_CarriesNoEnglishFallback()
    {
        var present = typeof(PlayerShellStateBuilderTests).Assembly.Location;
        var catalog = new FixedCatalog(
            [new AFK4.Agent.Service.Games.LauncherEntry("g1", "Dota 2", "", present, "", false, null, null)]);

        Assert.Equal("", Assert.Single(new Fixture(catalog: catalog).Build().LauncherApps).Category);
    }

    // Витрина едет экрану тем же состоянием: без сети он крутит то, что агент уже положил на диск.
    [Fact]
    public void TheShowcase_ReachesTheScreen_WithCachedImages()
    {
        var card = new AFK4.Shared.Contracts.Showcase.ShowcaseCardDto(
            "news:1", AFK4.Shared.Contracts.Showcase.ShowcaseCardKindNames.News, "Ночь CS2",
            ImageUrl: "https://showcase.afk4.local/cards/a.webp");

        var state = new Fixture(showcase: new FixedShowcase([card])).Build();

        Assert.Equal("https://showcase.afk4.local/cards/a.webp", Assert.Single(state.Showcase!).ImageUrl);
    }

    // Реклама платформы — только на свободном ПК: в сессии её в состоянии нет, карточки клуба остаются.
    [Fact]
    public void DuringASession_TheShowcaseCarriesNoAds()
    {
        var news = new AFK4.Shared.Contracts.Showcase.ShowcaseCardDto("news:1", AFK4.Shared.Contracts.Showcase.ShowcaseCardKindNames.News, "Ночь CS2");
        var ad = new AFK4.Shared.Contracts.Showcase.ShowcaseCardDto("ad:1", AFK4.Shared.Contracts.Showcase.ShowcaseCardKindNames.Ad, "Безлимит", Advertiser: "Сомон");
        var fixture = new Fixture(showcase: new FixedShowcase([news, ad]));
        fixture.Contact(Now, intervalSeconds: 10);

        Assert.Equal(2, fixture.Build().Showcase!.Count);

        fixture.StartSession(Now.AddHours(1));
        Assert.Equal(["news:1"], fixture.Build().Showcase!.Select(card => card.CardId));
    }

    // Плитка знает, как вернуться к клубу из игры, и «Избранное» узнаёт игру каталога в любом клубе;
    // запущенная игра несёт режим хосту — по нему он не рисует окно поверх игры с античитом.
    [Fact]
    public void TheGameMode_ReachesTheTile_AndTheLaunchedApp()
    {
        var present = typeof(PlayerShellStateBuilderTests).Assembly.Location;
        var catalog = new FixedCatalog(
        [
            new AFK4.Agent.Service.Games.LauncherEntry("valorant", "Valorant", "Шутер", present, "", false, null, 16,
                GameKey: "7f1c0d6e2b8a4f0e9c3d5a1b2c3d4e5f",
                LaunchKind: AFK4.Shared.Contracts.Games.GameLaunchKindNames.Riot,
                HasAntiCheat: true,
                InGameAccess: AFK4.Shared.Contracts.Games.InGameAccessNames.SwitchScreen)
        ]);
        var host = new Games.FakePlayerSessionHost();
        var launched = new AFK4.Agent.Service.Games.LaunchedApps(host);
        launched.Register("valorant", "Valorant", rootProcessId: 100);
        host.Running.Add(new AFK4.Agent.Service.Cleanup.SessionProcess(100, "VALORANT.exe", @"C:\Games\VALORANT.exe", DateTimeOffset.UtcNow, null));
        var fixture = new Fixture(catalog: catalog, launchedApps: launched);
        fixture.Contact(Now, intervalSeconds: 10);
        fixture.StartSession(Now.AddHours(1));

        var state = fixture.Build();

        var tile = Assert.Single(state.LauncherApps);
        Assert.Equal("7f1c0d6e2b8a4f0e9c3d5a1b2c3d4e5f", tile.GameKey);
        Assert.Equal(AFK4.Shared.Contracts.Games.GameLaunchKindNames.Riot, tile.LaunchKind);
        Assert.True(tile.HasAntiCheat);
        Assert.Equal(AFK4.Shared.Contracts.Games.InGameAccessNames.SwitchScreen, tile.InGameAccess);
        var app = Assert.Single(state.LaunchedApps!);
        Assert.True(app.HasAntiCheat);
        Assert.Equal(AFK4.Shared.Contracts.Games.InGameAccessNames.SwitchScreen, app.InGameAccess);
    }

    // Своя игра клуба без каталога: ключ «Избранного» — её AppId.
    [Fact]
    public void AClubOwnGame_IsKeyedByItsAppId()
    {
        var catalog = new FixedCatalog([new AFK4.Agent.Service.Games.LauncherEntry("generals", "Generals", "", null, "", false, null, null)]);

        Assert.Equal("generals", Assert.Single(new Fixture(catalog: catalog).Build().LauncherApps).GameKey);
    }

    // Что клуб разрешил в «Когда игрок уходит»: какие «Мои настройки» применять и чьи входы помнить.
    [Fact]
    public void TheClubsChoices_ForPlayerSettingsAndLauncherSignIns_ReachTheShell()
    {
        var profile = new AFK4.Shared.Contracts.Devices.ProtectionProfileDto(0, false, false, false, false, [], [], [], [],
            KeepLauncherSignIns: [AFK4.Shared.Contracts.Devices.LauncherSignInNames.Steam],
            PlayerSettings: [AFK4.Shared.Contracts.Devices.PlayerSettingNames.Mouse]);

        var state = new Fixture(protection: new ProfileProtection(profile)).Build();

        Assert.Equal([AFK4.Shared.Contracts.Devices.PlayerSettingNames.Mouse], state.PlayerSettings!);
        Assert.Equal([AFK4.Shared.Contracts.Devices.LauncherSignInNames.Steam], state.KeepLauncherSignIns!);
    }

    // Профиль старого сервера без поля: клуб не помнит ничего, переключателя у игрока нет.
    [Fact]
    public void AProfileWithoutLauncherSignIns_KeepsNone()
    {
        var profile = new AFK4.Shared.Contracts.Devices.ProtectionProfileDto(0, false, false, false, false, [], [], [], []);

        Assert.Empty(new Fixture(protection: new ProfileProtection(profile)).Build().KeepLauncherSignIns!);
    }

    private sealed class ProfileProtection(AFK4.Shared.Contracts.Devices.ProtectionProfileDto profile)
        : AFK4.Agent.Service.Protection.IProtectionEnforcer
    {
        public IReadOnlyList<AFK4.Shared.Contracts.Devices.BlockedWindowRuleDto> BlockedWindows => [];

        public IReadOnlyList<string> ClearAfterSession => profile.ClearAfterSession;

        public AFK4.Shared.Contracts.Devices.ProtectionProfileDto Profile => profile;

        public Task ApplyAsync(CancellationToken cancellationToken) => Task.CompletedTask;

        public Task ReleaseAsync(CancellationToken cancellationToken) => Task.CompletedTask;

        public Task SyncAsync(int serverVersion, CancellationToken cancellationToken) => Task.CompletedTask;

        public Task<SessionEnforcementResult> RefreshAsync(CancellationToken cancellationToken) =>
            Task.FromResult(SessionEnforcementResult.Accepted("ok", "protection-applied"));
    }

    private sealed class FixedShowcase(IReadOnlyList<AFK4.Shared.Contracts.Showcase.ShowcaseCardDto> cards) : AFK4.Agent.Service.Showcase.IShowcaseSource
    {
        public IReadOnlyList<AFK4.Shared.Contracts.Showcase.ShowcaseCardDto> Cards() => cards;
    }

    private sealed class FixedCatalog(IReadOnlyList<AFK4.Agent.Service.Games.LauncherEntry> entries) : AFK4.Agent.Service.Games.ILauncherCatalog
    {
        public IReadOnlyList<AFK4.Agent.Service.Games.LauncherEntry> Entries() => entries;

        public AFK4.Agent.Service.Games.LauncherEntry? Find(string appId) => entries.FirstOrDefault(entry => entry.AppId == appId);
    }

    internal sealed class MemoryRuntimeStateStore(AgentRuntimeState initial) : IAgentRuntimeStateStore
    {
        public AgentRuntimeState Current { get; private set; } = initial;

        public void Save(AgentRuntimeState state) => Current = state;

        public void MarkLocked(DateTimeOffset observedAtUtc) => Current = AgentRuntimeState.Locked(observedAtUtc);

        public void MarkActive(SessionLeaseDto lease, DateTimeOffset observedAtUtc) =>
            Current = AgentRuntimeState.Active(lease, observedAtUtc);
    }

    private sealed class FixedTimeProvider(DateTimeOffset now) : TimeProvider
    {
        public override DateTimeOffset GetUtcNow() => now;
    }
}
