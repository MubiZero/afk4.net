using AFK4.Agent.Service;
using AFK4.Agent.Service.Enforcement;
using AFK4.Agent.Service.Shell;
using AFK4.Agent.Service.Tests.Protection;
using AFK4.Shared.Contracts.Sessions;
using AFK4.Shared.Contracts.Shell;
using Microsoft.Extensions.Logging.Abstractions;
using Microsoft.Extensions.Options;

namespace AFK4.Agent.Service.Tests;

public sealed class PlayerShellProcessSupervisorTests
{
    [Fact]
    public async Task EnsureRunningAsync_StartsShellWhenRequiredAndNotRunning()
    {
        using var executable = TemporaryExecutable.Create();
        var processQuery = new RecordingProcessQuery(isRunning: false);
        var processStarter = new RecordingProcessStarter();
        var supervisor = CreateSupervisor(
            executable.Path,
            processQuery,
            processStarter,
            autoStartEnabled: true,
            activeUserSession: new PlayerShellLaunchTarget(7, IsCurrentProcessSession: false));

        await supervisor.EnsureRunningAsync(AgentRuntimeState.Locked(DateTimeOffset.UtcNow), CancellationToken.None);

        Assert.Equal(executable.Path, processStarter.LastExecutablePath);
        Assert.Equal(7, processStarter.LastLaunchTarget?.SessionId);
        Assert.Equal(1, processStarter.StartCount);
    }

    [Fact]
    public async Task EnsureRunningAsync_DoesNotStartDuplicateWhenShellAlreadyRunning()
    {
        using var executable = TemporaryExecutable.Create();
        var processQuery = new RecordingProcessQuery(isRunning: true);
        var processStarter = new RecordingProcessStarter();
        var supervisor = CreateSupervisor(
            executable.Path,
            processQuery,
            processStarter,
            autoStartEnabled: true,
            activeUserSession: new PlayerShellLaunchTarget(7, IsCurrentProcessSession: false));

        await supervisor.EnsureRunningAsync(AgentRuntimeState.Active(CreateLease(), DateTimeOffset.UtcNow), CancellationToken.None);

        Assert.Equal(0, processStarter.StartCount);
    }

    [Fact]
    public async Task EnsureRunningAsync_RestartsShellAfterUnexpectedExit()
    {
        using var executable = TemporaryExecutable.Create();
        var processQuery = new SequenceProcessQuery([true, false]);
        var processStarter = new RecordingProcessStarter();
        var supervisor = CreateSupervisor(
            executable.Path,
            processQuery,
            processStarter,
            autoStartEnabled: true,
            activeUserSession: new PlayerShellLaunchTarget(7, IsCurrentProcessSession: false));
        var runtimeState = AgentRuntimeState.Active(CreateLease(), DateTimeOffset.UtcNow);

        await supervisor.EnsureRunningAsync(runtimeState, CancellationToken.None);
        await supervisor.EnsureRunningAsync(runtimeState, CancellationToken.None);

        Assert.Equal(1, processStarter.StartCount);
    }

    [Fact]
    public async Task EnsureRunningAsync_DoesNothingWhenExecutablePathMissing()
    {
        var processQuery = new RecordingProcessQuery(isRunning: false);
        var processStarter = new RecordingProcessStarter();
        var supervisor = CreateSupervisor(
            string.Empty,
            processQuery,
            processStarter,
            autoStartEnabled: true,
            activeUserSession: new PlayerShellLaunchTarget(7, IsCurrentProcessSession: false));

        await supervisor.EnsureRunningAsync(AgentRuntimeState.Locked(DateTimeOffset.UtcNow), CancellationToken.None);

        Assert.Equal(0, processStarter.StartCount);
    }

    [Fact]
    public async Task EnsureRunningAsync_DoesNotStartShellWhenAutoStartDisabled()
    {
        using var executable = TemporaryExecutable.Create();
        var processQuery = new RecordingProcessQuery(isRunning: false);
        var processStarter = new RecordingProcessStarter();
        var supervisor = CreateSupervisor(
            executable.Path,
            processQuery,
            processStarter,
            autoStartEnabled: false,
            activeUserSession: new PlayerShellLaunchTarget(7, IsCurrentProcessSession: false));

        await supervisor.EnsureRunningAsync(AgentRuntimeState.Locked(DateTimeOffset.UtcNow), CancellationToken.None);

        Assert.Equal(0, processStarter.StartCount);
    }

