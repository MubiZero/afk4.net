using AFK4.Platform.Api.Data;
using AFK4.Shared.Contracts.Reservations;
using Microsoft.EntityFrameworkCore;

namespace AFK4.Platform.Api.Reservations;

/// <summary>
/// Кому обещано место прямо сейчас — для посадки и продления. Самообслуживание чужую бронь не
/// занимает, а свою использует: деньги, придержанные под неё, идут в оплату игры.
/// </summary>
internal static class SeatClaims
{
    /// <summary>За сколько до начала пришедший игрок уже садится «по своей брони».</summary>
    private static readonly TimeSpan OwnArrivalLead = TimeSpan.FromHours(1);

    /// <summary>Ближайшая чужая бронь этого места, которая ещё не кончилась и не стала сессией.</summary>
    public static Task<ReservationEntity?> NextForeignAsync(
        PlatformDbContext dbContext,
        Guid organizationId,
        Guid branchId,
        Guid seatId,
        Guid? playerAccountId,
        DateTimeOffset now,
        CancellationToken cancellationToken) =>
        dbContext.Reservations
            .AsNoTracking()
            .Where(reservation => reservation.OrganizationId == organizationId &&
                reservation.BranchId == branchId &&
                reservation.SeatId == seatId &&
                (reservation.State == ReservationStateNames.Confirmed ||
                 reservation.State == ReservationStateNames.Seated) &&
                reservation.StartedSessionId == null &&
                reservation.EndsAtUtc > now &&
                (playerAccountId == null || reservation.PlayerAccountId != playerAccountId))
            .OrderBy(reservation => reservation.StartsAtUtc)
            .FirstOrDefaultAsync(cancellationToken);

    /// <summary>
    /// Своя бронь в этом клубе, по которой игрок сейчас и пришёл: уже идёт, начинается в пределах часа
    /// или раньше, чем кончится выбранное время. Бронь на это же место главнее остальных. Заявка без
    /// ответа тоже годится: под неё уже придержаны деньги.
    /// </summary>
    public static Task<ReservationEntity?> OwnAsync(
        PlatformDbContext dbContext,
        Guid organizationId,
        Guid branchId,
        Guid playerAccountId,
        Guid seatId,
        int durationMinutes,
        DateTimeOffset now,
        CancellationToken cancellationToken)
    {
        var lead = TimeSpan.FromMinutes(Math.Max(durationMinutes, (int)OwnArrivalLead.TotalMinutes));
        var startsBefore = now.Add(lead);
        return dbContext.Reservations
            .Where(reservation => reservation.OrganizationId == organizationId &&
                reservation.BranchId == branchId &&
                reservation.PlayerAccountId == playerAccountId &&
                (reservation.State == ReservationStateNames.Confirmed ||
                 reservation.State == ReservationStateNames.Seated ||
                 reservation.State == ReservationStateNames.Pending) &&
                reservation.StartedSessionId == null &&
                reservation.EndsAtUtc > now &&
                reservation.StartsAtUtc <= startsBefore)
            .OrderByDescending(reservation => reservation.SeatId == seatId)
            .ThenBy(reservation => reservation.StartsAtUtc)
            .FirstOrDefaultAsync(cancellationToken);
    }
}
