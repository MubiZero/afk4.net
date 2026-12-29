using AFK4.Agent.Service.Enforcement;
using AFK4.Agent.Service.Protection;
using AFK4.Agent.Service.Shell;
using AFK4.Shared.Contracts.Devices;
using AFK4.Shared.Contracts.Shell;

namespace AFK4.Agent.Service.Power;

/// <summary>Уборка после сессии закончилась: дальше то, что клуб выбрал в «Когда игрок уходит».</summary>
public interface IAfterSessionAction
{
    /// <summary>Не ждёт: решение принимается позже, в своём времени.</summary>
    void SessionCleanedUp(Guid? endedSessionId);
}

public static class AfterSessionPolicy
{
    /// <summary>Сколько ждать перед перезагрузкой: вдруг следующий гость уже идёт к ПК.</summary>
    public static readonly TimeSpan Wait = TimeSpan.FromMinutes(2);

    /// <summary>Сколько Windows ждёт после назначения: строка о причине успевает показаться.</summary>
    public static readonly TimeSpan Warning = TimeSpan.FromSeconds(15);

    /// <summary>
    /// Перезагружать ли сейчас: клуб так выбрал, ПК свободен (не сессия, не обслуживание) и сервер
    /// не держит на нём другую сессию — на паузе или запертую администратором. Сессия, которая
    /// кончилась, в счёт не идёт: без связи сердцебиение может ещё помнить её.
    /// </summary>
    public static bool ShouldRestart(string? action, AgentRuntimeState state, DeviceLiveSessionDto? liveSession, Guid? endedSessionId) =>
        action == AfterSessionActionNames.Restart
        && state.State == PlayerShellStateNames.Locked
        && !state.SessionRuns
        && (liveSession is null || liveSession.SessionId == endedSessionId);
}

/// <summary>
/// Действие после сессии (docs/design/2026-12-20-player-shell-journey.md, §4): <c>restart</c> —
/// перезагрузка, если за 2 минуты никто не сел. Чистый Windows для следующего гостя; у клубов с
/// заморозкой диска это и есть откат. Новая уборка за эти 2 минуты (сессия началась и уже
/// кончилась) отсчитывает заново — решает последняя.
/// </summary>
public sealed class AfterSessionRestart(
    IProtectionEnforcer protection,
    IAgentRuntimeStateStore runtimeState,
    IMachinePowerController power,
    ILogger<AfterSessionRestart> logger,
    ShellHeartbeatSnapshot? heartbeat = null,
    Func<TimeSpan, CancellationToken, Task>? delay = null) : IAfterSessionAction
{
    private int generation;

    public void SessionCleanedUp(Guid? endedSessionId) => _ = RunAsync(endedSessionId, CancellationToken.None);

    /// <returns>true — перезагрузка назначена.</returns>
    public async Task<bool> RunAsync(Guid? endedSessionId, CancellationToken cancellationToken)
    {
        if (protection.Profile.AfterSessionAction != AfterSessionActionNames.Restart)
        {
            return false;
        }

        var mine = Interlocked.Increment(ref generation);
        logger.LogInformation("The session is over: this PC restarts in {Minutes} minutes unless someone sits down.", AfterSessionPolicy.Wait.TotalMinutes);
        try
        {
            await (delay ?? Task.Delay)(AfterSessionPolicy.Wait, cancellationToken);
        }
        catch (OperationCanceledException)
        {
            return false;
        }

        if (mine != Volatile.Read(ref generation))
        {
            // За это время была ещё одна уборка: решать ей.
            return false;
        }

        // Клуб мог передумать за эти 2 минуты — решает профиль на момент перезагрузки.
        if (!AfterSessionPolicy.ShouldRestart(protection.Profile.AfterSessionAction, runtimeState.Current, heartbeat?.LiveSession, endedSessionId))
        {
            logger.LogInformation("The PC is in use again: the restart after the session is skipped.");
            return false;
        }

        try
        {
            power.Schedule(
                MachinePowerAction.Restart,
                AfterSessionPolicy.Warning,
                "AFK4: the session is over, this PC restarts for the next guest.");
            logger.LogInformation("Nobody sat down after the session: restart scheduled.");
            return true;
        }
        catch (Exception exception) when (exception is not OutOfMemoryException)
        {
            logger.LogWarning(exception, "The restart after the session could not be scheduled.");
            return false;
        }
    }
}
