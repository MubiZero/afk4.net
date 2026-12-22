using System.Text;
using System.Text.Json;
using AFK4.Agent.Service.Cleanup;
using AFK4.Agent.Service.Enforcement;
using AFK4.Agent.Service.LauncherSignIns;
using AFK4.Agent.Service.Protection;
using AFK4.Agent.Service.Shell;
using AFK4.Shared.Contracts.Devices;
using AFK4.Shared.Contracts.Players;
using Microsoft.Extensions.Logging.Abstractions;

namespace AFK4.Agent.Service.Tests.LauncherSignIns;

/// <summary>
/// Вход игрока в Steam за аккаунтом (docs/design/2026-12-20-player-shell-journey.md, §3): снят на
/// одном ПК, вернулся на другом; гостю не возвращается; чужие пути не пишутся никогда.
/// </summary>
public sealed class LauncherSignInTests : IDisposable
{
    private const string Config = "\"InstallConfigStore\"\n{\n\t\"Software\"\n\t{\n\t\t\"Valve\"\n\t\t{\n\t\t\t\"Steam\"\n\t\t\t{\n"
        + "\t\t\t\t\"CellID\"\t\t\"52\"\n\t\t\t\t\"ConnectCache\"\n\t\t\t\t{\n\t\t\t\t\t\"a1b2c3\"\t\t\"0200000062616e61\"\n\t\t\t\t}\n"
        + "\t\t\t}\n\t\t}\n\t}\n}\n";

    private const string OtherClubConfig = "\"InstallConfigStore\"\n{\n\t\"Software\"\n\t{\n\t\t\"Valve\"\n\t\t{\n\t\t\t\"Steam\"\n\t\t\t{\n"
        + "\t\t\t\t\"CellID\"\t\t\"7\"\n\t\t\t}\n\t\t}\n\t}\n}\n";

    private static readonly DateTimeOffset SessionStart = DateTimeOffset.Parse("2026-12-20T18:00:00Z");
    private static readonly Guid SessionId = Guid.Parse("5b0f3a64-2c0e-4f5d-9a51-0c6d1b2e3f40");

    private readonly TemporaryDirectory machines = TemporaryDirectory.Create();

    public void Dispose() => machines.Dispose();

    [Fact]
    public void TheSteamSignIn_IsCapturedOnOnePc_AndRestoredOnAnother()
    {
        var first = Machine("pc-01");
        WriteSignIn(first);
        var second = Machine("pc-02");
        Write(Path.Combine(second.Steam, "config", "config.vdf"), OtherClubConfig);

        var payload = SteamSignInFiles.Capture(first, first.User, first.Steam);
        var written = SteamSignInFiles.Restore(second, second.User, second.Steam, payload!, NullLogger.Instance);

        Assert.Equal(5, written);
        Assert.Equal("\"users\" { \"7656\" {} }", File.ReadAllText(Path.Combine(second.Steam, "config", "loginusers.vdf")));
        Assert.Equal("local", File.ReadAllText(Path.Combine(second.Profile, "AppData", "Local", "Steam", "local.vdf")));
        var config = File.ReadAllText(Path.Combine(second.Steam, "config", "config.vdf"));
        // Ключи входа — игрока, настройки клиента — этого клуба.
        Assert.Contains("a1b2c3", config, StringComparison.Ordinal);
        Assert.Contains("\"CellID\"\t\t\"7\"", config, StringComparison.Ordinal);
        Assert.DoesNotContain("\"52\"", config, StringComparison.Ordinal);
        Assert.Equal("player_one", (string)second.Registry["AutoLoginUser"]);
        Assert.Equal(1, (int)second.Registry["RememberPassword"]);
    }

    [Fact]
    public void NoSignInFiles_NothingToKeep()
    {
        var pc = Machine("pc-01");
        Directory.CreateDirectory(pc.Steam);
        pc.Registry["AutoLoginUser"] = "player_one";

        Assert.Null(SteamSignInFiles.Capture(pc, pc.User, pc.Steam));
    }