    [Fact]
    public async Task EnsureRunningAsync_DoesNotStartShellWhenNoActiveUserSessionExists()
    {
        using var executable = TemporaryExecutable.Create();
        var processQuery = new RecordingProcessQuery(isRunning: false);
        var processStarter = new RecordingProcessStarter();
        var supervisor = CreateSupervisor(
            executable.Path,
            processQuery,
            processStarter,
            autoStartEnabled: true,
            activeUserSession: null);

        await supervisor.EnsureRunningAsync(AgentRuntimeState.Locked(DateTimeOffset.UtcNow), CancellationToken.None);

        Assert.Equal(0, processStarter.StartCount);
    }

    [Fact]
    public async Task EnsureRunningAsync_IgnoresShellRunningInDifferentSession()
    {
        using var executable = TemporaryExecutable.Create();
        var processQuery = new SessionAwareProcessQuery(runningSessionId: 0);
        var processStarter = new RecordingProcessStarter();
        var supervisor = CreateSupervisor(
            executable.Path,
            processQuery,
            processStarter,
            autoStartEnabled: true,
            activeUserSession: new PlayerShellLaunchTarget(7, IsCurrentProcessSession: false));

        await supervisor.EnsureRunningAsync(AgentRuntimeState.Locked(DateTimeOffset.UtcNow), CancellationToken.None);

        Assert.Equal(1, processStarter.StartCount);
        Assert.Equal(7, processQuery.LastRequestedSessionId);
    }

    /// <summary>
    /// Пока установщик меняет файлы оболочки, поднятая оболочка встала бы на смеси старых и новых
    /// сборок (приёмка 30.09.2026: хост терял новое поле состояния до своего перезапуска).
    /// </summary>
    [Fact]
    public async Task EnsureRunningAsync_DoesNotStartTheShellWhileItsUpdateIsInstalled()
    {
        using var executable = TemporaryExecutable.Create();
        var processStarter = new RecordingProcessStarter();
        var gate = new PlayerShellUpdateGate(Options.Create(new AgentOptions()), NullLogger<PlayerShellUpdateGate>.Instance);
        var supervisor = new PlayerShellProcessSupervisor(
            Options.Create(new AgentOptions { PlayerShellExecutablePath = executable.Path }),
            new RecordingProcessQuery(isRunning: false),
            processStarter,
            new FixedShellLaunchContext(new PlayerShellLaunchTarget(7, IsCurrentProcessSession: false)),
            new ProtectionEnforcerTests.FakeRegistry(),
            NullLogger<PlayerShellProcessSupervisor>.Instance,
            gate);

        using (gate.Suspend())
        {
            await supervisor.EnsureRunningAsync(AgentRuntimeState.Locked(DateTimeOffset.UtcNow), CancellationToken.None);
        }

        Assert.Equal(0, processStarter.StartCount);
        await supervisor.EnsureRunningAsync(AgentRuntimeState.Locked(DateTimeOffset.UtcNow), CancellationToken.None);
        Assert.Equal(1, processStarter.StartCount);
    }

    [Fact]
    public async Task EnsureRunningAsync_AutoStartIsEnabledByDefault()
    {
        using var executable = TemporaryExecutable.Create();
        var processQuery = new RecordingProcessQuery(isRunning: false);
        var processStarter = new RecordingProcessStarter();
        var supervisor = new PlayerShellProcessSupervisor(
            Options.Create(new AgentOptions
            {
                PlayerShellExecutablePath = executable.Path
            }),
            processQuery,
            processStarter,
            new FixedShellLaunchContext(new PlayerShellLaunchTarget(7, IsCurrentProcessSession: false)),
            new ProtectionEnforcerTests.FakeRegistry(),
            NullLogger<PlayerShellProcessSupervisor>.Instance);

        await supervisor.EnsureRunningAsync(AgentRuntimeState.Locked(DateTimeOffset.UtcNow), CancellationToken.None);

        Assert.Equal(1, processStarter.StartCount);
    }

