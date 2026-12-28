using System.Text.Json;
using AFK4.Platform.Api.Data;
using AFK4.Platform.Api.Devices;
using AFK4.Shared.Contracts.Devices;
using AFK4.Shared.Contracts.Sessions;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Options;

namespace AFK4.Platform.Api.Sessions;

public sealed class EfHeartbeatSessionCommandPlanner(
    PlatformDbContext dbContext,
    ISessionLeaseSigner leaseSigner,
    IOptions<SessionLeaseOptions> leaseOptions,
    TimeProvider timeProvider) : IHeartbeatSessionCommandPlanner
{
    private const string HeartbeatLeaseEventType = "session-lease-refreshed-by-heartbeat";
    private const string SessionEndedEventType = "session-ended";
    private static readonly string[] SessionCommandTypes =
    [
        DeviceCommandTypeNames.Lock,
        DeviceCommandTypeNames.Unlock,
        DeviceCommandTypeNames.RefreshSessionLease
    ];
    private static readonly string[] InFlightOrAcceptedLockStatuses =
    [
        DeviceCommandStatusNames.Pending,
        DeviceCommandStatusNames.Accepted,
        DeviceCommandStatusNames.Completed
    ];

    public async Task<IReadOnlyList<HeartbeatSessionCommandPlan>> PlanAsync(
        Guid deviceId,
        DeviceHeartbeatRequest heartbeat,
        CancellationToken cancellationToken)
    {
        var session = await dbContext.Sessions
            .Where(candidate =>
                candidate.OrganizationId == heartbeat.OrganizationId &&
                candidate.BranchId == heartbeat.BranchId &&
                candidate.DeviceId == deviceId &&
                SessionStateNames.Occupying.Contains(candidate.State))
            .OrderByDescending(candidate => candidate.UpdatedAtUtc)
            .ThenByDescending(candidate => candidate.RequestedAtUtc)
            .FirstOrDefaultAsync(cancellationToken);

        if (session is null)
        {
            // Сессию открыла Панель без интернета офлайн-арендой, и сервер её ещё не знает: запереть
            // такой ПК значило бы выгнать гостя, едва связь вернулась. Агент запрётся сам в конце
            // аренды, а журнал кассы Панель досылает отдельно.
            if (heartbeat.ActiveSessionLeaseOffline == true
                && heartbeat.ActiveSessionLeaseExpiresAtUtc is { } offlineLeaseEnd
                && offlineLeaseEnd > timeProvider.GetUtcNow())
            {
                return [];
            }

            return heartbeat.ActiveSessionId is null
                ? []
                : await PlanLockAsync(
                    deviceId,
                    heartbeat.ActiveSessionId.Value,
                    "heartbeat-session-missing",
                    cancellationToken);
        }

        if (session.State == SessionStateNames.Ending)
        {
            if (await TryFinalizeEndingSessionFromAcceptedLockAsync(session, cancellationToken))
            {
                return [];
            }

            return await PlanLockAsync(
                deviceId,
                session.SessionId,
                "heartbeat-session-ending",
                cancellationToken);
        }

        var now = timeProvider.GetUtcNow();
        // Оплаченное время вышло, а обход истечения сессию ещё не закрыл (он ходит раз в несколько
        // секунд). Агент к этому моменту уже заперся по своей аренде, и «потерянный unlock» здесь
        // ложный: новая аренда отдала бы ПК ещё на окно офлайна бесплатно. Закроет и запрёт обход.
        if (session.State == SessionStateNames.Active && session.EndsAtUtc is { } paidEnd && paidEnd <= now)
        {
            return [];
        }

        if (await HasPendingSessionCommandAsync(deviceId, session.SessionId, cancellationToken))
        {
            return [];
        }

        var hasMatchingLocalSession = heartbeat.ActiveSessionId == session.SessionId;
        if (session.State == SessionStateNames.Paused)
        {
            // На паузе у ПК локальной сессии быть не должно: «нет сессии» здесь норма, а не повод
            // продолжать. Держит её ПК — запираем (потерянный или опоздавший lock паузы).
            return hasMatchingLocalSession
                ? [LockPlan(deviceId, session.SessionId, "heartbeat-session-paused", keepSession: true)]
                : [];
        }

        if (!hasMatchingLocalSession)
        {
            // Запертый намеренно ПК не открываем: lock оператора или автозащиты держится до unlock.
            if (await SessionLockHold.IsHeldAsync(dbContext, deviceId, session.SessionId, cancellationToken))
            {
                return [];
            }

            var lease = await IssueNextLeaseAsync(
                session,
                now,
                "heartbeat-session-continue",
                cancellationToken);

            return
            [
                new HeartbeatSessionCommandPlan(
                    deviceId,
                    new CreateDeviceCommandRequest(
                        DeviceCommandTypeNames.Unlock,
                        LeasePayload(session.SessionId, lease, "heartbeat-session-continue")))
            ];
        }

        var latestLeaseSequence = await LoadLatestLeaseSequenceAsync(session.SessionId, cancellationToken);
        // Аренда, уже дотянувшаяся до конца оплаченного времени, не устаревает: обновлять её
        // каждые десять минут значило бы писать новую строку на каждое сердцебиение у самого конца.
        var paidEndUtc = GraceLeasePolicy.PaidEnd(session.State, session.EndsAtUtc, now);
        var leaseIsNearExpiry = heartbeat.ActiveSessionLeaseExpiresAtUtc is not { } leaseExpiresAtUtc ||
            (leaseExpiresAtUtc <= now.Add(SessionLeaseLimits.RefreshThreshold) && (paidEndUtc is null || leaseExpiresAtUtc < paidEndUtc));
        var leaseIsMissingOrStale = latestLeaseSequence == 0 ||
            heartbeat.ActiveSessionLeaseSequence is null ||
            heartbeat.ActiveSessionLeaseSequence.Value < latestLeaseSequence;

        if (!leaseIsNearExpiry && !leaseIsMissingOrStale)
        {
            return [];
        }

        var refreshedLease = await IssueNextLeaseAsync(
            session,
            now,
            "heartbeat-lease-refresh",
            cancellationToken);

        return
        [
            new HeartbeatSessionCommandPlan(
                deviceId,
                new CreateDeviceCommandRequest(
                    DeviceCommandTypeNames.RefreshSessionLease,
                    LeasePayload(session.SessionId, refreshedLease, "heartbeat-lease-refresh")))
        ];
    }

    public async Task<IReadOnlyDictionary<string, string>> WithSessionLeaseAsync(
        Guid deviceId,
        IReadOnlyDictionary<string, string> payload,
        CancellationToken cancellationToken)
    {
        if (payload.ContainsKey("sessionLease"))
        {
            return payload;
        }

        var session = await dbContext.Sessions
            .Where(candidate => candidate.DeviceId == deviceId && candidate.State == SessionStateNames.Active)
            .OrderByDescending(candidate => candidate.UpdatedAtUtc)
            .FirstOrDefaultAsync(cancellationToken);
        if (session is null)
        {
            return payload;
        }

        var lease = await IssueNextLeaseAsync(session, timeProvider.GetUtcNow(), "operator-unlock", cancellationToken);

        return new Dictionary<string, string>(payload)
        {
            ["sessionId"] = session.SessionId.ToString("D"),
            ["sessionLease"] = JsonSerializer.Serialize(lease, JsonSerializerOptions.Web)
        };
    }

    private async Task<IReadOnlyList<HeartbeatSessionCommandPlan>> PlanLockAsync(
        Guid deviceId,
        Guid sessionId,
        string reason,
        CancellationToken cancellationToken)
    {
        if (await HasInFlightOrAcceptedLockCommandAsync(deviceId, sessionId, cancellationToken))
        {
            return [];
        }

        return [LockPlan(deviceId, sessionId, reason)];
    }

    private static HeartbeatSessionCommandPlan LockPlan(Guid deviceId, Guid sessionId, string reason, bool keepSession = false)
    {
        var payload = new Dictionary<string, string>
        {
            ["sessionId"] = sessionId.ToString("D"),
            ["reason"] = reason
        };
        if (keepSession)
        {
            payload[DeviceCommandPayloadNames.KeepSession] = "true";
        }

        return new(deviceId, new CreateDeviceCommandRequest(DeviceCommandTypeNames.Lock, payload));
    }

    private async Task<bool> HasPendingSessionCommandAsync(
        Guid deviceId,
        Guid sessionId,
        CancellationToken cancellationToken)
    {
        var commands = await dbContext.DeviceCommands
            .AsNoTracking()
            .Where(command =>
                command.DeviceId == deviceId &&
                command.Status == DeviceCommandStatusNames.Pending &&
                SessionCommandTypes.Contains(command.Type))
            .Select(command => command.PayloadJson)
            .ToListAsync(cancellationToken);

        return commands.Any(payloadJson => TryReadSessionId(payloadJson) == sessionId);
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
                InFlightOrAcceptedLockStatuses.Contains(command.Status))
            .Select(command => command.PayloadJson)
            .ToListAsync(cancellationToken);

        return commands.Any(payloadJson => TryReadSessionId(payloadJson) == sessionId);
    }

    private async Task<bool> TryFinalizeEndingSessionFromAcceptedLockAsync(
        SessionEntity session,
        CancellationToken cancellationToken)
    {
        var acceptedLockCommands = await dbContext.DeviceCommands
            .AsNoTracking()
            .Where(command =>
                command.DeviceId == session.DeviceId &&
                command.Type == DeviceCommandTypeNames.Lock &&
                DeviceCommandStatusNames.AcceptedOrCompleted.Contains(command.Status))
            .OrderByDescending(command => command.UpdatedAtUtc)
            .ToListAsync(cancellationToken);

        var acceptedLockCommand = acceptedLockCommands.FirstOrDefault(
            command => TryReadSessionId(command.PayloadJson) == session.SessionId);
        if (acceptedLockCommand is null)
        {
            return false;
        }

        var endedAtUtc = acceptedLockCommand.UpdatedAtUtc == default
            ? timeProvider.GetUtcNow()
            : acceptedLockCommand.UpdatedAtUtc;
        session.State = SessionStateNames.Ended;
        session.EndedAtUtc = endedAtUtc;
        session.CurrentLeaseId = null;
        session.UpdatedAtUtc = endedAtUtc;
        await DeviceAssistance.ClearOnSessionEndAsync(dbContext, session.DeviceId, cancellationToken);

        var hasSessionEndedEvent = await dbContext.SessionEvents.AnyAsync(
            sessionEvent =>
                sessionEvent.SessionId == session.SessionId &&
                sessionEvent.EventType == SessionEndedEventType,
            cancellationToken);
        if (!hasSessionEndedEvent)
        {
            dbContext.SessionEvents.Add(new SessionEventEntity
            {
                SessionEventId = Guid.NewGuid(),
                SessionId = session.SessionId,
                OrganizationId = session.OrganizationId,
                BranchId = session.BranchId,
                EventType = SessionEndedEventType,
                ActorStaffUserId = null,
                DeviceId = session.DeviceId,
                CreatedAtUtc = endedAtUtc,
                DetailsJson = JsonSerializer.Serialize(new
                {
                    reason = "heartbeat-lock-result",
                    acceptedLockCommand.CommandId,
                    acceptedLockCommand.Status,
                    acceptedLockCommand.Message
                }, JsonSerializerOptions.Web)
            });
        }

        await dbContext.SaveChangesAsync(cancellationToken);

        return true;
    }

    private static Guid? TryReadSessionId(string payloadJson)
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

    private async Task<int> LoadLatestLeaseSequenceAsync(
        Guid sessionId,
        CancellationToken cancellationToken)
    {
        return await dbContext.SessionLeases
            .Where(lease => lease.SessionId == sessionId)
            .Select(lease => (int?)lease.Sequence)
            .MaxAsync(cancellationToken) ?? 0;
    }

    private async Task<SessionLeaseDto> IssueNextLeaseAsync(
        SessionEntity session,
        DateTimeOffset now,
        string reason,
        CancellationToken cancellationToken)
    {
        var previousSequence = await LoadLatestLeaseSequenceAsync(session.SessionId, cancellationToken);
        var effectiveGraceMinutes = await GraceLeasePolicy.ResolveForBranchAsync(
            dbContext, session.BranchId, leaseOptions.Value, cancellationToken);
        var lease = leaseSigner.Sign(
            session.SessionId,
            session.OrganizationId,
            session.BranchId,
            session.SeatId,
            session.DeviceId,
            session.State,
            previousSequence + 1,
            now,
            GraceLeasePolicy.ExpiresAt(session.State, session.EndsAtUtc, now, effectiveGraceMinutes));
        var leaseEntity = CreateLeaseEntity(lease);

        session.CurrentLeaseId = leaseEntity.SessionLeaseId;
        session.UpdatedAtUtc = now;
        dbContext.SessionLeases.Add(leaseEntity);
        dbContext.SessionEvents.Add(new SessionEventEntity
        {
            SessionEventId = Guid.NewGuid(),
            SessionId = session.SessionId,
            OrganizationId = session.OrganizationId,
            BranchId = session.BranchId,
            EventType = HeartbeatLeaseEventType,
            ActorStaffUserId = null,
            DeviceId = session.DeviceId,
            DetailsJson = JsonSerializer.Serialize(new
            {
                reason,
                lease.Sequence,
                lease.ExpiresAtUtc
            }, JsonSerializerOptions.Web),
            CreatedAtUtc = now
        });
        await dbContext.SaveChangesAsync(cancellationToken);

        return lease;
    }

    private static SessionLeaseEntity CreateLeaseEntity(SessionLeaseDto lease)
    {
        return new SessionLeaseEntity
        {
            SessionLeaseId = Guid.NewGuid(),
            SessionId = lease.SessionId,
            OrganizationId = lease.OrganizationId,
            BranchId = lease.BranchId,
            SeatId = lease.SeatId,
            DeviceId = lease.DeviceId,
            State = lease.State,
            Sequence = lease.Sequence,
            IssuedAtUtc = lease.IssuedAtUtc,
            ExpiresAtUtc = lease.ExpiresAtUtc,
            SignatureAlgorithm = lease.SignatureAlgorithm,
            Signature = lease.Signature,
            PayloadJson = JsonSerializer.Serialize(lease, JsonSerializerOptions.Web),
            RevokedAtUtc = null
        };
    }

    private static Dictionary<string, string> LeasePayload(
        Guid sessionId,
        SessionLeaseDto lease,
        string reason)
    {
        return new Dictionary<string, string>
        {
            ["sessionId"] = sessionId.ToString("D"),
            ["sessionLease"] = JsonSerializer.Serialize(lease, JsonSerializerOptions.Web),
            ["reason"] = reason
        };
    }
}
