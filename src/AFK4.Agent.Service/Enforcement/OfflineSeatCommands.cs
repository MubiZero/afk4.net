using AFK4.Agent.Service.Shell;
using AFK4.Shared.Contracts.Devices;
using AFK4.Shared.Contracts.Sessions;

namespace AFK4.Agent.Service.Enforcement;

/// <summary>
/// Офлайн-аренда от Панели по сети клуба (docs/roadmap/offline-front-desk.md): открыть ПК гостю,
/// продлить его сессию или запереть, когда интернета нет. Пока у агента есть связь с платформой,
/// распоряжается она — офлайн-аренда тогда отклоняется.
/// </summary>
public sealed class OfflineSeatCommands(
    ISessionEnforcementCoordinator coordinator,
    SessionLeaseValidator leaseValidator,
    ISessionLeaseStore leaseStore,
    IAgentRuntimeStateStore runtimeStateStore,
    IOfflineGraceState graceState,
    TimeProvider timeProvider,
    IShellStateSignal? shellStateSignal = null)
{
    /// <summary>
    /// Сколько агент должен молчать с платформой, чтобы считать себя без связи. Две минуты — с запасом
    /// больше трёх пропущенных сердцебиений: короткий сбой сети не повод отдавать ПК Панели.
    /// </summary>
    public static readonly TimeSpan OfflineAfter = TimeSpan.FromMinutes(2);

    private readonly SemaphoreSlim gate = new(1, 1);

    public async Task<OfflineSeatResponse> ApplyAsync(SessionLeaseDto lease, CancellationToken cancellationToken)
    {
        await gate.WaitAsync(cancellationToken);
        try
        {
            if (Refusal(lease) is { } refusal)
            {
                return Response(accepted: false, refusal.Message, refusal.Code);
            }

            var current = leaseStore.Current;
            var sameSession = current?.SessionId == lease.SessionId && runtimeStateStore.Current.SessionRuns;
            var result = lease.State == OfflineLeaseSigning.EndedState
                ? await coordinator.LockAsync(lease.SessionId, cancellationToken)
                : sameSession
                    ? await coordinator.RefreshLeaseAsync(lease, cancellationToken)
                    : await coordinator.UnlockAsync(lease, cancellationToken);
            shellStateSignal?.Notify();

            var accepted = string.Equals(result.Status, DeviceCommandStatusNames.Accepted, StringComparison.Ordinal);
            return accepted
                ? Response(accepted: true, reason: null, code: null)
                : Response(accepted: false, result.Message, OfflineSeatRefusalCodes.PcRefused);
        }
        finally
        {
            gate.Release();
        }
    }

    private (string Code, string Message)? Refusal(SessionLeaseDto lease)
    {
        if (!OfflineLeaseSigning.TryGetKeyId(lease.SignatureAlgorithm, out _))
        {
            return (OfflineSeatRefusalCodes.NotOfflineLease, "Only offline leases are accepted over the club network.");
        }

        // Подпись проверяется до любого действия, и у «конца» тоже: запирание идёт мимо проверки
        // координатора, а чужой в сети клуба не должен выгнать гостя, зная номер его сессии.
        var validation = leaseValidator.Validate(lease);
        if (!validation.IsValid)
        {
            return (OfflineSeatRefusalCodes.LeaseInvalid, validation.Error ?? "The lease is not valid.");
        }

        var lastContact = graceState.LastSuccessfulContactUtc;
        if (lastContact is null)
        {
            return (OfflineSeatRefusalCodes.NeverOnline, "This PC has never reached the platform; it does not trust offline leases yet.");
        }

        if (timeProvider.GetUtcNow() - lastContact.Value < OfflineAfter)
        {
            return (OfflineSeatRefusalCodes.PcOnline, "This PC is online; the platform decides.");
        }

        var current = leaseStore.Current;
        var state = runtimeStateStore.Current;
        if (current is not null && state.SessionRuns && current.SessionId != lease.SessionId)
        {
            return (OfflineSeatRefusalCodes.OtherSession, "Another session is running on this PC.");
        }

        // Номер растёт с каждой арендой одной сессии: повтор старой — или перехваченной в сети —
        // не продлит и не откроет ПК заново.
        if (current is not null && current.SessionId == lease.SessionId && lease.Sequence <= current.Sequence)
        {
            return (OfflineSeatRefusalCodes.StaleLease, "This lease is not newer than the one the PC holds.");
        }

        // Запереть можно только ту сессию, что идёт: «конец» чужой сессии ничего не значит.
        if (lease.State == OfflineLeaseSigning.EndedState && (current is null || current.SessionId != lease.SessionId))
        {
            return (OfflineSeatRefusalCodes.NoSession, "No such session is running on this PC.");
        }

        return null;
    }

    private OfflineSeatResponse Response(bool accepted, string? reason, string? code)
    {
        var state = runtimeStateStore.Current;
        return new OfflineSeatResponse(accepted, reason, state.IsLocked, state.ActiveSessionId, state.LeaseExpiresAtUtc, code);
    }
}
