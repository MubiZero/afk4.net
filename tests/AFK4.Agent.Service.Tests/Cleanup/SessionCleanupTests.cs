using AFK4.Agent.Service.Cleanup;
using AFK4.Agent.Service.Enforcement;
using AFK4.Agent.Service.LauncherSignIns;
using AFK4.Agent.Service.Power;
using AFK4.Agent.Service.Protection;
using AFK4.Shared.Contracts.Devices;
using Microsoft.Extensions.Logging.Abstractions;

namespace AFK4.Agent.Service.Tests.Cleanup;

public sealed class SessionCleanupTests : IDisposable
{
    private static readonly DateTimeOffset SessionStart = DateTimeOffset.Parse("2026-09-25T18:00:00Z");

    private readonly TemporaryDirectory machine = TemporaryDirectory.Create();

    private string Profile => Path.Combine(machine.Path, "Users", "AFK4 Player");

    private string Steam => Path.Combine(machine.Path, "Steam");

    private string Games => Path.Combine(machine.Path, "Games");

    public void Dispose() => machine.Dispose();

    [Fact]
    public async Task ClosesTheSessionsApps_ThenClearsTheTraces()
    {
        var host = new FakeHost(this) { HasSteamAutoLogin = true };
        host.Running.Add(new SessionProcess(1, "cs2.exe", Path.Combine(Games, "cs2.exe"), SessionStart.AddMinutes(3)));
        host.Running.Add(new SessionProcess(2, "steam.exe", Path.Combine(Steam, "steam.exe"), SessionStart.AddHours(-2)));
        host.Running.Add(new SessionProcess(3, "lghub.exe", Path.Combine(Games, "lghub.exe"), SessionStart.AddHours(-2)));
        var loginUsers = Write(Path.Combine(Steam, "config", "loginusers.vdf"), "\"users\" {}");
        Write(Path.Combine(Steam, "config", "config.vdf"), "\"Steam\"\n{\n\t\"ConnectCache\"\n\t{\n\t\t\"k\"\t\"v\"\n\t}\n\t\"CellID\"\t\"52\"\n}\n");
        var sentry = Write(Path.Combine(Steam, "ssfn123456"), "x");
        var chrome = Write(Path.Combine(Profile, "AppData", "Local", "Google", "Chrome", "User Data", "Default", "Cookies"), "x");
        var telegram = Write(Path.Combine(Profile, "AppData", "Roaming", "Telegram Desktop", "tdata", "key_datas"), "x");
        var save = Write(Path.Combine(Profile, "Documents", "My Games", "Skyrim", "save1.ess"), "x");
        var gameSave = Write(Path.Combine(Steam, "userdata", "1", "730", "local.cfg"), "x");

        var outcome = await Cleanup(host).RunAsync(SessionStart, CancellationToken.None);

        Assert.Equal([1, 2], host.Terminated.Order());
        Assert.Equal(2, outcome.ClosedApps);
        Assert.Equal([SessionTraceNames.Steam, SessionTraceNames.Browsers, SessionTraceNames.Messengers], outcome.Cleared);
        Assert.Empty(outcome.Failed);
        Assert.False(File.Exists(loginUsers));
        Assert.False(File.Exists(sentry));
        Assert.False(Directory.Exists(Path.GetDirectoryName(Path.GetDirectoryName(chrome))));
        Assert.False(File.Exists(telegram));
        Assert.Equal("\"Steam\"\n{\n\t\"CellID\"\t\"52\"\n}\n", File.ReadAllText(Path.Combine(Steam, "config", "config.vdf")));
        // Сохранения — ни в «Документах», ни в userdata Steam — не тронуты.
        Assert.True(File.Exists(save));
        Assert.True(File.Exists(gameSave));
        Assert.Contains((@"Software\Valve\Steam", "AutoLoginUser"), host.DeletedValues);
    }