    [Fact]
    public async Task EnsureRunningAsync_DoesNotThrowWhenInteractiveLaunchFails()
    {
        using var executable = TemporaryExecutable.Create();
        var processQuery = new RecordingProcessQuery(isRunning: false);
        var processStarter = new RecordingProcessStarter
        {
            Exception = new InvalidOperationException("token unavailable")
        };
        var supervisor = CreateSupervisor(
            executable.Path,
            processQuery,
            processStarter,
            autoStartEnabled: true,
            activeUserSession: new PlayerShellLaunchTarget(7, IsCurrentProcessSession: false));

        await supervisor.EnsureRunningAsync(AgentRuntimeState.Locked(DateTimeOffset.UtcNow), CancellationToken.None);

        Assert.Equal(1, processStarter.StartCount);
    }

    // «Снять киоск» = ПК выходит из зала. После перезагрузки агент запускал оболочку в сеансе
    // администратора, и витрина «Свободен» закрывала ему рабочий стол.
    [Theory]
    [InlineData(PlayerShellStateNames.Locked)]
    [InlineData(PlayerShellStateNames.Error)]
    public async Task EnsureRunningAsync_WithoutAPlayerAccount_NeverStartsTheShell(string state)
    {
        using var executable = TemporaryExecutable.Create();
        var processStarter = new RecordingProcessStarter();
        var supervisor = CreateSupervisor(
            executable.Path,
            new RecordingProcessQuery(isRunning: false),
            processStarter,
            autoStartEnabled: true,
            activeUserSession: new PlayerShellLaunchTarget(1, IsCurrentProcessSession: false),
            machine: new ProtectionEnforcerTests.FakeRegistry { PlayerAccount = false });

        await supervisor.EnsureRunningAsync(AgentRuntimeState.Locked(DateTimeOffset.UtcNow) with { State = state }, CancellationToken.None);

        Assert.Equal(0, processStarter.StartCount);
    }

    // Приёмка на ВМ: техник вошёл на игровой ПК под своей учёткой, и агент поднял витрину «Свободен»
    // поверх его рабочего стола. Оболочка ждёт сеанса игрока.
    [Theory]
    [InlineData("S-1-5-21-1-2-3-500", 0)]
    [InlineData("S-1-5-21-1-2-3-1001", 1)]
    [InlineData(null, 1)]
    public async Task EnsureRunningAsync_StartsTheShellOnlyInThePlayersSession(string? consoleUserSid, int expectedStarts)
    {
        using var executable = TemporaryExecutable.Create();
        var processStarter = new RecordingProcessStarter();
        var supervisor = new PlayerShellProcessSupervisor(
            Options.Create(new AgentOptions
            {
                PlayerShellExecutablePath = executable.Path,
                PlayerShellAutoStartEnabled = true,
                ShellPipeClientSid = "S-1-5-21-1-2-3-1001"
            }),
            new RecordingProcessQuery(isRunning: false),
            processStarter,
            new FixedShellLaunchContext(new PlayerShellLaunchTarget(2, IsCurrentProcessSession: false, consoleUserSid)),
            new ProtectionEnforcerTests.FakeRegistry(),
            NullLogger<PlayerShellProcessSupervisor>.Instance);

        await supervisor.EnsureRunningAsync(AgentRuntimeState.Locked(DateTimeOffset.UtcNow), CancellationToken.None);

        Assert.Equal(expectedStarts, processStarter.StartCount);
    }

    // Где Windows-политик нет, киоска как понятия нет: разработка на другой ОС оболочку получает.
    [Fact]
    public async Task EnsureRunningAsync_WhereThereIsNoKioskConcept_StillStartsTheShell()
    {
        using var executable = TemporaryExecutable.Create();
        var processStarter = new RecordingProcessStarter();
        var supervisor = CreateSupervisor(
            executable.Path,
            new RecordingProcessQuery(isRunning: false),
            processStarter,
            autoStartEnabled: true,
            activeUserSession: new PlayerShellLaunchTarget(7, IsCurrentProcessSession: false),
            machine: new ProtectionEnforcerTests.FakeRegistry { Supported = false, PlayerAccount = false });

        await supervisor.EnsureRunningAsync(AgentRuntimeState.Locked(DateTimeOffset.UtcNow), CancellationToken.None);

        Assert.Equal(1, processStarter.StartCount);
    }

