using AFK4.Platform.Api.Billing;
using AFK4.Platform.Api.Data;
using AFK4.Platform.Api.Devices;
using AFK4.Platform.Api.Diagnostics;
using AFK4.Platform.Api.Platform.Entitlements;
using AFK4.Platform.Api.Sessions;
using AFK4.Shared.Contracts.Reservations;
using AFK4.Shared.Contracts.Devices;
using AFK4.Shared.Contracts.FloorMap;
using AFK4.Shared.Contracts.Install;
using AFK4.Shared.Contracts.Sessions;
using Microsoft.EntityFrameworkCore;

namespace AFK4.Platform.Api.FloorMap;

public sealed class EfFloorMapReadService(
    PlatformDbContext dbContext,
    TimeProvider timeProvider,
    BranchDiagnosticsOptions diagnosticsOptions)
{

    public EfFloorMapReadService(PlatformDbContext dbContext)
        : this(dbContext, TimeProvider.System, new BranchDiagnosticsOptions())
    {
    }

    public EfFloorMapReadService(PlatformDbContext dbContext, TimeProvider timeProvider)
        : this(dbContext, timeProvider, new BranchDiagnosticsOptions())
    {
    }

    public async Task<FloorMapReadResult?> GetFloorMapAsync(Guid branchId, CancellationToken cancellationToken)
    {
        var now = timeProvider.GetUtcNow();
        var branch = await dbContext.Branches
            .AsNoTracking()
            .SingleOrDefaultAsync(candidate => candidate.BranchId == branchId, cancellationToken);

        if (branch is null)
        {
            return null;
        }

        var zones = await dbContext.Zones
            .AsNoTracking()
            .Where(zone => zone.BranchId == branchId)
            .ToListAsync(cancellationToken);
        var zonesById = zones.ToDictionary(zone => zone.ZoneId);
        var seats = await dbContext.Seats
            .AsNoTracking()
            .Where(seat => seat.BranchId == branchId)
            .ToListAsync(cancellationToken);
        var activeAssignments = await dbContext.DeviceSeatAssignments
            .AsNoTracking()
            .Active().Where(assignment => assignment.BranchId == branchId)
            .ToListAsync(cancellationToken);
        var assignedDeviceIds = activeAssignments
            .Select(assignment => assignment.DeviceId)
            .ToHashSet();
        var devices = await dbContext.Devices
            .AsNoTracking()
            .Where(device => assignedDeviceIds.Contains(device.DeviceId))
            .ToDictionaryAsync(device => device.DeviceId, cancellationToken);
        activeAssignments = activeAssignments
            .Where(assignment =>
                devices.TryGetValue(assignment.DeviceId, out var device) &&
                DeviceRoleNames.IsPlayable(device.Role))
            .ToList();
        var sessions = await dbContext.Sessions
            .AsNoTracking()
            .Where(session => session.BranchId == branchId && SessionStateNames.Occupying.Contains(session.State))
            .ToListAsync(cancellationToken);
        var lastFailedCommands = await GetLastFailedCommandsAsync(assignedDeviceIds, cancellationToken);
        foreach (var (deviceId, type) in await GetUnansweredCommandsAsync(devices.Values, now, cancellationToken))
        {
            lastFailedCommands.TryAdd(deviceId, type);
        }

        var assignmentsBySeat = activeAssignments
            .GroupBy(assignment => assignment.SeatId)
            .ToDictionary(group => group.Key, group => group.OrderByDescending(assignment => assignment.AttachedAtUtc).First());
        var nextReservationsBySeat = await LoadNextReservationsAsync(branchId, now, cancellationToken);
        var sessionsBySeat = sessions
            .GroupBy(session => session.SeatId)
            .ToDictionary(group => group.Key, group => group.OrderByDescending(session => session.UpdatedAtUtc).First());

        // Tariff versions back two things: live accrued cost (open tabs only) and the tariff
        // name shown for any billed session, so load versions for every active session that
        // carries a real tariff GUID (guests/packages carry a non-GUID marker instead).
        var tariffVersionIds = sessionsBySeat.Values
            .Select(session => Guid.TryParse(session.TariffRuleVersionId, out var id) ? (Guid?)id : null)
            .Where(id => id is not null)
            .Select(id => id!.Value)
            .ToHashSet();
        var tariffVersionsById = tariffVersionIds.Count == 0
            ? new Dictionary<Guid, TariffVersionEntity>()
            : await dbContext.TariffVersions
                .AsNoTracking()
                .Where(version => version.BranchId == branchId && tariffVersionIds.Contains(version.TariffVersionId))
                .ToDictionaryAsync(version => version.TariffVersionId, cancellationToken);

        var tariffIds = tariffVersionsById.Values.Select(version => version.TariffId).ToHashSet();
        var tariffsById = tariffIds.Count == 0
            ? new Dictionary<Guid, TariffEntity>()
            : await dbContext.Tariffs
                .AsNoTracking()
                .Where(tariff => tariff.BranchId == branchId && tariffIds.Contains(tariff.TariffId))
                .ToDictionaryAsync(tariff => tariff.TariffId, cancellationToken);

        var playerAccountIds = sessionsBySeat.Values
            .Where(session => session.PlayerAccountId is not null)
            .Select(session => session.PlayerAccountId!.Value)
            .ToHashSet();
        var playerAccountsById = playerAccountIds.Count == 0
            ? new Dictionary<Guid, PlayerAccountEntity>()
            : await dbContext.PlayerAccounts
                .AsNoTracking()
                .Where(account => playerAccountIds.Contains(account.PlayerAccountId))
                .ToDictionaryAsync(account => account.PlayerAccountId, cancellationToken);

        // Гость по брони — не безымянный: имя на брони и есть то, по чему его ищет стойка, когда он
        // подходит продлить.
        var guestSessionIds = sessionsBySeat.Values
            .Where(session => session.PlayerAccountId is null)
            .Select(session => (Guid?)session.SessionId)
            .ToList();
        var bookedNames = guestSessionIds.Count == 0
            ? new Dictionary<Guid, string>()
            : (await dbContext.Reservations
                    .AsNoTracking()
                    .Where(reservation => reservation.BranchId == branchId && guestSessionIds.Contains(reservation.StartedSessionId))
                    .Select(reservation => new { reservation.StartedSessionId, reservation.CustomerName })
                    .ToListAsync(cancellationToken))
                .ToDictionary(reservation => reservation.StartedSessionId!.Value, reservation => reservation.CustomerName);

        var allowance = await PlanDevices.ForOrganizationAsync(dbContext, branch.OrganizationId, cancellationToken);
        var seatStatuses = seats
            .Select(seat => CreateSeatStatus(seat, zonesById, assignmentsBySeat, devices, sessionsBySeat, tariffVersionsById, tariffsById, playerAccountsById, bookedNames, allowance, lastFailedCommands, now))
            .Select(status => nextReservationsBySeat.TryGetValue(status.SeatId, out var next)
                ? status with { NextReservationAtUtc = next.StartsAtUtc, NextReservationName = next.CustomerName }
                : status)
            .OrderBy(seat => zonesById.TryGetValue(seat.ZoneId, out var zone) ? zone.SortOrder : int.MaxValue)
            .ThenBy(seat => seat.SortOrder)
            .ThenBy(seat => seat.SeatName, StringComparer.OrdinalIgnoreCase)
            .ToList();
        var zoneStatuses = zones
            .OrderBy(zone => zone.SortOrder)
            .ThenBy(zone => zone.Name, StringComparer.OrdinalIgnoreCase)
            .Select(zone => new FloorMapZoneDto(
                ZoneId: zone.ZoneId,
                Name: zone.Name,
                SortOrder: zone.SortOrder))
            .ToList();
        var dto = new FloorMapDto(
            BranchId: branch.BranchId,
            BranchName: branch.Name,
            Seats: seatStatuses)
        {
            Zones = zoneStatuses
        };

        return new FloorMapReadResult(dto, FloorMapEtag.Compute(zones, seats));
    }

    // Бронь дальше полусуток стойке сейчас не помеха: ни один вариант времени до неё не дотягивается.
    private static readonly TimeSpan ReservationWarningHorizon = TimeSpan.FromHours(12);

    private async Task<Dictionary<Guid, ReservationEntity>> LoadNextReservationsAsync(
        Guid branchId, DateTimeOffset now, CancellationToken cancellationToken)
    {
        var until = now + ReservationWarningHorizon;
        var upcoming = await dbContext.Reservations
            .AsNoTracking()
            .Where(reservation => reservation.BranchId == branchId &&
                reservation.SeatId != null &&
                (reservation.State == ReservationStateNames.Confirmed ||
                 reservation.State == ReservationStateNames.Seated) &&
                reservation.StartedSessionId == null &&
                reservation.EndsAtUtc > now &&
                reservation.StartsAtUtc < until)
            .ToListAsync(cancellationToken);

        return upcoming
            .GroupBy(reservation => reservation.SeatId!.Value)
            .ToDictionary(group => group.Key, group => group.OrderBy(reservation => reservation.StartsAtUtc).First());
    }

    private SeatStatusDto CreateSeatStatus(
        SeatEntity seat,
        IReadOnlyDictionary<Guid, ZoneEntity> zones,
        IReadOnlyDictionary<Guid, DeviceSeatAssignmentEntity> assignmentsBySeat,
        IReadOnlyDictionary<Guid, DeviceEntity> devices,
        IReadOnlyDictionary<Guid, SessionEntity> sessionsBySeat,
        IReadOnlyDictionary<Guid, TariffVersionEntity> tariffVersionsById,
        IReadOnlyDictionary<Guid, TariffEntity> tariffsById,
        IReadOnlyDictionary<Guid, PlayerAccountEntity> playerAccountsById,
        IReadOnlyDictionary<Guid, string> bookedNames,
        PlanDevices.Allowance allowance,
        IReadOnlyDictionary<Guid, string> lastFailedCommands,
        DateTimeOffset now)
    {
        zones.TryGetValue(seat.ZoneId, out var zone);

        DeviceEntity? device = null;
        if (assignmentsBySeat.TryGetValue(seat.SeatId, out var assignment))
        {
            devices.TryGetValue(assignment.DeviceId, out device);
        }

        sessionsBySeat.TryGetValue(seat.SeatId, out var activeSession);
        var isConsole = device?.Role == DeviceRoleNames.Console;
        // У консоли нет агента и нет «на связи»: вопрос о связи к ней не относится.
        var isDeviceOnline = device is null || isConsole ? (bool?)null : DeviceLiveness.IsOnline(device, now, diagnosticsOptions.StaleHeartbeatSeconds);
        var (accruedCostMinorUnits, currencyCode) = GetAccruedCost(activeSession, tariffVersionsById, now);

        return new SeatStatusDto(
            SeatId: seat.SeatId,
            SeatName: seat.Name,
            ZoneId: seat.ZoneId,
            ZoneName: zone?.Name ?? string.Empty,
            SortOrder: seat.SortOrder,
            State: GetSeatState(device, activeSession, isDeviceOnline),
            DeviceId: device?.DeviceId,
            DeviceName: device?.MachineName,
            IsDeviceOnline: isDeviceOnline,
            IsDeviceLocked: device?.IsLocked,
            LastHeartbeatAtUtc: device?.LastHeartbeatAtUtc,
            AgentVersion: device?.AgentVersion,
            ShellVersion: device?.ShellVersion,
            ActiveSessionId: activeSession?.SessionId,
            RemainingSeconds: GetRemainingSeconds(activeSession, now),
            AccruedCostMinorUnits: accruedCostMinorUnits,
            CurrencyCode: currencyCode,
            SessionVersion: activeSession?.Version,
            PlayerDisplayName: GetPlayerDisplayName(activeSession, playerAccountsById)
                ?? (activeSession is not null ? bookedNames.GetValueOrDefault(activeSession.SessionId) : null),
            TariffName: GetTariffName(activeSession, tariffVersionsById, tariffsById),
            SessionStartedAtUtc: activeSession?.StartedAtUtc,
            AssistanceRequestedAtUtc: device?.AssistanceRequestedAtUtc,
            MaintenanceSinceUtc: device?.MaintenanceSinceUtc,
            IsConsole: isConsole,
            IsOutsidePlan: device is not null && allowance.Outside.Contains(device.DeviceId),
            LastFailedCommandType: device is not null && lastFailedCommands.TryGetValue(device.DeviceId, out var failedType) ? failedType : null,
            SessionBillingMode: string.IsNullOrEmpty(activeSession?.BillingMode) ? null : activeSession.BillingMode,
            IsKioskAbsent: device?.KioskAbsentSinceUtc is not null,
            DeviceNetworkAddress: device?.NetworkAddress,
            HasPlayerAccount: activeSession?.PlayerAccountId is not null,
            SessionPauseReason: activeSession?.PauseReason,
            HealthIssue: device?.HealthIssue);
    }

    // Команды, которые администратор шлёт ПК сам и может повторить той же кнопкой. Служебные
    // (продление аренды, предупреждение, профиль защиты) карта не повторяет, пробуждение уходит
    // соседнему ПК, а сообщение без текста повторить нечем.
    private static readonly string[] RetryableCommandTypes =
    [
        DeviceCommandTypeNames.Lock,
        DeviceCommandTypeNames.Unlock,
        DeviceCommandTypeNames.Reboot,
        DeviceCommandTypeNames.Shutdown,
        DeviceCommandTypeNames.SignOut,
        DeviceCommandTypeNames.MaintenanceOn,
        DeviceCommandTypeNames.MaintenanceOff
    ];

    private static readonly string[] SettledCommandStatuses =
    [
        DeviceCommandStatusNames.Accepted,
        DeviceCommandStatusNames.Completed,
        DeviceCommandStatusNames.Failed
    ];

    /// <summary>
    /// Какая команда упала на ПК последней: смотрим последнюю завершённую повторяемую команду
    /// устройства, и если она — провал, это и есть сбой. Любой следующий успех (та же команда
    /// повтором или разблокировка при старте сессии) сбой снимает сам.
    /// </summary>
    private async Task<Dictionary<Guid, string>> GetLastFailedCommandsAsync(
        IReadOnlyCollection<Guid> deviceIds,
        CancellationToken cancellationToken)
    {
        if (deviceIds.Count == 0)
        {
            return new Dictionary<Guid, string>();
        }

        var settled = dbContext.DeviceCommands
            .AsNoTracking()
            .Where(command =>
                deviceIds.Contains(command.DeviceId) &&
                RetryableCommandTypes.Contains(command.Type) &&
                SettledCommandStatuses.Contains(command.Status));
        // Два простых запроса вместо «последней строки в группе»: время последней завершённой
        // команды по каждому ПК и сами провалы (их мало) — сводим в памяти. Карту опрашивают
        // часто, а история команд растёт с каждой сессией, поэтому всю историю сюда не тянем.
        var latestAt = await settled
            .GroupBy(command => command.DeviceId)
            .Select(group => new { DeviceId = group.Key, At = group.Max(command => command.UpdatedAtUtc) })
            .ToDictionaryAsync(entry => entry.DeviceId, entry => entry.At, cancellationToken);
        var failures = await settled
            .Where(command => command.Status == DeviceCommandStatusNames.Failed)
            .Select(command => new { command.DeviceId, command.Type, command.UpdatedAtUtc })
            .ToListAsync(cancellationToken);

        return failures
            .Where(failure => latestAt.TryGetValue(failure.DeviceId, out var at) && failure.UpdatedAtUtc == at)
            .GroupBy(failure => failure.DeviceId)
            .ToDictionary(group => group.Key, group => group.First().Type);
    }

    // Сколько ждём ответа ПК на блокировку или разблокировку, прежде чем сказать администратору.
    private static readonly TimeSpan CommandAnswerTimeout = TimeSpan.FromMinutes(1);

    /// <summary>
    /// ПК на связи, а на последнюю блокировку или разблокировку не отвечает: карта называет это той же
    /// «не прошедшей» командой — с тем же «Повторить». Без связи сказано уже самим «нет связи».
    /// </summary>
    private async Task<IReadOnlyDictionary<Guid, string>> GetUnansweredCommandsAsync(
        IEnumerable<DeviceEntity> devices,
        DateTimeOffset now,
        CancellationToken cancellationToken)
    {
        var onlineIds = devices
            .Where(device => DeviceLiveness.IsOnline(device, now, diagnosticsOptions.StaleHeartbeatSeconds))
            .Select(device => device.DeviceId)
            .ToList();
        if (onlineIds.Count == 0)
        {
            return new Dictionary<Guid, string>();
        }

        var overdue = now - CommandAnswerTimeout;
        var pending = await dbContext.DeviceCommands
            .AsNoTracking()
            .Where(command =>
                onlineIds.Contains(command.DeviceId) &&
                command.Status == DeviceCommandStatusNames.Pending &&
                command.CreatedAtUtc <= overdue &&
                (command.Type == DeviceCommandTypeNames.Lock || command.Type == DeviceCommandTypeNames.Unlock) &&
                // Всё, что было после неё, отменяет вопрос: более новая команда или любой ответ ПК.
                !dbContext.DeviceCommands.Any(later =>
                    later.DeviceId == command.DeviceId &&
                    RetryableCommandTypes.Contains(later.Type) &&
                    (later.CreatedAtUtc > command.CreatedAtUtc ||
                        (SettledCommandStatuses.Contains(later.Status) && later.UpdatedAtUtc > command.CreatedAtUtc))))
            .Select(command => new { command.DeviceId, command.Type })
            .ToListAsync(cancellationToken);

        return pending
            .GroupBy(command => command.DeviceId)
            .ToDictionary(group => group.Key, group => group.First().Type);
    }

    private static string? GetPlayerDisplayName(
        SessionEntity? activeSession,
        IReadOnlyDictionary<Guid, PlayerAccountEntity> playerAccountsById)
    {
        if (activeSession?.PlayerAccountId is not Guid playerAccountId ||
            !playerAccountsById.TryGetValue(playerAccountId, out var account))
        {
            return null;
        }

        return string.IsNullOrWhiteSpace(account.DisplayName) ? null : account.DisplayName;
    }

    private static string? GetTariffName(
        SessionEntity? activeSession,
        IReadOnlyDictionary<Guid, TariffVersionEntity> tariffVersionsById,
        IReadOnlyDictionary<Guid, TariffEntity> tariffsById)
    {
        // Guests/packages carry a non-GUID marker ("guest", "package:…") and have no named tariff.
        if (activeSession is null ||
            !Guid.TryParse(activeSession.TariffRuleVersionId, out var tariffVersionId) ||
            !tariffVersionsById.TryGetValue(tariffVersionId, out var version) ||
            !tariffsById.TryGetValue(version.TariffId, out var tariff))
        {
            return null;
        }

        return string.IsNullOrWhiteSpace(tariff.Name) ? null : tariff.Name;
    }

    private static (long? AccruedCostMinorUnits, string? CurrencyCode) GetAccruedCost(
        SessionEntity? activeSession,
        IReadOnlyDictionary<Guid, TariffVersionEntity> tariffVersionsById,
        DateTimeOffset now)
    {
        // Only open tabs accrue live cost; fixed sessions expose RemainingSeconds.
        if (activeSession?.EndsAtUtc is not null)
        {
            return (null, null);
        }

        if (activeSession is null ||
            !Guid.TryParse(activeSession.TariffRuleVersionId, out var tariffVersionId) ||
            !tariffVersionsById.TryGetValue(tariffVersionId, out var version))
        {
            return (null, null);
        }

        var startedAtUtc = activeSession.StartedAtUtc ?? now;
        var pricing = new TariffPricing(
            version.PricePerHourMinorUnits,
            version.MinimumBillableMinutes,
            version.RoundingIncrementMinutes,
            version.CurrencyCode);
        // Пауза не капает деньгами: на карте сумма стоит, пока стоит сессия.
        var computation = TariffBilling.ComputeForElapsed(
            SessionPause.BillableElapsed(activeSession, startedAtUtc, now), pricing);
        return computation is null
            ? (null, null)
            : (computation.AmountMinorUnits, computation.CurrencyCode);
    }

    private static int? GetRemainingSeconds(SessionEntity? activeSession, DateTimeOffset now)
    {
        if (activeSession?.EndsAtUtc is null)
        {
            return null;
        }

        // На паузе остаток замирает: часы отсчитывают игру, а игры сейчас нет. Конец сессии
        // сдвинется вперёд при снятии паузы — ровно на столько, сколько она простояла.
        var against = activeSession.PausedAtUtc ?? now;
        return Math.Max(0, (int)(activeSession.EndsAtUtc.Value - against).TotalSeconds);
    }

    private static string GetSeatState(DeviceEntity? device, SessionEntity? activeSession, bool? isDeviceOnline)
    {
        if (activeSession is not null)
        {
            return activeSession.State switch
            {
                SessionStateNames.Ending => SeatStateNames.Ending,
                SessionStateNames.Paused => SeatStateNames.Paused,
                SessionStateNames.Active => SeatStateNames.Active,
                _ => SeatStateNames.Active
            };
        }

        if (device is null)
        {
            return SeatStateNames.Maintenance;
        }

        if (device.EnrollmentState != DeviceEnrollmentStateNames.Approved)
        {
            return SeatStateNames.Maintenance;
        }

        // Выключенный ПК на обслуживании — всё равно обслуживание: клуб закрыл его сам, и «офлайн»
        // звал бы идти разбираться с сетью.
        if (device.MaintenanceSinceUtc is not null)
        {
            return SeatStateNames.Maintenance;
        }

        // Консоль свободна, пока на ней нет сессии: запирать и отпирать её некому.
        if (device.Role == DeviceRoleNames.Console)
        {
            return SeatStateNames.Free;
        }

        if (isDeviceOnline != true)
        {
            return SeatStateNames.Offline;
        }

        return device.IsLocked ? SeatStateNames.Locked : SeatStateNames.Free;
    }
}