    // «closed 0 app(s)»: игра из библиотеки оставалась следующему игроку. Время старта процесса
    // читается с часов ПК, начало сессии — с часов платформы, и при разнице часов правило по
    // времени не узнаёт ничью игру. Запуски из библиотеки агент помнит сам.
    [Fact]
    public async Task ClosesWhatThePlayerLaunchedFromTheLibrary_WhateverTheClocksSay()
    {
        var host = new FakeHost(this);
        var game = new SessionProcess(1, "cs2.exe", Path.Combine(Games, "cs2.exe"), SessionStart.AddHours(-3), null);
        var child = new SessionProcess(2, "cs2helper.exe", Path.Combine(Games, "cs2helper.exe"), SessionStart.AddHours(-3), 1);
        var bystander = new SessionProcess(3, "lghub.exe", Path.Combine(Games, "lghub.exe"), SessionStart.AddHours(-3), null);
        host.Running.AddRange([game, child, bystander]);
        var launched = new AFK4.Agent.Service.Games.LaunchedApps(host, () => SessionStart.AddHours(-3));
        launched.Register("cs2", "Counter-Strike 2", rootProcessId: 1);

        var outcome = await Cleanup(host, launched: launched).RunAsync(SessionStart, CancellationToken.None);

        Assert.Equal([1, 2], host.Terminated.Order());
        Assert.Equal(2, outcome.ClosedApps);
        Assert.Empty(launched.Running());
    }

    [Fact]
    public async Task TheNextPlayer_DoesNotInheritTheLaunchList_EvenIfNobodyWasSignedInToWindows()
    {
        var host = new FakeHost(this) { SignedIn = false };
        host.Running.Add(new SessionProcess(1, "cs2.exe", Path.Combine(Games, "cs2.exe"), SessionStart, null));
        var launched = new AFK4.Agent.Service.Games.LaunchedApps(host, () => SessionStart);
        launched.Register("cs2", "Counter-Strike 2", rootProcessId: 1);

        await Cleanup(host, launched: launched).RunAsync(SessionStart, CancellationToken.None);

        host.SignedIn = true;
        Assert.Empty(launched.Running());
    }

    [Fact]
    public async Task WaitsForTheClosedAppsToExit_BeforeClearing()
    {
        var host = new FakeHost(this) { ExitsAfterChecks = 3 };
        host.Running.Add(new SessionProcess(2, "steam.exe", Path.Combine(Steam, "steam.exe"), SessionStart.AddMinutes(1)));
        Write(Path.Combine(Steam, "config", "loginusers.vdf"), "x");
        var delays = new List<TimeSpan>();

        await Cleanup(host, delays).RunAsync(SessionStart, CancellationToken.None);

        Assert.Equal(3, delays.Count);
    }

    [Fact]
    public async Task ATurnedOffItem_IsNotCleared()
    {
        var host = new FakeHost(this);
        var chrome = Write(Path.Combine(Profile, "AppData", "Local", "Google", "Chrome", "User Data", "Default", "Cookies"), "x");

        var outcome = await Cleanup(host, clear: [SessionTraceNames.Steam]).RunAsync(SessionStart, CancellationToken.None);

        Assert.True(File.Exists(chrome));
        Assert.DoesNotContain(SessionTraceNames.Browsers, outcome.Cleared);
    }

    [Fact]
    public async Task NothingToClear_IsSaidSo()
    {
        var outcome = await Cleanup(new FakeHost(this)).RunAsync(SessionStart, CancellationToken.None);

        Assert.Equal("closed 0 app(s); nothing to clear", outcome.Describe());
    }

    [Fact]
    public async Task WithoutWindows_OrWithoutAnyoneSignedIn_ItSaysWhyItDidNothing()
    {
        Assert.Equal("cleanup skipped: needs Windows",
            (await Cleanup(new FakeHost(this) { Supported = false }).RunAsync(SessionStart, CancellationToken.None)).Describe());
        Assert.Equal("cleanup skipped: no one is signed in to Windows",
            (await Cleanup(new FakeHost(this) { SignedIn = false }).RunAsync(SessionStart, CancellationToken.None)).Describe());
    }

