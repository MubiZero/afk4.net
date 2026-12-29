using AFK4.Shared.Contracts.Devices;
using AFK4.Shared.Contracts.Install;
using AFK4.Platform.Api.Data;
using AFK4.Platform.Api.Devices;
using AFK4.Platform.Api.Diagnostics;
using AFK4.Platform.Api.Endpoints;
using AFK4.Platform.Api.Platform.Analytics;
using AFK4.Platform.Api.Shifts;
using AFK4.Shared.Contracts.Billing;
using AFK4.Shared.Contracts.Dashboard;
using AFK4.Shared.Contracts.Pos;
using AFK4.Shared.Contracts.Reservations;
using AFK4.Shared.Contracts.Sessions;
using AFK4.Shared.Contracts.Shifts;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Options;
using static AFK4.Platform.Api.Endpoints.EndpointHelpers;

namespace AFK4.Platform.Api.Dashboard;

public sealed class EfOperatorDashboardService(
    PlatformDbContext dbContext,
    TimeProvider timeProvider,
    IOptions<BranchDiagnosticsOptions> diagnosticsOptions)
{
    private const int DefaultLimit = 8;
    private const int MaxLimit = 20;

    public async Task<OperatorDashboardSummaryDto> GetSummaryAsync(
        Guid organizationId,
        Guid branchId,
        DashboardSummaryQuery query,
        CancellationToken cancellationToken)
    {
        var generatedAtUtc = timeProvider.GetUtcNow();
        var (fromUtc, toUtc) = NormalizeRange(query.FromUtc, query.ToUtc, generatedAtUtc);
        var limit = NormalizeLimit(query.Limit);

        var currentShift = await dbContext.Shifts
            .AsNoTracking()
            .Where(shift =>
                shift.OrganizationId == organizationId &&
                shift.BranchId == branchId &&
                shift.State == ShiftStateNames.Open)
            .OrderByDescending(shift => shift.OpenedAtUtc)
            .FirstOrDefaultAsync(cancellationToken);
        var seats = await dbContext.Seats
            .AsNoTracking()
            .Where(seat => seat.OrganizationId == organizationId && seat.BranchId == branchId)
            .ToListAsync(cancellationToken);
        var devices = await dbContext.Devices
            .AsNoTracking()
            .Where(device => device.OrganizationId == organizationId && device.BranchId == branchId
                && device.Role != DeviceRoleNames.Console)
            .ToListAsync(cancellationToken);
        var deviceIds = devices.Select(device => device.DeviceId).ToHashSet();
        // Только идущие: история сессий дашборду не нужна, а за год её сотни тысяч.
        var branchSessions = dbContext.Sessions
            .AsNoTracking()
            .Where(session => session.OrganizationId == organizationId && session.BranchId == branchId);
        var sessions = await branchSessions
            .Where(session => SessionStateNames.Occupying.Contains(session.State))
            .ToListAsync(cancellationToken);
        var recentPayments = await dbContext.Payments
            .AsNoTracking()
            .Where(payment =>
                payment.OrganizationId == organizationId &&
                payment.BranchId == branchId &&
                payment.CreatedAtUtc >= fromUtc &&
                payment.CreatedAtUtc <= toUtc)
            .OrderByDescending(payment => payment.CreatedAtUtc)
            .ThenByDescending(payment => payment.PaymentId)
            .Take(limit)
            .ToListAsync(cancellationToken);
        var ledgerEntries = await dbContext.LedgerEntries
            .AsNoTracking()
            .Where(entry =>
                entry.OrganizationId == organizationId &&
                entry.BranchId == branchId &&
                entry.CreatedAtUtc >= fromUtc &&
                entry.CreatedAtUtc <= toUtc)
            .RevenueTotalsAsync(dbContext.LedgerEntries, cancellationToken);
        // Очередь «требует внимания» — про сегодняшнее: неудача месячной давности уже никого не ждёт,
        // а команды копятся с первого дня клуба.
        var commandsSince = (fromUtc < generatedAtUtc ? fromUtc : generatedAtUtc).AddHours(-24);
        string[] attentionStatuses = [DeviceCommandStatusNames.Pending, DeviceCommandStatusNames.Failed, DeviceCommandStatusNames.Rejected];
        IReadOnlyList<DeviceCommandEntity> commands = deviceIds.Count == 0
            ? []
            : await dbContext.DeviceCommands
                .AsNoTracking()
                .Where(command => deviceIds.Contains(command.DeviceId) &&
                    command.UpdatedAtUtc >= commandsSince &&
                    attentionStatuses.Contains(command.Status))
                .OrderByDescending(command => command.UpdatedAtUtc)
                .ThenByDescending(command => command.CreatedAtUtc)
                .ToListAsync(cancellationToken);
        IReadOnlyList<DeviceSeatAssignmentEntity> assignments = deviceIds.Count == 0
            ? []
            : await dbContext.DeviceSeatAssignments
                .AsNoTracking()
                .Active()
                .Where(assignment =>
                    assignment.OrganizationId == organizationId &&
                    assignment.BranchId == branchId &&
                    deviceIds.Contains(assignment.DeviceId))
                .ToListAsync(cancellationToken);
        var activeReservations = await dbContext.Reservations
            .AsNoTracking()
            .Where(reservation =>
                reservation.OrganizationId == organizationId &&
                reservation.BranchId == branchId &&
                reservation.StartsAtUtc <= toUtc &&
                reservation.EndsAtUtc >= fromUtc &&
                (reservation.State == ReservationStateNames.Pending ||
                    reservation.State == ReservationStateNames.Confirmed))
            .ToListAsync(cancellationToken);

        // Гость на паузе тоже играет: он занимает ПК, и на карте его сессия посчитана.
        var activeSessionCount = sessions.Count(session => !IsState(session.State, SessionStateNames.Ending));
        var endingSessionCount = sessions.Count(session => IsState(session.State, SessionStateNames.Ending));
        var sessionStarts = await branchSessions.CountAsync(session =>
            session.StartedAtUtc >= fromUtc &&
            session.StartedAtUtc <= toUtc,
            cancellationToken);
        var totalSeats = seats.Count;
        // «На связи» — это свежее сердцебиение, а не залипший флаг в базе: иначе сводка считала
        // живыми машины, которые выключили неделю назад.
        var onlineWindow = DeviceOnlineWindow.At(timeProvider.GetUtcNow(), diagnosticsOptions);
        var onlineDevices = devices.Count(device => DeviceLiveness.IsOnline(device, onlineWindow));
        var offlineDevices = devices.Count - onlineDevices;
        var pendingCommands = commands.Count(command => IsStatus(command.Status, DeviceCommandStatusNames.Pending));
        var failedCommands = commands.Count(command => IsStatus(command.Status, DeviceCommandStatusNames.Failed) || IsStatus(command.Status, DeviceCommandStatusNames.Rejected));
        var totalAlerts = pendingCommands + failedCommands + offlineDevices + endingSessionCount;
        var currencyCode = ResolveCurrencyCode(currentShift, recentPayments, ledgerEntries);
        // Ожидаемая наличность открытой смены не хранится в колонке (её пишет только закрытие) —
        // считаем тем же правилом, что и закрытие, а не отдаём 0.
        var expectedCashMinorUnits = currentShift is null
            ? 0
            : ShiftExpectedCash.Compute(
                currentShift,
                await dbContext.CashMovements.AsNoTracking().Where(movement => movement.ShiftId == currentShift.ShiftId).ToListAsync(cancellationToken),
                await dbContext.Payments.AsNoTracking().Where(payment => payment.ShiftId == currentShift.ShiftId).ToListAsync(cancellationToken),
                await dbContext.LedgerEntries.AsNoTracking().Where(entry => entry.ShiftId == currentShift.ShiftId).CashEntries(dbContext.LedgerEntries).ToListAsync(cancellationToken))
                .Expected;
        var goodsSales = await dbContext.PosSales
            .AsNoTracking()
            .Where(sale =>
                sale.OrganizationId == organizationId &&
                sale.BranchId == branchId &&
                ((sale.PaidAtUtc >= fromUtc && sale.PaidAtUtc <= toUtc) ||
                    (sale.RefundedAtUtc >= fromUtc && sale.RefundedAtUtc <= toUtc)))
            .Select(sale => new { sale.PaidAtUtc, sale.RefundedAtUtc, sale.TotalMinorUnits })
            .ToListAsync(cancellationToken);
        var posNetSalesMinorUnits = goodsSales
            .SelectMany(sale => BranchRevenue.GoodsMovements(sale.PaidAtUtc, sale.RefundedAtUtc, sale.TotalMinorUnits))
            .Where(movement => movement.AtUtc >= fromUtc && movement.AtUtc <= toUtc)
            .Sum(movement => movement.AmountMinorUnits);
        // Неявка и пакеты входят в «Игру»: отдельной строки у Сводки нет, а итог обязан сойтись со сменой.
        // Турниры — своя строка.
        var gameplayRevenueMinorUnits = ledgerEntries.Where(entry => !entry.IsTournament).Sum(entry => entry.Impact);
        var tournamentRevenueMinorUnits = ledgerEntries.Where(entry => entry.IsTournament).Sum(entry => entry.Impact);
        var paidSaleCount = await dbContext.PosSales
            .AsNoTracking()
            .CountAsync(sale =>
                sale.OrganizationId == organizationId &&
                sale.BranchId == branchId &&
                sale.State == PosSaleStateNames.Paid &&
                sale.PaidAtUtc >= fromUtc &&
                sale.PaidAtUtc <= toUtc,
                cancellationToken);
        var newPlayerCount = await dbContext.PlayerAccounts
            .AsNoTracking()
            .CountAsync(player =>
                player.OrganizationId == organizationId &&
                player.HomeBranchId == branchId &&
                player.CreatedAtUtc >= fromUtc &&
                player.CreatedAtUtc <= toUtc,
                cancellationToken);
        var utilizationPercent = totalSeats == 0
            ? 0
            : Math.Clamp((int)Math.Round(activeSessionCount * 100m / totalSeats), 0, 100);

        return new OperatorDashboardSummaryDto(
            organizationId,
            branchId,
            fromUtc,
            toUtc,
            generatedAtUtc,
            new OperatorDashboardShiftSummaryDto(
                currentShift?.ShiftId,
                currentShift?.State ?? "none",
                currentShift?.OpenedAtUtc,
                currentShift?.OpenedByStaffUserId,
                Money(currencyCode, expectedCashMinorUnits)),
            new OperatorDashboardRevenueSummaryDto(
                Money(currencyCode, posNetSalesMinorUnits),
                Money(currencyCode, gameplayRevenueMinorUnits),
                Money(currencyCode, posNetSalesMinorUnits + gameplayRevenueMinorUnits + tournamentRevenueMinorUnits),
                Money(currencyCode, tournamentRevenueMinorUnits),
                paidSaleCount,
                newPlayerCount),
            new OperatorDashboardUtilizationSummaryDto(
                totalSeats,
                activeSessionCount,
                endingSessionCount,
                onlineDevices,
                offlineDevices,
                sessionStarts,
                utilizationPercent),
            new OperatorDashboardAlertPressureDto(
                pendingCommands,
                failedCommands,
                offlineDevices,
                endingSessionCount,
                totalAlerts),
            new OperatorDashboardReservationSummaryDto(
                ActiveReservations: activeReservations.Count,
                AvailableSlots: Math.Max(0, totalSeats - activeSessionCount - endingSessionCount - activeReservations.Where(reservation => reservation.SeatId is not null).Select(reservation => reservation.SeatId).Distinct().Count()),
                Source: "reservation-contract"),
            BuildFocusQueue(commands, devices, assignments, seats, sessions, limit, onlineWindow),
            recentPayments.Select(payment => new OperatorDashboardRecentPaymentDto(
                payment.PaymentId,
                payment.PosSaleId,
                payment.ShiftId,
                payment.CreatedByStaffUserId,
                payment.PaymentKind,
                payment.PaymentMethod,
                Money(payment.CurrencyCode, payment.AmountMinorUnits),
                payment.CreatedAtUtc,
                payment.SessionId)).ToList());
    }

    private static IReadOnlyList<OperatorDashboardQueueItemDto> BuildFocusQueue(
        IReadOnlyList<DeviceCommandEntity> commands,
        IReadOnlyList<DeviceEntity> devices,
        IReadOnlyList<DeviceSeatAssignmentEntity> assignments,
        IReadOnlyList<SeatEntity> seats,
        IReadOnlyList<SessionEntity> sessions,
        int limit,
        DeviceOnlineWindow onlineWindow)
    {
        var queue = new List<OperatorDashboardQueueItemDto>();
        var deviceById = devices.ToDictionary(device => device.DeviceId);
        var assignmentByDeviceId = assignments
            .GroupBy(assignment => assignment.DeviceId)
            .ToDictionary(group => group.Key, group => group.OrderByDescending(assignment => assignment.AttachedAtUtc).First());
        var seatById = seats.ToDictionary(seat => seat.SeatId);

        foreach (var command in commands.Where(command =>
            IsStatus(command.Status, DeviceCommandStatusNames.Failed) ||
            IsStatus(command.Status, DeviceCommandStatusNames.Rejected) ||
            IsStatus(command.Status, DeviceCommandStatusNames.Pending)))
        {
            deviceById.TryGetValue(command.DeviceId, out var device);
            var seatId = assignmentByDeviceId.TryGetValue(command.DeviceId, out var assignment)
                ? assignment.SeatId
                : (Guid?)null;
            var target = device?.MachineName ?? command.DeviceId.ToString("N")[..8];
            var title = IsStatus(command.Status, DeviceCommandStatusNames.Pending)
                ? $"{command.Type} pending"
                : $"{command.Type} {command.Status}";
            var detail = string.IsNullOrWhiteSpace(command.Message)
                ? "Device command needs operator attention."
                : command.Message;

            queue.Add(new OperatorDashboardQueueItemDto(
                IsStatus(command.Status, DeviceCommandStatusNames.Pending) ? "pending" : "blocking",
                target,
                title,
                detail,
                seatId,
                command.DeviceId,
                command.UpdatedAtUtc,
                "device-command"));
            if (queue.Count >= limit)
            {
                return queue;
            }
        }

        foreach (var device in devices
            .Where(device => !DeviceLiveness.IsOnline(device, onlineWindow))
            .OrderBy(device => device.MachineName))
        {
            var seatId = assignmentByDeviceId.TryGetValue(device.DeviceId, out var assignment)
                ? assignment.SeatId
                : (Guid?)null;
            var target = ResolveSeatTarget(device.MachineName, seatId, seatById);
            queue.Add(new OperatorDashboardQueueItemDto(
                "service",
                target,
                "Device offline",
                device.LastHeartbeatAtUtc is null
                    ? "No heartbeat has been reported yet."
                    : $"Last heartbeat {device.LastHeartbeatAtUtc:O}.",
                seatId,
                device.DeviceId,
                device.LastHeartbeatAtUtc ?? device.EnrolledAtUtc,
                "device"));
            if (queue.Count >= limit)
            {
                return queue;
            }
        }

        foreach (var session in sessions.Where(session => IsState(session.State, SessionStateNames.Ending)).OrderByDescending(session => session.UpdatedAtUtc))
        {
            var target = ResolveSeatTarget(session.SeatId.ToString("N")[..8], session.SeatId, seatById);
            queue.Add(new OperatorDashboardQueueItemDto(
                "warning",
                target,
                "Session ending",
                "Session is waiting for device lock confirmation.",
                session.SeatId,
                session.DeviceId,
                session.UpdatedAtUtc,
                "session"));
            if (queue.Count >= limit)
            {
                return queue;
            }
        }

        return queue;
    }

    private static string ResolveSeatTarget(
        string fallback,
        Guid? seatId,
        IReadOnlyDictionary<Guid, SeatEntity> seatById)
    {
        return seatId is not null && seatById.TryGetValue(seatId.Value, out var seat)
            ? seat.Name
            : fallback;
    }

    private static (DateTimeOffset FromUtc, DateTimeOffset ToUtc) NormalizeRange(
        DateTimeOffset? fromUtc,
        DateTimeOffset? toUtc,
        DateTimeOffset nowUtc)
    {
        var to = toUtc ?? nowUtc;
        var from = fromUtc ?? new DateTimeOffset(to.UtcDateTime.Date, TimeSpan.Zero);

        return from <= to
            ? (from, to)
            : (to, from);
    }

    private static int NormalizeLimit(int? limit)
    {
        return limit is null or <= 0 ? DefaultLimit : Math.Min(limit.Value, MaxLimit);
    }

    private static bool IsState(string actual, string expected)
    {
        return string.Equals(actual, expected, StringComparison.OrdinalIgnoreCase);
    }

    private static bool IsStatus(string actual, string expected)
    {
        return string.Equals(actual, expected, StringComparison.OrdinalIgnoreCase);
    }

    private static string ResolveCurrencyCode(
        ShiftEntity? currentShift,
        IReadOnlyList<PaymentEntity> payments,
        IReadOnlyList<RevenueLedgerEntry> ledgerEntries)
    {
        return currentShift?.CurrencyCode
            ?? payments.FirstOrDefault()?.CurrencyCode
            ?? ledgerEntries.FirstOrDefault()?.CurrencyCode
            ?? CurrencyCodes.Default;
    }

    private static MoneyDto Money(string currencyCode, long minorUnits)
    {
        return new MoneyDto(currencyCode, minorUnits);
    }
}