    // Тело приходит с сервера: даже подменённое, оно не запишет ничего вне закрытого списка.
    [Fact]
    public void ARestoredPayload_CannotWriteOutsideTheKnownFiles()
    {
        var pc = Machine("pc-01");
        Directory.CreateDirectory(pc.Steam);
        var evil = Convert.ToBase64String(Encoding.UTF8.GetBytes("MZ"));
        var payload = new LauncherSignInPayload(
            LauncherSignInPayload.CurrentFormat,
            [
                new LauncherSignInFile(LauncherSignInRoots.Steam, "steam.exe", evil),
                new LauncherSignInFile(LauncherSignInRoots.Steam, "../evil.dll", evil),
                new LauncherSignInFile("windows", "config/loginusers.vdf", evil)
            ],
            [new LauncherSignInVdfBlock(LauncherSignInRoots.Steam, "config/config.vdf", "ConnectCache", "\"Other\"\n{\n}")],
            [new LauncherSignInRegistryValue(@"Software\Microsoft\Windows\CurrentVersion\Run", "x", "string", "evil.exe")]);

        Assert.Equal(0, SteamSignInFiles.Restore(pc, pc.User, pc.Steam, payload, NullLogger.Instance));
        Assert.False(File.Exists(Path.Combine(pc.Steam, "steam.exe")));
        Assert.False(File.Exists(Path.Combine(machines.Path, "pc-01", "evil.dll")));
        Assert.Empty(pc.Registry);
    }

    [Fact]
    public void Resolve_KeepsEveryPathInsideItsRoot()
    {
        var pc = Machine("pc-01");

        Assert.Equal(Path.Combine(pc.Steam, "config", "loginusers.vdf"), SteamSignInFiles.Resolve(LauncherSignInRoots.Steam, "config/loginusers.vdf", pc.User, pc.Steam));
        Assert.Null(SteamSignInFiles.Resolve(LauncherSignInRoots.Steam, "../escape.vdf", pc.User, pc.Steam));
        Assert.Null(SteamSignInFiles.Resolve(LauncherSignInRoots.LocalAppData, "../../../Admin/x", pc.User, pc.Steam));
        Assert.Null(SteamSignInFiles.Resolve(LauncherSignInRoots.Steam, Path.Combine(machines.Path, "x"), pc.User, pc.Steam));
        Assert.Null(SteamSignInFiles.Resolve("system32", "x", pc.User, pc.Steam));
    }

    // После сессии игрока вход уходит на сервер телом в base64 — формат агента, сервер его не разбирает.
    [Fact]
    public async Task AfterAPlayersSession_TheSignInGoesToTheServer()
    {
        var pc = Machine("pc-01");
        WriteSignIn(pc);
        var client = new RecordingClient();
        var service = Service(pc, client, Owner(DeviceSessionOwnerKindNames.Player));

        await service.CaptureAsync(SessionId, pc.User, pc.Steam, CancellationToken.None);

        var upload = Assert.Single(client.Uploads);
        Assert.Equal(SessionId, upload.SessionId);
        var item = Assert.Single(upload.Items);
        Assert.Equal(LauncherSignInNames.Steam, item.Launcher);
        using var body = JsonDocument.Parse(Convert.FromBase64String(item.PayloadBase64!));
        Assert.Equal(1, body.RootElement.GetProperty("format").GetInt32());
        Assert.Equal("config/loginusers.vdf", body.RootElement.GetProperty("files")[0].GetProperty("path").GetString());
        Assert.Equal("ConnectCache", body.RootElement.GetProperty("vdfBlocks")[0].GetProperty("block").GetString());
        Assert.Equal("AutoLoginUser", body.RootElement.GetProperty("registry")[0].GetProperty("name").GetString());
    }

    [Theory]
    [InlineData(DeviceSessionOwnerKindNames.Guest)]
    [InlineData(null)]
    public async Task AGuestsSession_OrOneWithoutAKnownOwner_KeepsNothing(string? ownerKind)
    {
        var pc = Machine("pc-01");
        WriteSignIn(pc);
        var client = new RecordingClient();

        await Service(pc, client, ownerKind is null ? new ShellHeartbeatSnapshot() : Owner(ownerKind)).CaptureAsync(SessionId, pc.User, pc.Steam, CancellationToken.None);

        Assert.Empty(client.Uploads);
    }