    private static PlayerShellProcessSupervisor CreateSupervisor(
        string executablePath,
        IPlayerShellProcessQuery processQuery,
        IPlayerShellProcessStarter processStarter,
        bool autoStartEnabled = false,
        PlayerShellLaunchTarget? activeUserSession = null,
        ProtectionEnforcerTests.FakeRegistry? machine = null)
    {
        return new PlayerShellProcessSupervisor(
            Options.Create(new AgentOptions
            {
                PlayerShellExecutablePath = executablePath,
                PlayerShellStartArguments = "--from-test",
                PlayerShellAutoStartEnabled = autoStartEnabled
            }),
            processQuery,
            processStarter,
            new FixedShellLaunchContext(activeUserSession),
            machine ?? new ProtectionEnforcerTests.FakeRegistry(),
            NullLogger<PlayerShellProcessSupervisor>.Instance);
    }

    private static SessionLeaseDto CreateLease()
    {
        return new SessionLeaseDto(
            SessionId: Guid.Parse("aaaaaaaa-aaaa-4aaa-aaaa-aaaaaaaaaaaa"),
            OrganizationId: Guid.Parse("0c04d6c0-bfa8-4e26-9263-fc0d307d0f08"),
            BranchId: Guid.Parse("acfc0212-967f-4d84-94be-9003387b09c2"),
            SeatId: Guid.Parse("11111111-1111-4111-8111-111111111111"),
            DeviceId: Guid.Parse("d76eff15-9cf9-4c30-a6d4-c05fd215793f"),
            State: SessionStateNames.Active,
            Sequence: 1,
            IssuedAtUtc: DateTimeOffset.UtcNow,
            ExpiresAtUtc: DateTimeOffset.UtcNow.AddMinutes(15),
            SignatureAlgorithm: "ECDSA-P256-SHA256",
            Signature: "signed-payload");
    }

    private sealed class RecordingProcessQuery(bool isRunning) : IPlayerShellProcessQuery
    {
        public bool IsRunning(string executablePath, int sessionId)
        {
            return isRunning;
        }
    }

    private sealed class SequenceProcessQuery(IReadOnlyList<bool> values) : IPlayerShellProcessQuery
    {
        private int index;

        public bool IsRunning(string executablePath, int sessionId)
        {
            var value = values[Math.Min(index, values.Count - 1)];
            index++;
            return value;
        }
    }

    private sealed class SessionAwareProcessQuery(int runningSessionId) : IPlayerShellProcessQuery
    {
        public int? LastRequestedSessionId { get; private set; }

        public bool IsRunning(string executablePath, int sessionId)
        {
            LastRequestedSessionId = sessionId;
            return sessionId == runningSessionId;
        }
    }

    private sealed class RecordingProcessStarter : IPlayerShellProcessStarter
    {
        public int StartCount { get; private set; }

        public Exception? Exception { get; init; }

        public string? LastExecutablePath { get; private set; }

        public string? LastArguments { get; private set; }

        public PlayerShellLaunchTarget? LastLaunchTarget { get; private set; }

        public int? Start(string executablePath, string arguments, PlayerShellLaunchTarget launchTarget)
        {
            StartCount++;
            LastExecutablePath = executablePath;
            LastArguments = arguments;
            LastLaunchTarget = launchTarget;

            if (Exception is not null)
            {
                throw Exception;
            }

            return null;
        }
    }

    private sealed class FixedShellLaunchContext(PlayerShellLaunchTarget? activeUserSession) : IPlayerShellLaunchContext
    {
        public PlayerShellLaunchTarget? GetActiveUserSession()
        {
            return activeUserSession;
        }
    }

    private sealed class TemporaryExecutable : IDisposable
    {
        private TemporaryExecutable(string path)
        {
            Path = path;
        }

        public string Path { get; }

        public static TemporaryExecutable Create()
        {
            var path = System.IO.Path.Combine(
                System.IO.Path.GetTempPath(),
                $"afk4-player-shell-{Guid.NewGuid():N}.exe");
            File.WriteAllText(path, string.Empty);
            return new TemporaryExecutable(path);
        }

        public void Dispose()
        {
            if (File.Exists(Path))
            {
                File.Delete(Path);
            }
        }
    }
}
