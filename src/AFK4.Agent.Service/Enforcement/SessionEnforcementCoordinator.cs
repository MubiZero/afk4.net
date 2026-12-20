using AFK4.Agent.Service.Cleanup;
using AFK4.Shared.Contracts.Devices;
using AFK4.Shared.Contracts.Sessions;
using AFK4.Shared.Contracts.Shell;

namespace AFK4.Agent.Service.Enforcement;

public sealed class SessionEnforcementCoordinator(
    SessionLeaseValidator leaseValidator,
    ISessionLeaseStore leaseStore,
    IAgentRuntimeStateStore runtimeStateStore,
    IWorkstationLockController workstationLockController,
    TimeProvider timeProvider,
    ISessionCleanup? sessionCleanup = null,
    AFK4.Agent.Service.Games.SessionAutostart? autostart = null,
    AFK4.Agent.Service.LauncherSignIns.LauncherSignInService? launcherSignIns = null) : ISessionEnforcementCoordinator
{
    public async Task<SessionEnforcementResult> UnlockAsync(
        SessionLeaseDto lease,
        CancellationToken cancellationToken)
    {
        var validation = leaseValidator.Validate(lease);
        if (!validation.IsValid)
        {
            return SessionEnforcementResult.Rejected(
                validation.Error ?? "Session lease is invalid.",
                DeviceCommandOutcomeNames.LeaseInvalid);
        }

        var before = runtimeStateStore.Current;
        leaseStore.Save(lease);
        runtimeStateStore.MarkActive(lease, timeProvider.GetUtcNow());
        var unlock = await workstationLockController.OpenForSessionAsync(cancellationToken);

        // Вход игрока в Steam — до автозапуска: открытый Steam перепишет свои файлы. Не вернулся —
        // игрок войдёт сам, сессия от этого не страдает.
        if (!before.SessionRuns && launcherSignIns is not null)
        {
            try
            {
                await launcherSignIns.RestoreAsync(
                    lease.SessionId,
                    OfflineLeaseSigning.TryGetKeyId(lease.SignatureAlgorithm, out _),
                    runtimeStateStore.Current.SessionStartedAtUtc ?? timeProvider.GetUtcNow(),
                    cancellationToken);
            }
            catch (Exception) when (!cancellationToken.IsCancellationRequested)
            {
            }
        }

        // Автозапуск — только в начале сессии: повторное открытие той же сессии не повод
        // запускать Discord второй раз. Не запустилось — сессия всё равно началась.
        if (!before.SessionRuns && autostart is not null)
        {
            try
            {
                await autostart.StartAsync(cancellationToken);
            }
            catch (Exception) when (!cancellationToken.IsCancellationRequested)
            {
            }
        }

        return SessionEnforcementResult.Accepted(
            $"Session lease accepted; workstation unlocked ({unlock.Describe()}).",
            unlock.IsEnforced
                ? DeviceCommandOutcomeNames.LeaseAccepted
                : DeviceCommandOutcomeNames.MachinePoliciesUnavailable);
    }

    public Task<SessionEnforcementResult> RefreshLeaseAsync(
        SessionLeaseDto lease,
        CancellationToken cancellationToken)
    {
        var validation = leaseValidator.Validate(lease);
        if (!validation.IsValid)
        {
            return Task.FromResult(SessionEnforcementResult.Rejected(
                validation.Error ?? "Session lease is invalid.",
                DeviceCommandOutcomeNames.LeaseInvalid));
        }

        leaseStore.Save(lease);
        runtimeStateStore.MarkActive(lease, timeProvider.GetUtcNow());

        return Task.FromResult(SessionEnforcementResult.Accepted(
            "Session lease refreshed.",
            DeviceCommandOutcomeNames.LeaseRefreshed));
    }

    public async Task<SessionEnforcementResult> LockAsync(
        Guid? sessionId,
        CancellationToken cancellationToken)
    {
        // Обслуживание заканчивает только «Вернуть в зал»: оно же закрывает проводник техника.
        // «Запереть» посреди обслуживания потеряло бы эту память, и проводник остался бы открытым
        // навсегда. А закрыт для игроков такой ПК и так — сервер не начнёт на нём сессию.
        if (runtimeStateStore.Current.State == PlayerShellStateNames.Maintenance)
        {
            return SessionEnforcementResult.Accepted(
                "The PC is under maintenance and already closed to players; return it to the floor to lock it.",
                DeviceCommandOutcomeNames.MaintenanceStarted);
        }

        var ended = runtimeStateStore.Current;

        // «Запереть» с номером сессии — про эту сессию. Если на ПК уже идёт другая (команда конца
        // опоздала, или пришла из журнала офлайн-кассы), запирать нельзя: это выгнало бы следующего
        // гостя посреди оплаченного времени. Без номера — запереть как есть.
        if (sessionId is { } target && ended.SessionRuns && ended.ActiveSessionId is { } running && running != target)
        {
            return SessionEnforcementResult.Accepted(
                $"Session {target:D} is not running here; session {running:D} keeps the PC.",
                DeviceCommandOutcomeNames.SessionNotRunning);
        }

        leaseStore.Clear(sessionId);
        runtimeStateStore.MarkLocked(timeProvider.GetUtcNow());
        var lockOutcome = await workstationLockController.LockAsync(cancellationToken);

        // Уборка — только после сессии: запереть свободный ПК ещё раз не повод закрывать на нём
        // что-то. Экран уже заперт, и игры закрываются под ним.
        var cleanup = ended.SessionRuns && sessionCleanup is not null
            ? $"; {(await sessionCleanup.RunAsync(ended.ActiveSessionId, ended.SessionStartedAtUtc, cancellationToken)).Describe()}"
            : string.Empty;

        // Оболочка закрывает экран в любом случае — это её работа и она от машинных политик не
        // зависит. А вот что удалось запереть на самой машине, оператор должен прочитать как есть:
        // «заперто» и «заперто, но политики машины не применились» — разные новости.
        return SessionEnforcementResult.Accepted(
            $"Workstation locked ({lockOutcome.Describe()}){cleanup}.",
            lockOutcome.IsEnforced
                ? DeviceCommandOutcomeNames.WorkstationLocked
                : DeviceCommandOutcomeNames.MachinePoliciesUnavailable);
    }
}