    // Вход игрока в Steam снимается, когда Steam уже закрыт, а его файлы ещё на месте.
    [Fact]
    public async Task LauncherSignIns_AreHandedOff_AfterTheAppsClose_AndBeforeTheTracesGo()
    {
        var host = new FakeHost(this);
        host.Running.Add(new SessionProcess(2, "steam.exe", Path.Combine(Steam, "steam.exe"), SessionStart.AddHours(-2)));
        var loginUsers = Write(Path.Combine(Steam, "config", "loginusers.vdf"), "\"users\" {}");
        var sessionId = Guid.NewGuid();
        var handoff = new RecordingHandoff(() => (host.Terminated.Contains(2), File.Exists(loginUsers)));

        var outcome = await Cleanup(host, signIns: handoff).RunAsync(sessionId, SessionStart, CancellationToken.None);

        var call = Assert.Single(handoff.Calls);
        Assert.Equal(sessionId, call.SessionId);
        Assert.Equal(Steam, call.SteamDirectory);
        Assert.True(call.SteamClosed);
        Assert.True(call.FilesStillThere);
        Assert.False(File.Exists(loginUsers));
        Assert.Contains(SessionTraceNames.Steam, outcome.Cleared);
    }

    // Сервер не ответил, тело не собралось — Steam всё равно стирается: гость не войдёт в чужой аккаунт.
    [Fact]
    public async Task AFailedHandoff_DoesNotStopTheCleanup()
    {
        var host = new FakeHost(this);
        var loginUsers = Write(Path.Combine(Steam, "config", "loginusers.vdf"), "x");

        var outcome = await Cleanup(host, signIns: new RecordingHandoff(() => throw new IOException("disk"))).RunAsync(Guid.NewGuid(), SessionStart, CancellationToken.None);

        Assert.False(File.Exists(loginUsers));
        Assert.Contains(SessionTraceNames.Steam, outcome.Cleared);
    }

    // Клуб помнит вход, но Steam не стирает: Steam всё равно закрывается — вход снимают с закрытого.
    [Fact]
    public async Task KeepingTheSteamSignIn_ClosesSteam_EvenIfSteamIsNotWiped()
    {
        var host = new FakeHost(this);
        host.Running.Add(new SessionProcess(2, "steam.exe", Path.Combine(Steam, "steam.exe"), SessionStart.AddHours(-2)));
        var protection = new AFK4.Agent.Service.Tests.LauncherSignIns.LauncherSignInTests.KeepingProtection([LauncherSignInNames.Steam], clear: [SessionTraceNames.Browsers]);

        await Cleanup(host, protection: protection).RunAsync(SessionStart, CancellationToken.None);

        Assert.Equal([2], host.Terminated);
    }

    [Fact]
    public async Task AfterTheCleanup_TheClubsAfterSessionAction_IsCalled()
    {
        var after = new RecordingAfterSession();
        var sessionId = Guid.NewGuid();

        await Cleanup(new FakeHost(this), afterSession: after).RunAsync(sessionId, SessionStart, CancellationToken.None);
        await Cleanup(new FakeHost(this) { SignedIn = false }, afterSession: after).RunAsync(sessionId, SessionStart, CancellationToken.None);

        Assert.Equal(new Guid?[] { sessionId, sessionId }, after.Calls);
    }

    private SessionCleanup Cleanup(
        FakeHost host,
        List<TimeSpan>? delays = null,
        IReadOnlyList<string>? clear = null,
        AFK4.Agent.Service.Games.LaunchedApps? launched = null,
        ILauncherSignInHandoff? signIns = null,
        IAfterSessionAction? afterSession = null,
        IProtectionEnforcer? protection = null) =>
        new(host, protection ?? new FixedProtection(clear ?? SessionTraceNames.All), NullLogger<SessionCleanup>.Instance, (delay, _) =>
        {
            delays?.Add(delay);
            return Task.CompletedTask;
        }, launched, signIns, afterSession);

