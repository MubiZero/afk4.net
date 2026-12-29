using AFK4.Shared.Contracts.Sessions;

namespace AFK4.Agent.Service.Enforcement;

public interface ISessionEnforcementCoordinator
{
    Task<SessionEnforcementResult> UnlockAsync(SessionLeaseDto lease, CancellationToken cancellationToken);

    Task<SessionEnforcementResult> RefreshLeaseAsync(SessionLeaseDto lease, CancellationToken cancellationToken);

    /// <param name="keepSession">Только закрыть экран: сессия жива, программы гостя остаются.</param>
    Task<SessionEnforcementResult> LockAsync(Guid? sessionId, bool keepSession, CancellationToken cancellationToken);
}
