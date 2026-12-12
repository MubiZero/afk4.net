using System.Text.Json;
using AFK4.Platform.Api.Data;
using AFK4.Platform.Api.Sessions;
using AFK4.Shared.Contracts.Devices;
using AFK4.Shared.Contracts.Sessions;
using Microsoft.EntityFrameworkCore;

namespace AFK4.Platform.Api.Devices;

public enum DeviceSessionReconciliationStatus
{
    Reconciled,

    /// <summary>Сессия в облаке идёт, а подписанной аренды у неё нет: отпереть ПК нечем.</summary>
    Conflict
}

public sealed record DeviceSessionReconciliationResult(
    DeviceSessionReconciliationStatus Status,
    SessionReconciliationResponse? Response = null,
    string? Error = null);

/// <summary>
/// Сверка ПК с облаком после потери связи: что ПК думает о своей сессии против того, что знает
/// сервер. Ответ говорит агенту продолжать, запереть или отпереть машину; запереть и отпереть
/// сервер ещё и отправляет командой. Подлинность ПК проверяет вызывающий.
/// </summary>
public sealed class DeviceSessionReconciliationService(
    PlatformDbContext dbContext,
    IDeviceCommandDispatchService commandDispatchService,
    TimeProvider timeProvider)
{
    public async Task<DeviceSessionReconciliationResult> ReconcileAsync(
        DeviceSessionSnapshotRequest request,
        CancellationToken cancellationToken)
    {
        var deviceId = request.DeviceId;
        var now = timeProvider.GetUtcNow();
        var cloudSession = await dbContext.Sessions
            .Where(session =>
                session.OrganizationId == request.OrganizationId &&
                session.BranchId == request.BranchId &&
                session.DeviceId == deviceId &&
                SessionStateNames.Occupying.Contains(session.State))
            .OrderByDescending(session => session.UpdatedAtUtc)
            .FirstOrDefaultAsync(cancellationToken);

        if (cloudSession is not null)
        {
            if (cloudSession.State == SessionStateNames.Ending)
            {
                return await CompleteAsync(
                    request,
                    action: SessionReconciliationActionNames.Lock,
                    reason: "cloud-session-ending",
                    cloudSession,
                    lease: null,
                    dispatchCommand: true,
                    recordedAtUtc: now,
                    cancellationToken);
            }

            var currentLease = await LoadCurrentLeaseAsync(cloudSession, cancellationToken);
            if (currentLease is not null && LocalLeaseMatches(request, cloudSession, currentLease, now))
            {
                return await CompleteAsync(
                    request,
                    action: SessionReconciliationActionNames.Continue,
                    reason: "local-lease-current",
                    cloudSession,
                    lease: null,
                    dispatchCommand: false,
                    recordedAtUtc: now,
                    cancellationToken);
            }

            // Пауза и блокировка оператора держатся, пока их не снимут: «сессия идёт, а у ПК
            // её нет» здесь не повод отпирать. Держит ПК паузу — её заново запрёт сердцебиение.
            var onPause = cloudSession.State == SessionStateNames.Paused;
            if (onPause ||
                await SessionLockHold.IsHeldAsync(dbContext, deviceId, cloudSession.SessionId, cancellationToken))
            {
                return await CompleteAsync(
                    request,
                    action: SessionReconciliationActionNames.Continue,
                    reason: onPause ? "cloud-session-paused" : "lock-held",
                    cloudSession,
                    lease: null,
                    dispatchCommand: false,
                    recordedAtUtc: now,
                    cancellationToken);
            }

            if (currentLease is null)
            {
                return new DeviceSessionReconciliationResult(
                    DeviceSessionReconciliationStatus.Conflict,
                    Error: "Active session has no current lease.");
            }

            return await CompleteAsync(
                request,
                action: SessionReconciliationActionNames.Unlock,
                reason: "cloud-session-active",
                cloudSession,
                lease: currentLease,
                dispatchCommand: true,
                recordedAtUtc: now,
                cancellationToken);
        }

        // ПК вернулся в сеть раньше, чем Панель дослала журнал: гость сидит по офлайн-аренде, которую
        // подписала Панель, а сервер такой сессии ещё не знает. Запереть значило бы выгнать оплатившего
        // (так же, как в планировщике сердцебиения). ПК запрётся сам в конце аренды. Если журнал уже дошёл и
        // сессия на сервере закончена, решает сервер: аренда на ПК тогда лишь не получила «конец».
        if (IsLiveOfflineLease(request, now)
            && !await dbContext.Sessions.AnyAsync(session => session.SessionId == request.ActiveLease!.SessionId, cancellationToken))
        {
            return Reconciled(new SessionReconciliationResponse(
                Action: SessionReconciliationActionNames.Continue,
                Reason: "local-offline-lease",
                SessionId: request.ActiveLease!.SessionId,
                Lease: null));
        }

        var localSessionId = request.ActiveSessionId ?? request.ActiveLease?.SessionId;
        if (localSessionId is not null)
        {
            var localSession = await dbContext.Sessions
                .SingleOrDefaultAsync(session => session.SessionId == localSessionId, cancellationToken);

            return await CompleteAsync(
                request,
                action: SessionReconciliationActionNames.Lock,
                reason: localSession is null ? "unknown-local-session" : "cloud-session-not-active",
                localSession,
                lease: null,
                dispatchCommand: true,
                recordedAtUtc: now,
                cancellationToken);
        }

        return Reconciled(new SessionReconciliationResponse(
            Action: SessionReconciliationActionNames.Continue,
            Reason: "no-active-session",
            SessionId: null,
            Lease: null));
    }

    private static bool IsLiveOfflineLease(DeviceSessionSnapshotRequest request, DateTimeOffset now) =>
        request.ActiveLease is { } lease
        && OfflineLeaseSigning.TryGetKeyId(lease.SignatureAlgorithm, out _)
        && lease.ExpiresAtUtc > now
        && lease.OrganizationId == request.OrganizationId
        && lease.BranchId == request.BranchId
        && lease.DeviceId == request.DeviceId
        && string.Equals(lease.State, SessionStateNames.Active, StringComparison.Ordinal);

    private static DeviceSessionReconciliationResult Reconciled(SessionReconciliationResponse response) =>
        new(DeviceSessionReconciliationStatus.Reconciled, response);

    private async Task<DeviceSessionReconciliationResult> CompleteAsync(
        DeviceSessionSnapshotRequest request,
        string action,
        string reason,
        SessionEntity? session,
        SessionLeaseDto? lease,
        bool dispatchCommand,
        DateTimeOffset recordedAtUtc,
        CancellationToken cancellationToken)
    {
        var sessionId = session?.SessionId ?? request.ActiveSessionId ?? request.ActiveLease?.SessionId;

        var shouldDispatchCommand = dispatchCommand &&
            (action != SessionReconciliationActionNames.Lock ||
                sessionId is null ||
                !await HasInFlightOrAcceptedLockCommandAsync(request.DeviceId, sessionId.Value, cancellationToken));

        if (shouldDispatchCommand)
        {
            var payload = CreateCommandPayload(action, reason, sessionId, lease);
            await commandDispatchService.DispatchAsync(
                request.DeviceId,
                new CreateDeviceCommandRequest(action, payload),
                cancellationToken);
        }

        if (session is not null)
        {
            dbContext.SessionEvents.Add(new SessionEventEntity
            {
                SessionEventId = Guid.NewGuid(),
                SessionId = session.SessionId,
                OrganizationId = session.OrganizationId,
                BranchId = session.BranchId,
                EventType = "device-reconciled",
                ActorStaffUserId = null,
                DeviceId = request.DeviceId,
                CreatedAtUtc = recordedAtUtc,
                DetailsJson = JsonSerializer.Serialize(new
                {
                    action,
                    reason,
                    request.ActiveSessionId,
                    request.ObservedAtUtc,
                    request.PendingLocalEventCount
                })
            });
            await dbContext.SaveChangesAsync(cancellationToken);
        }

        return Reconciled(new SessionReconciliationResponse(
            Action: action,
            Reason: reason,
            SessionId: sessionId,
            Lease: lease));
    }

    private async Task<bool> HasInFlightOrAcceptedLockCommandAsync(
        Guid deviceId,
        Guid sessionId,
        CancellationToken cancellationToken)
    {
        var commands = await dbContext.DeviceCommands
            .AsNoTracking()
            .Where(command =>
                command.DeviceId == deviceId &&
                command.Type == DeviceCommandTypeNames.Lock &&
                (command.Status == DeviceCommandStatusNames.Pending ||
                    command.Status == DeviceCommandStatusNames.Accepted ||
                    command.Status == DeviceCommandStatusNames.Completed))
            .Select(command => command.PayloadJson)
            .ToListAsync(cancellationToken);

        return commands.Any(payloadJson => TryReadCommandSessionId(payloadJson) == sessionId);
    }

    private static Guid? TryReadCommandSessionId(string payloadJson)
    {
        try
        {
            using var document = JsonDocument.Parse(payloadJson);
            return document.RootElement.TryGetProperty("sessionId", out var sessionIdElement) &&
                sessionIdElement.ValueKind == JsonValueKind.String &&
                Guid.TryParse(sessionIdElement.GetString(), out var sessionId)
                    ? sessionId
                    : null;
        }
        catch (JsonException)
        {
            return null;
        }
    }

    private static Dictionary<string, string> CreateCommandPayload(
        string action,
        string reason,
        Guid? sessionId,
        SessionLeaseDto? lease)
    {
        var payload = new Dictionary<string, string>
        {
            ["reason"] = reason
        };

        if (sessionId is not null)
        {
            payload["sessionId"] = sessionId.Value.ToString("D");
        }

        if (action == SessionReconciliationActionNames.Unlock && lease is not null)
        {
            payload["sessionLease"] = JsonSerializer.Serialize(lease, JsonSerializerOptions.Web);
        }

        return payload;
    }

    private static bool LocalLeaseMatches(
        DeviceSessionSnapshotRequest request,
        SessionEntity cloudSession,
        SessionLeaseDto currentLease,
        DateTimeOffset now)
    {
        var localLease = request.ActiveLease;

        return localLease is not null &&
            request.ActiveSessionId == cloudSession.SessionId &&
            localLease.SessionId == cloudSession.SessionId &&
            localLease.OrganizationId == cloudSession.OrganizationId &&
            localLease.BranchId == cloudSession.BranchId &&
            localLease.DeviceId == cloudSession.DeviceId &&
            localLease.SeatId == cloudSession.SeatId &&
            localLease.Sequence == currentLease.Sequence &&
            string.Equals(localLease.Signature, currentLease.Signature, StringComparison.Ordinal) &&
            localLease.ExpiresAtUtc > now;
    }

    private async Task<SessionLeaseDto?> LoadCurrentLeaseAsync(
        SessionEntity session,
        CancellationToken cancellationToken)
    {
        var leaseEntity = session.CurrentLeaseId is null
            ? await dbContext.SessionLeases
                .Where(lease => lease.SessionId == session.SessionId)
                .OrderByDescending(lease => lease.Sequence)
                .FirstOrDefaultAsync(cancellationToken)
            : await dbContext.SessionLeases
                .SingleOrDefaultAsync(lease => lease.SessionLeaseId == session.CurrentLeaseId, cancellationToken);

        if (leaseEntity is null)
        {
            return null;
        }

        var lease = JsonSerializer.Deserialize<SessionLeaseDto>(
            leaseEntity.PayloadJson,
            JsonSerializerOptions.Web);

        return lease ?? new SessionLeaseDto(
            SessionId: leaseEntity.SessionId,
            OrganizationId: leaseEntity.OrganizationId,
            BranchId: leaseEntity.BranchId,
            SeatId: leaseEntity.SeatId,
            DeviceId: leaseEntity.DeviceId,
            State: leaseEntity.State,
            Sequence: leaseEntity.Sequence,
            IssuedAtUtc: leaseEntity.IssuedAtUtc,
            ExpiresAtUtc: leaseEntity.ExpiresAtUtc,
            SignatureAlgorithm: leaseEntity.SignatureAlgorithm,
            Signature: leaseEntity.Signature);
    }
}