    [Fact]
    public async Task WithoutTheClubsPermission_NothingIsCapturedOrRestored()
    {
        var pc = Machine("pc-01");
        WriteSignIn(pc);
        var client = new RecordingClient();
        var service = Service(pc, client, Owner(DeviceSessionOwnerKindNames.Player), keep: []);

        await service.CaptureAsync(SessionId, pc.User, pc.Steam, CancellationToken.None);
        await service.RestoreAsync(Guid.NewGuid(), offlineLease: false, SessionStart, CancellationToken.None);

        Assert.Empty(client.Uploads);
        Assert.Equal(0, client.Gets);
    }

    // Сервер отказал или не ответил: тело выброшено, на диске его нет, уборка идёт дальше.
    [Fact]
    public async Task ARefusedUpload_IsDropped_WithoutThrowing()
    {
        var pc = Machine("pc-01");
        WriteSignIn(pc);
        var client = new RecordingClient { RefuseUpload = true };

        await Service(pc, client, Owner(DeviceSessionOwnerKindNames.Player)).CaptureAsync(SessionId, pc.User, pc.Steam, CancellationToken.None);

        Assert.Single(client.Uploads);
    }

    [Fact]
    public async Task AtTheStartOfTheNextSession_TheSignInIsRestored_Once()
    {
        var first = Machine("pc-01");
        WriteSignIn(first);
        var client = new RecordingClient();
        await Service(first, client, Owner(DeviceSessionOwnerKindNames.Player)).CaptureAsync(SessionId, first.User, first.Steam, CancellationToken.None);
        var next = Guid.NewGuid();
        client.Answer = new DeviceLauncherSignInsDto(next, [new DeviceLauncherSignInDto(LauncherSignInNames.Steam, client.Uploads[0].Items[0].PayloadBase64!, SessionStart)]);
        var second = Machine("pc-02");
        Write(Path.Combine(second.Steam, "config", "config.vdf"), OtherClubConfig);
        var service = Service(second, client, new ShellHeartbeatSnapshot());

        await service.RestoreAsync(next, offlineLease: false, SessionStart, CancellationToken.None);
        await service.RestoreAsync(next, offlineLease: false, SessionStart, CancellationToken.None);

        Assert.Equal(1, client.Gets);
        Assert.True(File.Exists(Path.Combine(second.Steam, "config", "loginusers.vdf")));
        Assert.Equal([LauncherSignInNames.Steam], service.RestoredFor(next));
        Assert.Empty(service.RestoredFor(Guid.NewGuid()));

        // Сессия кончилась: «Steam уже вошёл» следующему игроку не принадлежит.
        await service.CaptureAsync(next, second.User, second.Steam, CancellationToken.None);
        Assert.Empty(service.RestoredFor(next));
    }

    [Fact]
    public async Task AGuestsSession_IsNotEvenAskedAbout()
    {
        var pc = Machine("pc-01");
        Directory.CreateDirectory(pc.Steam);
        var client = new RecordingClient();
        var heartbeat = new ShellHeartbeatSnapshot();
        heartbeat.RecordPlace(null, new DeviceSessionOwnerDto(DeviceSessionOwnerKindNames.Guest), null);
        heartbeat.RecordLiveSession(new DeviceLiveSessionDto(SessionId, SessionStart, SessionStart.AddHours(1)));

        await Service(pc, client, heartbeat).RestoreAsync(SessionId, offlineLease: false, SessionStart, CancellationToken.None);
        await Service(pc, client, new ShellHeartbeatSnapshot()).RestoreAsync(SessionId, offlineLease: true, SessionStart, CancellationToken.None);

        Assert.Equal(0, client.Gets);
    }