    private sealed class RecordingHandoff(Func<(bool SteamClosed, bool FilesStillThere)> look) : ILauncherSignInHandoff
    {
        public List<(Guid? SessionId, string? SteamDirectory, bool SteamClosed, bool FilesStillThere)> Calls { get; } = [];

        public Task CaptureAsync(Guid? endedSessionId, PlayerSessionUser user, string? steamDirectory, CancellationToken cancellationToken)
        {
            var (closed, there) = look();
            Calls.Add((endedSessionId, steamDirectory, closed, there));
            return Task.CompletedTask;
        }
    }

    private sealed class RecordingAfterSession : IAfterSessionAction
    {
        public List<Guid?> Calls { get; } = [];

        public void SessionCleanedUp(Guid? endedSessionId) => Calls.Add(endedSessionId);
    }

    private static string Write(string path, string content)
    {
        Directory.CreateDirectory(Path.GetDirectoryName(path)!);
        File.WriteAllText(path, content);
        return path;
    }

    private sealed class FakeHost(SessionCleanupTests machine) : IPlayerSessionHost
    {
        private int checks;

        public bool Supported { get; init; } = true;

        public bool SignedIn { get; set; } = true;

        /// В кусте игрока записан автовход Steam.
        public bool HasSteamAutoLogin { get; init; }

        /// Сколько проверок «ещё работает?» закрытые программы переживают.
        public int ExitsAfterChecks { get; init; }

        public List<SessionProcess> Running { get; } = [];

        public List<int> Terminated { get; } = [];

        public List<(string SubKey, string Name)> DeletedValues { get; } = [];

        public bool IsSupported => Supported;

        public IReadOnlyList<string> ProtectedRoots => [Path.Combine(machine.machine.Path, "Windows")];

        public PlayerSessionUser? ConsoleUser() => SignedIn ? new PlayerSessionUser(1, "S-1-5-21-1", machine.Profile) : null;

        public IReadOnlyList<SessionProcess> Processes(PlayerSessionUser user) => Running;

        public bool TryTerminate(int processId)
        {
            Terminated.Add(processId);
            return true;
        }

        public bool IsRunning(int processId) => Terminated.Contains(processId) && checks++ < ExitsAfterChecks;

        public string? SteamDirectory(PlayerSessionUser user) => Directory.Exists(machine.Steam) ? machine.Steam : null;

        public bool DeleteUserValue(PlayerSessionUser user, string subKey, string valueName)
        {
            DeletedValues.Add((subKey, valueName));
            return HasSteamAutoLogin;
        }

        public bool SetUserDword(PlayerSessionUser user, string subKey, string valueName, int value) => true;

        public string? ReadUserString(PlayerSessionUser user, string subKey, string valueName) => null;

        public int? ReadUserDword(PlayerSessionUser user, string subKey, string valueName) => null;

        public bool WriteUserString(PlayerSessionUser user, string subKey, string valueName, string value) => true;

        public bool WriteUserDword(PlayerSessionUser user, string subKey, string valueName, int value) => true;
    }

    private sealed class FixedProtection(IReadOnlyList<string> clear) : IProtectionEnforcer
    {
        public IReadOnlyList<BlockedWindowRuleDto> BlockedWindows => [];

        public IReadOnlyList<string> ClearAfterSession => clear;

        public ProtectionProfileDto Profile => new(0, false, false, false, false, [], [], [], ClearAfterSession);

        public Task ApplyAsync(CancellationToken cancellationToken) => Task.CompletedTask;

        public Task ReleaseAsync(CancellationToken cancellationToken) => Task.CompletedTask;

        public Task SyncAsync(int serverVersion, CancellationToken cancellationToken) => Task.CompletedTask;

        public Task<SessionEnforcementResult> RefreshAsync(CancellationToken cancellationToken) =>
            Task.FromResult(SessionEnforcementResult.Accepted("ok", "ok"));
    }
}
