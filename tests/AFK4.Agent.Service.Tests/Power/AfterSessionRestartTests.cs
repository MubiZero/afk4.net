using AFK4.Agent.Service.Enforcement;
using AFK4.Agent.Service.Power;
using AFK4.Agent.Service.Shell;
using AFK4.Shared.Contracts.Devices;
using AFK4.Shared.Contracts.Sessions;
using Microsoft.Extensions.Logging.Abstractions;

namespace AFK4.Agent.Service.Tests.Power;

/// <summary>«Когда игрок уходит» → перезагрузка: только если за 2 минуты никто не сел.</summary>
public sealed class AfterSessionRestartTests
{
    private static readonly DateTimeOffset Now = DateTimeOffset.Parse("2026-12-20T21:00:00Z");
    private static readonly Guid Ended = Guid.Parse("6f9c1e2a-3b4d-4e5f-8a7b-9c0d1e2f3a4b");

    [Fact]
    public async Task NobodySatDown_ThePcRestarts_AfterTwoMinutes()
    {
        var fixture = new Fixture(AfterSessionActionNames.Restart);

        Assert.True(await fixture.Restart.RunAsync(Ended, CancellationToken.None));

        Assert.Equal([AfterSessionPolicy.Wait], fixture.Waits);
        var (action, _) = Assert.Single(fixture.Power.Scheduled);
        Assert.Equal(MachinePowerAction.Restart, action);
    }

    [Fact]
    public async Task TheClubDidNotAskForIt_NothingHappens()
    {
        var fixture = new Fixture(AfterSessionActionNames.None);

        Assert.False(await fixture.Restart.RunAsync(Ended, CancellationToken.None));

        Assert.Empty(fixture.Waits);
        Assert.Empty(fixture.Power.Scheduled);
    }

    // Следующий гость сел за эти 2 минуты, или техник открыл обслуживание: перезагрузка отменяется.
    [Fact]
    public async Task ANewSession_OrMaintenance_CancelsTheRestart()
    {
        var session = new Fixture(AfterSessionActionNames.Restart);
        session.OnWait = () => session.RuntimeState.MarkActive(Lease(Guid.NewGuid()), Now);
        var maintenance = new Fixture(AfterSessionActionNames.Restart);
        maintenance.OnWait = () => maintenance.RuntimeState.Save(AgentRuntimeState.Maintenance(Now));

        Assert.False(await session.Restart.RunAsync(Ended, CancellationToken.None));
        Assert.False(await maintenance.Restart.RunAsync(Ended, CancellationToken.None));

        Assert.Empty(session.Power.Scheduled);
        Assert.Empty(maintenance.Power.Scheduled);
    }

    // Сервер держит на ПК другую сессию — на паузе или запертую администратором: не перезагружать.
    // Кончившаяся сессия, которую сердцебиение без связи ещё помнит, не мешает.
    [Theory]
    [InlineData(false, false)]
    [InlineData(true, true)]
    public void ASessionTheServerStillHolds_BlocksTheRestart(bool sameAsEnded, bool restart)
    {
        var live = new DeviceLiveSessionDto(sameAsEnded ? Ended : Guid.NewGuid(), Now, null, DeviceLiveSessionHoldNames.Paused);

        Assert.Equal(restart, AfterSessionPolicy.ShouldRestart(AfterSessionActionNames.Restart, AgentRuntimeState.Locked(Now), live, Ended));
    }

    // Сессия началась и кончилась за эти 2 минуты: отсчёт идёт заново от новой уборки, решает она.
    [Fact]
    public async Task ALaterCleanup_TakesOverTheCountdown()
    {
        var fixture = new Fixture(AfterSessionActionNames.Restart);
        var gate = new TaskCompletionSource();
        fixture.Delay = (_, _) => gate.Task;

        var first = fixture.Restart.RunAsync(Ended, CancellationToken.None);
        fixture.Delay = (_, _) => Task.CompletedTask;
        var second = await fixture.Restart.RunAsync(Guid.NewGuid(), CancellationToken.None);
        gate.SetResult();

        Assert.True(second);
        Assert.False(await first);
        Assert.Single(fixture.Power.Scheduled);
    }

    private static SessionLeaseDto Lease(Guid sessionId) => new(
        sessionId, Guid.NewGuid(), Guid.NewGuid(), Guid.NewGuid(), Guid.NewGuid(), "active", 1, Now, Now.AddHours(1), "none", "test");

    private sealed class Fixture
    {
        public Fixture(string afterSession)
        {
            var protection = new AFK4.Agent.Service.Tests.LauncherSignIns.LauncherSignInTests.KeepingProtection([]) { AfterSession = afterSession };
            Restart = new AfterSessionRestart(
                protection,
                RuntimeState,
                Power,
                NullLogger<AfterSessionRestart>.Instance,
                new ShellHeartbeatSnapshot(),
                (delay, token) =>
                {
                    Waits.Add(delay);
                    OnWait?.Invoke();
                    return Delay(delay, token);
                });
        }

        public PlayerShellStateBuilderTests.MemoryRuntimeStateStore RuntimeState { get; } = new(AgentRuntimeState.Locked(Now));

        public IdleShutdownTests.RecordingPower Power { get; } = new();

        public List<TimeSpan> Waits { get; } = [];

        public Action? OnWait { get; set; }

        public Func<TimeSpan, CancellationToken, Task> Delay { get; set; } = (_, _) => Task.CompletedTask;

        public AfterSessionRestart Restart { get; }
    }
}
