using AFK4.Platform.Api.Data;
using AFK4.Platform.Api.Identity;
using AFK4.Shared.Contracts.Devices;
using AFK4.Shared.Contracts.Sessions;
using Microsoft.EntityFrameworkCore;
using static AFK4.Platform.Api.Endpoints.EndpointHelpers;

namespace AFK4.Platform.Api.Devices;

public enum DeviceSeatAssignmentStatus
{
    Assigned,
    BadRequest,
    NotFound,
    Conflict
}

public sealed record DeviceSeatAssignmentResult(
    DeviceSeatAssignmentStatus Status,
    DeviceSeatAssignmentDto? Assignment = null,
    string? Error = null);

/// <summary>
/// Посадить ПК на место зала. У места и у машины одновременно бывает только одна живая привязка:
/// прежние отцепляются. Право сотрудника проверяет вызывающий.
/// </summary>
public sealed class DeviceSeatAssignmentService(
    PlatformDbContext dbContext,
    EfDeviceBoundPlayerTokens deviceTokens,
    TimeProvider timeProvider)
{
    public async Task<DeviceSeatAssignmentResult> AssignAsync(
        DeviceEntity device,
        Guid seatId,
        CancellationToken cancellationToken)
    {
        var organizationId = device.OrganizationId;
        var branchId = device.BranchId;
        var deviceId = device.DeviceId;

        if (seatId == Guid.Empty)
        {
            return new DeviceSeatAssignmentResult(DeviceSeatAssignmentStatus.BadRequest, Error: "SeatId is required.");
        }

        var seatExists = await dbContext.Seats
            .AnyAsync(
                candidate =>
                    candidate.SeatId == seatId &&
                    candidate.OrganizationId == organizationId &&
                    candidate.BranchId == branchId,
                cancellationToken);

        if (!seatExists)
        {
            return new DeviceSeatAssignmentResult(DeviceSeatAssignmentStatus.NotFound);
        }

        var hasActiveSession = await dbContext.Sessions
            .AsNoTracking()
            .AnyAsync(
                candidate =>
                    candidate.OrganizationId == organizationId &&
                    candidate.BranchId == branchId &&
                    (candidate.SeatId == seatId || candidate.DeviceId == deviceId) &&
                    (candidate.State == SessionStateNames.Active ||
                     candidate.State == SessionStateNames.Paused ||
                     candidate.State == SessionStateNames.Ending),
                cancellationToken);

        if (hasActiveSession)
        {
            return new DeviceSeatAssignmentResult(
                DeviceSeatAssignmentStatus.Conflict,
                Error: "Seat or device has an active, paused, or ending session.");
        }

        var now = timeProvider.GetUtcNow();
        var activeAssignments = await dbContext.DeviceSeatAssignments
            .Where(
                candidate =>
                    candidate.OrganizationId == organizationId &&
                    candidate.BranchId == branchId &&
                    candidate.DetachedAtUtc == null &&
                    (candidate.SeatId == seatId || candidate.DeviceId == deviceId))
            .OrderByDescending(candidate => candidate.AttachedAtUtc)
            .ThenByDescending(candidate => candidate.DeviceSeatAssignmentId)
            .ToListAsync(cancellationToken);

        var currentAssignment = activeAssignments.FirstOrDefault(
            candidate => candidate.SeatId == seatId && candidate.DeviceId == deviceId);

        if (currentAssignment is not null)
        {
            foreach (var assignment in activeAssignments.Where(candidate => candidate.DeviceSeatAssignmentId != currentAssignment.DeviceSeatAssignmentId))
            {
                assignment.DetachedAtUtc = now;
            }
        }
        else
        {
            foreach (var assignment in activeAssignments)
            {
                assignment.DetachedAtUtc = now;
            }

            currentAssignment = new DeviceSeatAssignmentEntity
            {
                DeviceSeatAssignmentId = Guid.NewGuid(),
                OrganizationId = organizationId,
                BranchId = branchId,
                SeatId = seatId,
                DeviceId = deviceId,
                AttachedAtUtc = now
            };
            dbContext.DeviceSeatAssignments.Add(currentAssignment);
        }

        // Машина переехала на другое место (или место отдали другой машине): вход игрока,
        // сделанный у прежнего места, к новому не переезжает.
        var movedDeviceIds = activeAssignments
            .Where(assignment => assignment.DetachedAtUtc == now)
            .Select(assignment => assignment.DeviceId)
            .Append(currentAssignment.AttachedAtUtc == now ? deviceId : Guid.Empty)
            .Where(candidate => candidate != Guid.Empty)
            .Distinct();
        foreach (var movedDeviceId in movedDeviceIds)
        {
            await deviceTokens.RevokeForDeviceAsync(movedDeviceId, cancellationToken);
        }

        await dbContext.SaveChangesAsync(cancellationToken);

        return new DeviceSeatAssignmentResult(
            DeviceSeatAssignmentStatus.Assigned,
            ToDeviceSeatAssignmentDto(currentAssignment));
    }
}