    // Steam, запущенный с утра, закрывается и получает вход; запущенный уже в сессии — игрок в нём, его не трогают.
    [Theory]
    [InlineData(-120, true)]
    [InlineData(1, false)]
    public async Task ARunningSteam_IsClosedOnlyIfItStartedBeforeTheSession(int startedMinutes, bool restored)
    {
        var pc = Machine("pc-01");
        Write(Path.Combine(pc.Steam, "config", "config.vdf"), OtherClubConfig);
        pc.Running.Add(new SessionProcess(10, "steam.exe", Path.Combine(pc.Steam, "steam.exe"), SessionStart.AddMinutes(startedMinutes)));
        var payload = JsonSerializer.Serialize(new
        {
            format = 1,
            files = new[] { new { root = "steam", path = "config/loginusers.vdf", base64 = Convert.ToBase64String(Encoding.UTF8.GetBytes("users")) } },
            vdfBlocks = Array.Empty<object>(),
            registry = Array.Empty<object>()
        });
        var client = new RecordingClient
        {
            Answer = new DeviceLauncherSignInsDto(SessionId, [new DeviceLauncherSignInDto(LauncherSignInNames.Steam, Convert.ToBase64String(Encoding.UTF8.GetBytes(payload)), SessionStart)])
        };

        await Service(pc, client, new ShellHeartbeatSnapshot()).RestoreAsync(SessionId, offlineLease: false, SessionStart, CancellationToken.None);

        Assert.Equal(restored, File.Exists(Path.Combine(pc.Steam, "config", "loginusers.vdf")));
        if (restored)
        {
            Assert.Equal([10], pc.Terminated);
        }
        else
        {
            Assert.Empty(pc.Terminated);
        }
    }

    private LauncherSignInService Service(FakeMachine pc, RecordingClient client, ShellHeartbeatSnapshot heartbeat, IReadOnlyList<string>? keep = null) =>
        new(
            pc,
            new KeepingProtection(keep ?? [LauncherSignInNames.Steam]),
            client,
            Microsoft.Extensions.Options.Options.Create(new AgentOptions
            {
                OrganizationId = Guid.Parse("0c04d6c0-bfa8-4e26-9263-fc0d307d0f08"),
                BranchId = Guid.Parse("acfc0212-967f-4d84-94be-9003387b09c2"),
                DeviceId = Guid.Parse("d76eff15-9cf9-4c30-a6d4-c05fd215793f")
            }),
            NullLogger<LauncherSignInService>.Instance,
            heartbeat,
            delay: (_, _) => Task.CompletedTask);

    private static ShellHeartbeatSnapshot Owner(string kind)
    {
        var heartbeat = new ShellHeartbeatSnapshot();
        heartbeat.RecordPlace(null, new DeviceSessionOwnerDto(kind, kind == DeviceSessionOwnerKindNames.Player ? Guid.NewGuid() : null), null);
        heartbeat.RecordLiveSession(new DeviceLiveSessionDto(SessionId, SessionStart, SessionStart.AddHours(1)));
        // Сессия кончилась: сервер уже говорит «на ПК никого», а владелец кончившейся сессии помнится.
        heartbeat.RecordPlace(null, new DeviceSessionOwnerDto(DeviceSessionOwnerKindNames.None), null);
        heartbeat.RecordLiveSession(null);
        return heartbeat;
    }

    private FakeMachine Machine(string name) => new(Path.Combine(machines.Path, name));

    private static void WriteSignIn(FakeMachine pc)
    {
        Write(Path.Combine(pc.Steam, "config", "loginusers.vdf"), "\"users\" { \"7656\" {} }");
        Write(Path.Combine(pc.Steam, "config", "config.vdf"), Config);
        Write(Path.Combine(pc.Profile, "AppData", "Local", "Steam", "local.vdf"), "local");
        pc.Registry["AutoLoginUser"] = "player_one";
        pc.Registry["RememberPassword"] = 1;
    }

    private static void Write(string path, string content)
    {
        Directory.CreateDirectory(Path.GetDirectoryName(path)!);
        File.WriteAllText(path, content);
    }

