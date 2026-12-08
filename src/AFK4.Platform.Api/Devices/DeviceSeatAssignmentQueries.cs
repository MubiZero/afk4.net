using AFK4.Platform.Api.Data;
using AFK4.Shared.Contracts.Install;
using Microsoft.EntityFrameworkCore;

namespace AFK4.Platform.Api.Devices;

public static class DeviceSeatAssignmentQueries
{
    /// <summary>Действующие привязки ПК к месту: ещё не отвязанные.</summary>
    public static IQueryable<DeviceSeatAssignmentEntity> Active(this IQueryable<DeviceSeatAssignmentEntity> assignments) =>
        assignments.Where(assignment => assignment.DetachedAtUtc == null);

    /// <summary>
    /// Игровые ПК, на которых можно сидеть и которые можно бронировать: одобрены и с киоском.
    /// ПК без киоска — не игровое место ни для игрока, ни для брони.
    /// </summary>
    public static IQueryable<DeviceEntity> Bookable(this IQueryable<DeviceEntity> devices) =>
        devices.Where(device =>
            device.EnrollmentState == DeviceEnrollmentStateNames.Approved &&
            device.Role == DeviceRoleNames.GamingPc &&
            device.KioskAbsentSinceUtc == null);

    /// <summary>Действующая привязка к месту, ПК которой одобрен в этом же филиале; свежая привязка первой.</summary>
    public static IQueryable<DeviceSeatAssignmentEntity> ApprovedOnSeat(
        PlatformDbContext dbContext, Guid organizationId, Guid branchId, Guid seatId) =>
        from assignment in dbContext.DeviceSeatAssignments.AsNoTracking().Active()
        join device in dbContext.Devices.AsNoTracking() on assignment.DeviceId equals device.DeviceId
        where assignment.OrganizationId == organizationId &&
            assignment.BranchId == branchId &&
            assignment.SeatId == seatId &&
            device.OrganizationId == organizationId &&
            device.BranchId == branchId &&
            device.EnrollmentState == DeviceEnrollmentStateNames.Approved
        orderby assignment.AttachedAtUtc descending
        select assignment;
}
