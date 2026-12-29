using AFK4.Platform.Api.Billing;
using AFK4.Platform.Api.Data;
using AFK4.Platform.Api.Devices;
using AFK4.Shared.Contracts.Devices;
using AFK4.Shared.Contracts.Pos;
using AFK4.Shared.Contracts.Sessions;
using Microsoft.EntityFrameworkCore;

namespace AFK4.Platform.Api.Sessions;

/// <summary>
/// Evaluates active sessions once and issues warn/lock device commands:
/// a fixed session warns 5 minutes before its end and locks at the end (moving
/// to a time-up, awaiting-checkout state); an open postpaid tab warns then locks
/// when its accrued cost (time + attached unpaid POS) reaches the effective
/// credit limit. Warnings and locks are issued at most once per session.
/// </summary>
public sealed class AutoProtectionRunner(
    PlatformDbContext dbContext,
    ISessionBillingService sessionBillingService,
    IDeviceCommandDispatchService deviceCommandDispatchService,
    ISessionCommandService sessionCommandService,
    AutoProtectionOptions options,
    TimeProvider timeProvider,
    ISessionLifecycleNotifier? lifecycleNotifier = null)
{
    private static readonly string[] UnpaidPosStates =
    [
        PosSaleStateNames.Draft,
        PosSaleStateNames.PendingPayment
    ];

    /// <summary>Runs one pass and returns the number of sessions warned or locked.</summary>
    public async Task<int> RunOnceAsync(CancellationToken cancellationToken)
    {
        var now = timeProvider.GetUtcNow();
        var sessions = await dbContext.Sessions
            .Where(session => session.State == SessionStateNames.Active)
            .ToListAsync(cancellationToken);
        if (sessions.Count == 0)
        {
            // Активных нет — но паузы всё равно надо разобрать: место держит именно приостановленная
            // сессия, и ранний выход отсюда оставлял бы его занятым навсегда.
            return await EndExpiredPausesAsync(now, cancellationToken)
                + await CompleteStuckEndingsAsync(now, cancellationToken);
        }

        var branchIds = sessions.Select(session => session.BranchId).Distinct().ToList();
        var branchLimits = await dbContext.Branches
            .AsNoTracking()
            .Where(branch => branchIds.Contains(branch.BranchId))
            .ToDictionaryAsync(branch => branch.BranchId, branch => branch.PostpaidCreditLimitMinorUnits, cancellationToken);

        var playerIds = sessions
            .Where(session => session.PlayerAccountId is not null)
            .Select(session => session.PlayerAccountId!.Value)
            .Distinct()
            .ToList();
        var playerLimits = playerIds.Count == 0
            ? new Dictionary<Guid, long?>()
            : await dbContext.PlayerAccounts
                .AsNoTracking()
                .Where(player => playerIds.Contains(player.PlayerAccountId))
                .ToDictionaryAsync(player => player.PlayerAccountId, player => player.PostpaidCreditLimitMinorUnits, cancellationToken);

        var changedCount = 0;
        foreach (var session in sessions)
        {
            var changed = session.EndsAtUtc is { } endsAtUtc
                ? await EvaluateFixedAsync(session, endsAtUtc, now, cancellationToken)
                : session.PlayerAccountId is { } playerId
                    && await EvaluateOpenTabAsync(session, playerId, branchLimits, playerLimits, now, cancellationToken);

            if (changed)
            {
                changedCount++;
            }
        }

        if (changedCount > 0)
        {
            await dbContext.SaveChangesAsync(cancellationToken);
        }

        return changedCount + await EndExpiredPausesAsync(now, cancellationToken)
            + await CompleteStuckEndingsAsync(now, cancellationToken);
    }

    /// <summary>
    /// Освобождает места, где ПК так и не подтвердил блокировку: деньги по такой сессии уже
    /// посчитаны, а место иначе оставалось бы занятым, пока этот ПК не выйдет на связь.
    /// </summary>
    private async Task<int> CompleteStuckEndingsAsync(DateTimeOffset now, CancellationToken cancellationToken)
    {
        var deadline = now - options.EndingTimeout;
        var stuck = await dbContext.Sessions
            .Where(session => session.State == SessionStateNames.Ending && session.UpdatedAtUtc <= deadline)
            .ToListAsync(cancellationToken);
        if (stuck.Count == 0)
        {
            return 0;
        }

        foreach (var session in stuck)
        {
            await SessionEnding.CompleteAsync(dbContext, session, now, new { reason = "device-not-responding" }, cancellationToken);
        }

        await dbContext.SaveChangesAsync(cancellationToken);

        foreach (var session in stuck)
        {
            if (lifecycleNotifier is not null)
            {
                await lifecycleNotifier.NotifyAsync(
                    new SessionLifecycleChangedDto(
                        OrganizationId: session.OrganizationId,
                        BranchId: session.BranchId,
                        SeatId: session.SeatId,
                        SessionId: session.SessionId,
                        Kind: SessionLifecycleKinds.Ended,
                        State: session.State,
                        Version: session.Version,
                        StartedAtUtc: session.StartedAtUtc,
                        EndsAtUtc: session.EndsAtUtc,
                        ObservedAtUtc: now),
                    cancellationToken);
            }
        }

        return stuck.Count;
    }

    /// <summary>
    /// Закрывает сессии, простоявшие на паузе дольше, чем разрешил филиал.
    ///
    /// Без этого пауза держала бы место занятым сколько угодно: игрок ушёл, счётчик стоит, клуб
    /// теряет на этом месте деньги молча. Закрывает автоматика, и в журнале так и написано — за
    /// таким закрытием нет человека, и подписывать им оператора, открывшего смену, было бы враньём.
    /// </summary>
    private async Task<int> EndExpiredPausesAsync(DateTimeOffset now, CancellationToken cancellationToken)
    {
        var paused = await dbContext.Sessions
            // Ждущую расчёта не закрывает никакой срок: за неё не заплачено.
            .Where(session => session.State == SessionStateNames.Paused && session.PausedAtUtc != null
                && session.PauseReason != SessionPauseReasonNames.Checkout)
            .ToListAsync(cancellationToken);
        if (paused.Count == 0)
        {
            return 0;
        }

        var branchIds = paused.Select(session => session.BranchId).Distinct().ToList();
        var maxPauseByBranch = await dbContext.Branches
            .AsNoTracking()
            .Where(branch => branchIds.Contains(branch.BranchId))
            .ToDictionaryAsync(branch => branch.BranchId, branch => branch.MaxSessionPauseMinutes, cancellationToken);

        var endedCount = 0;
        foreach (var session in paused)
        {
            maxPauseByBranch.TryGetValue(session.BranchId, out var configuredMinutes);
            // Пауза «отключали свет» ждёт гостя дольше: он ушёл переждать, а не бросил место. Но не вечно.
            var maxPause = session.PauseReason == SessionPauseReasonNames.Power
                ? SessionPause.MaxPowerPause
                : SessionPause.ResolveMaxPause(configuredMinutes);
            if (!SessionPause.IsPauseExpired(session, now, maxPause))
            {
                continue;
            }

            var result = await sessionCommandService.EndSessionAsync(
                session.SessionId,
                SystemActorIds.AutoProtection,
                new EndSessionRequest(
                    Reason: "auto-pause-expired",
                    IdempotencyKey: $"auto-pause-expired-{session.SessionId:N}-{session.Version}"),
                cancellationToken);

            if (result.Succeeded)
            {
                endedCount++;
            }
        }

        return endedCount;
    }

    private async Task<bool> EvaluateFixedAsync(
        SessionEntity session,
        DateTimeOffset endsAtUtc,
        DateTimeOffset now,
        CancellationToken cancellationToken)
    {
        if (now >= endsAtUtc)
        {
            if (session.AutoLockedAtUtc is not null)
            {
                return false;
            }

            await DispatchAsync(session, DeviceCommandTypeNames.Lock, SessionLockHold.TimeUpReason, cancellationToken);
            session.AutoLockedAtUtc = now;
            session.UpdatedAtUtc = now;
            return true;
        }

        if (now >= endsAtUtc - options.WarnBeforeExpiry)
        {
            if (session.AutoWarnedAtUtc is not null)
            {
                return false;
            }

            await DispatchAsync(session, DeviceCommandTypeNames.Warn, DeviceWarnReasonNames.TimeAlmostUp, cancellationToken);
            session.AutoWarnedAtUtc = now;
            session.UpdatedAtUtc = now;
            return true;
        }

        return false;
    }

    private async Task<bool> EvaluateOpenTabAsync(
        SessionEntity session,
        Guid playerId,
        IReadOnlyDictionary<Guid, long?> branchLimits,
        IReadOnlyDictionary<Guid, long?> playerLimits,
        DateTimeOffset now,
        CancellationToken cancellationToken)
    {
        if (session.AutoLockedAtUtc is not null)
        {
            return false;
        }

        // Effective limit = player override ?? branch default ?? none (unbounded).
        var playerLimit = playerLimits.TryGetValue(playerId, out var playerOverride) ? playerOverride : null;
        var branchLimit = branchLimits.TryGetValue(session.BranchId, out var branchDefault) ? branchDefault : null;
        var effectiveLimit = playerLimit ?? branchLimit;
        if (effectiveLimit is null)
        {
            return false;
        }

        var accrued = await ComputeAccruedAsync(session, now, cancellationToken);
        if (accrued < effectiveLimit.Value)
        {
            return false;
        }

        if (session.AutoWarnedAtUtc is null)
        {
            await DispatchAsync(session, DeviceCommandTypeNames.Warn, DeviceWarnReasonNames.CreditLimit, cancellationToken);
            session.AutoWarnedAtUtc = now;
        }

        await DispatchAsync(session, DeviceCommandTypeNames.Lock, SessionLockHold.CreditLimitReason, cancellationToken);
        session.AutoLockedAtUtc = now;
        session.UpdatedAtUtc = now;
        return true;
    }

    private async Task<long> ComputeAccruedAsync(SessionEntity session, DateTimeOffset now, CancellationToken cancellationToken)
    {
        var timeCharge = await sessionBillingService.ComputeCheckoutChargeAsync(session.SessionId, now, cancellationToken);
        var accrued = timeCharge.Succeeded ? timeCharge.AmountMinorUnits : 0;

        var posTotal = await dbContext.PosSales
            .Where(sale => sale.SessionId == session.SessionId && UnpaidPosStates.Contains(sale.State))
            .SumAsync(sale => (long?)sale.TotalMinorUnits, cancellationToken) ?? 0;

        return accrued + posTotal;
    }

    private Task DispatchAsync(SessionEntity session, string type, string reason, CancellationToken cancellationToken)
    {
        var payload = new Dictionary<string, string>
        {
            ["sessionId"] = session.SessionId.ToString("D"),
            ["reason"] = reason
        };
        // Долг у лимита — повод расплатиться и играть дальше: закрытые игры гостю вернуть нечем.
        // «Время вышло» — конец оплаченного, там агент убирает ПК как обычно.
        if (type == DeviceCommandTypeNames.Lock && reason == SessionLockHold.CreditLimitReason)
        {
            payload[DeviceCommandPayloadNames.KeepSession] = "true";
        }

        return deviceCommandDispatchService.DispatchAsync(
            session.DeviceId,
            new CreateDeviceCommandRequest(Type: type, Payload: payload),
            cancellationToken);
    }
}
