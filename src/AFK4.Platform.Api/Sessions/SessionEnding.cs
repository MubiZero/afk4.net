using System.Text.Json;
using AFK4.Platform.Api.Data;
using AFK4.Platform.Api.Devices;
using AFK4.Shared.Contracts.Sessions;

namespace AFK4.Platform.Api.Sessions;

/// <summary>
/// Переход «заканчивается» → «закончена»: место освобождается. Приходит двумя путями — ПК подтвердил
/// блокировку, или он не ответил вовремя и ждать его больше незачем.
/// </summary>
internal static class SessionEnding
{
    public static async Task CompleteAsync(
        PlatformDbContext dbContext,
        SessionEntity session,
        DateTimeOffset endedAtUtc,
        object details,
        CancellationToken cancellationToken)
    {
        session.State = SessionStateNames.Ended;
        session.EndedAtUtc = endedAtUtc;
        session.CurrentLeaseId = null;
        session.UpdatedAtUtc = endedAtUtc;
        await DeviceAssistance.ClearOnSessionEndAsync(dbContext, session.DeviceId, cancellationToken);
        dbContext.SessionEvents.Add(new SessionEventEntity
        {
            SessionEventId = Guid.NewGuid(),
            SessionId = session.SessionId,
            OrganizationId = session.OrganizationId,
            BranchId = session.BranchId,
            EventType = "session-ended",
            ActorStaffUserId = null,
            DeviceId = session.DeviceId,
            CreatedAtUtc = endedAtUtc,
            DetailsJson = JsonSerializer.Serialize(details, JsonSerializerOptions.Web)
        });
    }
}