    /// <summary>ПК с профилем игрока, папкой Steam и кустом реестра в памяти.</summary>
    internal sealed class FakeMachine(string root) : IPlayerSessionHost
    {
        public string Profile => Path.Combine(root, "Users", "AFK4 Player");

        public string Steam => Path.Combine(root, "Steam");

        public PlayerSessionUser User => new(1, "S-1-5-21-1", Profile);

        public Dictionary<string, object> Registry { get; } = [];

        public List<SessionProcess> Running { get; } = [];

        public List<int> Terminated { get; } = [];

        public bool IsSupported => true;

        public IReadOnlyList<string> ProtectedRoots => [];

        public PlayerSessionUser? ConsoleUser() => User;

        public IReadOnlyList<SessionProcess> Processes(PlayerSessionUser user) => Running.ToList();

        public bool TryTerminate(int processId)
        {
            Terminated.Add(processId);
            Running.RemoveAll(process => process.ProcessId == processId);
            return true;
        }

        public bool IsRunning(int processId) => Running.Any(process => process.ProcessId == processId);

        public string? SteamDirectory(PlayerSessionUser user) => Directory.Exists(Steam) ? Steam : null;

        public bool DeleteUserValue(PlayerSessionUser user, string subKey, string valueName) => Registry.Remove(valueName);

        public bool SetUserDword(PlayerSessionUser user, string subKey, string valueName, int value)
        {
            Registry[valueName] = value;
            return true;
        }

        public string? ReadUserString(PlayerSessionUser user, string subKey, string valueName) =>
            Registry.GetValueOrDefault(valueName) as string;

        public int? ReadUserDword(PlayerSessionUser user, string subKey, string valueName) =>
            Registry.GetValueOrDefault(valueName) is int value ? value : null;

        public bool WriteUserString(PlayerSessionUser user, string subKey, string valueName, string value)
        {
            Registry[valueName] = value;
            return true;
        }

        public bool WriteUserDword(PlayerSessionUser user, string subKey, string valueName, int value)
        {
            Registry[valueName] = value;
            return true;
        }
    }

    internal sealed class RecordingClient : ILauncherSignInClient
    {
        public DeviceLauncherSignInsDto? Answer { get; set; }

        public bool RefuseUpload { get; init; }

        public int Gets { get; private set; }

        public List<CaptureDeviceLauncherSignInsRequest> Uploads { get; } = [];

        public Task<DeviceLauncherSignInsDto> GetAsync(Guid sessionId, CancellationToken cancellationToken)
        {
            Gets++;
            return Task.FromResult(Answer ?? new DeviceLauncherSignInsDto(sessionId, []));
        }

        public Task UploadAsync(CaptureDeviceLauncherSignInsRequest request, CancellationToken cancellationToken)
        {
            Uploads.Add(request);
            return RefuseUpload
                ? Task.FromException(new HttpRequestException("forbidden", null, System.Net.HttpStatusCode.Forbidden))
                : Task.CompletedTask;
        }
    }

    internal sealed class KeepingProtection(IReadOnlyList<string> keep, IReadOnlyList<string>? clear = null) : IProtectionEnforcer
    {
        public string AfterSession { get; set; } = AfterSessionActionNames.None;

        public IReadOnlyList<BlockedWindowRuleDto> BlockedWindows => [];

        public IReadOnlyList<string> ClearAfterSession => clear ?? SessionTraceNames.All;

        public ProtectionProfileDto Profile => new(0, false, false, false, false, [], [], [], ClearAfterSession,
            AfterSessionAction: AfterSession, KeepLauncherSignIns: keep);

        public Task ApplyAsync(CancellationToken cancellationToken) => Task.CompletedTask;

        public Task ReleaseAsync(CancellationToken cancellationToken) => Task.CompletedTask;

        public Task SyncAsync(int serverVersion, CancellationToken cancellationToken) => Task.CompletedTask;

        public Task<SessionEnforcementResult> RefreshAsync(CancellationToken cancellationToken) =>
            Task.FromResult(SessionEnforcementResult.Accepted("ok", "ok"));
    }
}
