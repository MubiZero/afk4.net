using AFK4.Platform.Api.Audit;
using AFK4.Platform.Api.Billing;
using AFK4.Shared.Contracts.Platform.Organizations;
using AFK4.Shared.Contracts.Players;
using AFK4.Shared.Contracts.Sessions;

namespace AFK4.Platform.Api.Sessions;

public sealed record SessionCommandServiceResult(
    bool Succeeded,
    bool Conflict,
    bool NotFound,
    string? Error,
    SessionCommandResponse? Response,
    // Machine-readable conflict reason ("stale_version", "seat_occupied") and, for a stale
    // version, the authoritative current version so the client can refresh and retry.
    string? Code = null,
    int? CurrentVersion = null,
    // Заполняется только при отказе по лимиту тарифа: клиент собирает из этих чисел фразу
    // «сеансов 40 из 40», а не показывает голое «нельзя».
    PlanLimitExceededDto? PlanLimit = null,
    // Что вернулось игроку при раннем выходе — только у того завершения, которое сессию и
    // закрыло. Повтор и завершение уже заканчивающейся сессии не возвращают ничего.
    PlayerEarlyEndQuote? EarlyEnd = null,
    // Сколько гость не заплатил — только у завершения без расчёта, которое сессию и закрыло.
    long? UnpaidMinorUnits = null,
    bool AuditedOnCommit = false,
    // То, что завершение ответило бы игроку, прочитанное из записи по ключу: только у повтора.
    PlayerSelfEndSessionResponse? RecordedEarlyEnd = null)
{
    public static SessionCommandServiceResult Ok(SessionCommandResponse response) => new(true, false, false, null, response);

    public static SessionCommandServiceResult Ended(SessionCommandResponse response, PlayerEarlyEndQuote? earlyEnd) =>
        new(true, false, false, null, response, EarlyEnd: earlyEnd);

    public static SessionCommandServiceResult RequestConflict(string error, string? code = null) =>
        new(false, true, false, error, null, code);

    public static SessionCommandServiceResult StaleVersion(int currentVersion) =>
        new(false, true, false, "This session changed since you last loaded it; refresh and try again.", null, SessionErrorCodeNames.StaleVersion, currentVersion);

    public static SessionCommandServiceResult Missing(string error) => new(false, false, true, error, null);

    public static SessionCommandServiceResult Invalid(string error, string? code = null) =>
        new(false, false, false, error, null, MachineErrorCode.Resolve(error, code));

    public static SessionCommandServiceResult PlanLimitReached(PlanLimitExceededDto planLimit) =>
        new(false, true, false, "Plan concurrent-session limit has been reached.", null,
            PlanLimitNames.ReachedCode, null, planLimit);

    /// <summary>ПК сверх предела бесплатного тарифа: сессию на нём не начать и на него не перенести.</summary>
    public static SessionCommandServiceResult OutsidePlan(PlanLimitExceededDto planLimit) =>
        new(false, true, false, "This PC is outside the club's free plan.", null,
            PlanLimitNames.DeviceOutsidePlanCode, null, planLimit);
}

public interface ISessionCommandService
{
    /// <summary>
    /// В клубе отключали свет, и этот ПК был обесточен с <paramref name="fromUtc"/> по <paramref name="toUtc"/>
    /// (docs/roadmap/power-outage-resume.md): гость за это время не играл — конец сессии сдвигается на весь
    /// простой. Отключение дольше <see cref="PowerRestore.LongOutage"/> оставляет сессию на паузе «свет»: гость
    /// мог уйти переждать, продолжит администратор. null — на ПК не шла сессия с оставшимся временем.
    /// </summary>
    Task<PowerRestore?> RestoreAfterPowerLossAsync(Guid powerLossId, CancellationToken cancellationToken);

    /// <param name="origin">
    /// Откуда взялась сессия (<see cref="SessionOriginNames"/>) — решает маршрут, а не запрос.
    /// Без умолчания намеренно: см. <see cref="ISessionStartWorkflow.StageAsync"/>.
    /// </param>
    Task<SessionCommandServiceResult> StartGuestSessionAsync(
        Guid branchId,
        Guid actorStaffUserId,
        StartGuestSessionRequest request,
        string origin,
        CancellationToken cancellationToken,
        // Anti-fraud §5.4: whether the actor may authorise a comp above the comp threshold
        // (holds ApproveMoneyAction). Supplied by the endpoint from the staff context.
        bool actorCanApproveComp = false);

    Task<SessionCommandServiceResult> ExtendSessionAsync(
        Guid sessionId,
        Guid actorStaffUserId,
        ExtendSessionRequest request,
        CancellationToken cancellationToken);

    Task<SessionCommandServiceResult> TransferSessionAsync(
        Guid sessionId,
        Guid actorStaffUserId,
        TransferSessionRequest request,
        CancellationToken cancellationToken);

    /// <summary>Ставит сессию на паузу: счётчик встаёт, ПК запирается, место остаётся за игроком.</summary>
    Task<SessionCommandServiceResult> PauseSessionAsync(
        Guid sessionId,
        Guid actorStaffUserId,
        PauseSessionRequest request,
        CancellationToken cancellationToken);

    /// <summary>Снимает паузу: ПК отпирается, а конец фиксированной сессии уезжает на простой.</summary>
    Task<SessionCommandServiceResult> ResumeSessionAsync(
        Guid sessionId,
        Guid actorStaffUserId,
        ResumeSessionRequest request,
        CancellationToken cancellationToken);

    Task<SessionCommandServiceResult> EndSessionAsync(
        Guid sessionId,
        Guid actorStaffUserId,
        EndSessionRequest request,
        CancellationToken cancellationToken,
        bool requireUnpaidReason = false,
        AuditOnCommit<SessionCommandServiceResult>? unpaidAudit = null);
}

/// <summary>Что вернули гостю после отключения света.</summary>
public sealed record PowerRestore(Guid SessionId, int ReturnedMinutes, bool Paused)
{
    /// <summary>Дольше этого гость, скорее всего, ушёл переждать: сессия ждёт его на паузе, а не идёт сама.</summary>
    public static readonly TimeSpan LongOutage = TimeSpan.FromMinutes(30);
}
