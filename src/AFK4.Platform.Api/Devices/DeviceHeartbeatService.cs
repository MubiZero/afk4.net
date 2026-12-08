using System.Text.Json;
using AFK4.Platform.Api.Data;
using AFK4.Platform.Api.Diagnostics;
using AFK4.Platform.Api.Endpoints;
using AFK4.Platform.Api.Games;
using AFK4.Platform.Api.Identity;
using AFK4.Platform.Api.Notifications;
using AFK4.Platform.Api.Players;
using AFK4.Platform.Api.Platform.Entitlements;
using AFK4.Platform.Api.Sessions;
using AFK4.Shared.Contracts.Devices;
using AFK4.Shared.Contracts.Install;
using AFK4.Shared.Contracts.Sessions;
using Microsoft.AspNetCore.SignalR;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Options;
using AFK4.Shared.Contracts.Shell;

namespace AFK4.Platform.Api.Devices;

public sealed class DeviceHeartbeatService(
    IHubContext<DeviceHub> hubContext,
    PlatformDbContext dbContext,
    IHeartbeatSessionCommandPlanner sessionCommandPlanner,
    IDeviceCommandDispatchService commandDispatchService,
    IOptions<SessionLeaseOptions> leaseOptions,
    IOptions<HeartbeatOptions> heartbeatOptions,
    EfSeatingCodeService seatingCodes,
    EfDeviceBoundPlayerTokens deviceTokens,
    CachedOrganizationFeatures featureSnapshot,
    PlayerSignInClaimService signInClaims,
    BranchDiagnosticsOptions diagnosticsOptions,
    TimeProvider timeProvider,
    PowerOutage? powerOutage = null)
{
    public async Task<DeviceHeartbeatResponse> RecordHeartbeatAsync(
        Guid deviceId,
        DeviceHeartbeatRequest request,
        bool allowOperationalCommands,
        CancellationToken cancellationToken)
    {
        var device = await dbContext.Devices.SingleOrDefaultAsync(
            candidate =>
                candidate.DeviceId == deviceId &&
                candidate.OrganizationId == request.OrganizationId &&
                candidate.BranchId == request.BranchId,
            cancellationToken);

        if (device is not null)
        {
            device.MachineName = request.MachineName;
            device.AgentVersion = request.AgentVersion;
            device.ShellVersion = request.ShellVersion;
            device.LastHeartbeatAtUtc = request.ObservedAtUtc;
            device.IsOnline = true;
            device.IsLocked = request.IsLocked;
            // Киоск — только у игрового ПК: у рабочего места менеджера учётки игрока нет никогда, и
            // это не повод уводить его из зала. Прежний агент признак не шлёт — его не трогаем.
            if (request.KioskInstalled is { } kioskInstalled && device.Role == DeviceRoleNames.GamingPc)
            {
                device.KioskAbsentSinceUtc = kioskInstalled
                    ? null
                    : device.KioskAbsentSinceUtc ?? timeProvider.GetUtcNow();
            }

            // Сетевой адрес помнится, пока агент не сообщит другой: по нему этот ПК будет будить
            // сосед, когда сам он выключен и сказать ничего не может.
            if (!string.IsNullOrWhiteSpace(request.NetworkMacAddress))
            {
                device.NetworkMacAddress = request.NetworkMacAddress;
                device.NetworkSubnet = request.NetworkSubnet;
                device.NetworkBroadcastAddress = request.NetworkBroadcastAddress;
                device.NetworkAddress = request.NetworkAddress;
            }

            device.GameCacheReachable = request.GameCacheReachable;
            device.GameCacheServing = request.GameCacheServing;
            device.GameCacheStoredBytes = request.GameCacheStoredBytes;

            await dbContext.SaveChangesAsync(cancellationToken);
        }

        // Место и его зона — тем же запросом, что и само место: оболочке нужно «ПК 07 · Общий зал»,
        // и отдельный запрос за именами на каждое сердцебиение стоил бы столько же, сколько место.
        SeatOfDevice? seat = null;
        if (device is not null)
        {
            seat = await dbContext.DeviceSeatAssignments
                .AsNoTracking()
                .Where(assignment => assignment.DeviceId == deviceId && assignment.DetachedAtUtc == null)
                .OrderByDescending(assignment => assignment.AttachedAtUtc)
                .ThenByDescending(assignment => assignment.DeviceSeatAssignmentId)
                .Select(assignment => new SeatOfDevice(
                    assignment.SeatId,
                    dbContext.Seats
                        .Where(candidate => candidate.SeatId == assignment.SeatId)
                        .Select(candidate => candidate.Name)
                        .FirstOrDefault(),
                    dbContext.Seats
                        .Where(candidate => candidate.SeatId == assignment.SeatId)
                        .SelectMany(candidate => dbContext.Zones
                            .Where(zone => zone.ZoneId == candidate.ZoneId)
                            .Select(zone => zone.Name))
                        .FirstOrDefault()))
                .FirstOrDefaultAsync(cancellationToken);
        }

        var seatId = seat?.SeatId;

        var status = new DeviceStatusChangedDto(
            OrganizationId: request.OrganizationId,
            BranchId: request.BranchId,
            DeviceId: deviceId,
            MachineName: request.MachineName,
            IsOnline: true,
            IsLocked: request.IsLocked,
            ObservedAtUtc: request.ObservedAtUtc,
            DisplayName: device is null || string.IsNullOrWhiteSpace(device.DisplayName) ? request.MachineName : device.DisplayName,
            Role: device?.Role ?? string.Empty,
            EnrollmentState: device?.EnrollmentState ?? string.Empty,
            SeatId: seatId,
            IsKioskAbsent: device?.KioskAbsentSinceUtc is not null);

        if (allowOperationalCommands)
        {
            await hubContext.Clients
                .Group(DeviceHubGroups.Branch(request.BranchId))
                .SendAsync(DeviceRealtimeEvents.DeviceStatusChanged, status, cancellationToken);
        }

        // Свет вернулся: время гостям — раньше, чем планировщик решит, что делать с сессией этого ПК.
        if (device is not null && allowOperationalCommands && powerOutage is not null)
        {
            await powerOutage.RecordAsync(device, request, cancellationToken);
        }

        if (device is not null && allowOperationalCommands)
        {
            var plannedCommands = await sessionCommandPlanner.PlanAsync(deviceId, request, cancellationToken);
            foreach (var plan in plannedCommands)
            {
                await commandDispatchService.EnqueueAsync(plan.DeviceId, plan.Command, cancellationToken);
            }
        }

        var commands = new List<DeviceCommandDto>();
        if (allowOperationalCommands)
        {
            var pendingCommands = await dbContext.DeviceCommands
                .Where(command => command.DeviceId == deviceId && command.Status == DeviceCommandStatusNames.Pending)
                .OrderBy(command => command.CreatedAtUtc)
                .ThenBy(command => command.CommandId)
                .ToListAsync(cancellationToken);

            // Неповторяемые команды — перезагрузка, выключение, пробуждение — отдаются один раз и
            // только свежими. Раньше команда оставалась «ожидающей», пока агент не ответит, и
            // сердцебиение отдавало её снова: для перезагрузки это петля. А пролежавшая дни
            // перезагрузка на только что включённом ПК хуже потерянной.
            var now = timeProvider.GetUtcNow();
            var handedOut = false;
            foreach (var command in pendingCommands.Where(command => DeviceCommandPolicy.IsOneShot(command.Type)))
            {
                command.Status = now - command.CreatedAtUtc > DeviceCommandPolicy.OneShotLifetime
                    ? DeviceCommandStatusNames.Expired
                    : DeviceCommandStatusNames.Delivered;
                command.UpdatedAtUtc = now;
                handedOut = true;
            }

            if (handedOut)
            {
                await dbContext.SaveChangesAsync(cancellationToken);
            }

            commands = pendingCommands
                .Where(command => command.Status != DeviceCommandStatusNames.Expired)
                .Select(command => new DeviceCommandDto(
                    command.CommandId,
                    command.Type,
                    command.CreatedAtUtc,
                    JsonSerializer.Deserialize<Dictionary<string, string>>(command.PayloadJson) ?? []))
                .ToList();
        }

        // Оформление берётся тем же запросом, что и окно офлайна: сердцебиение стучит с каждой
        // машины раз в десять секунд, и отдельный запрос за логотипом стоил бы ровно столько же,
        // сколько сам логотип меняется раз в полгода.
        var branchInfo = await dbContext.Branches
            .AsNoTracking()
            .Where(branch => branch.BranchId == request.BranchId)
            .Select(branch => new
            {
                branch.GraceLeaseMinutes,
                branch.PreferredTimeZone,
                branch.GameCacheAddress,
                branch.GameCacheDisabled,
                // Версия профиля защиты — тем же запросом: число, которое меняется раз в неделю.
                PolicyProfileVersion = dbContext.BranchProtectionProfiles
                    .Where(profile => profile.BranchId == branch.BranchId)
                    .Select(profile => profile.Version)
                    .FirstOrDefault(),
                GameLibraryVersion = dbContext.BranchGameLibraries
                    .Where(library => library.BranchId == branch.BranchId)
                    .Select(library => library.Version)
                    .FirstOrDefault(),
                Branding = dbContext.Organizations
                    .Where(organization => organization.OrganizationId == branch.OrganizationId)
                    .Select(organization => new ShellBrandingDto(
                        organization.Name, organization.LogoUrl, organization.AccentColor))
                    .FirstOrDefault(),
            })
            .FirstOrDefaultAsync(cancellationToken);

        // null — у филиала нет своей настройки, действует общая. Ноль здесь превращался в минимальное
        // окно в одну минуту: ПК филиала без своей настройки запирался через минуту без связи.
        int? branchGraceMinutes = branchInfo?.GraceLeaseMinutes;

        // Код показывает только свободная машина: звать человека к занятой незачем, а показать
        // код поверх чужой игры значит позвать к ней постороннего.
        //
        // Тот же запрос говорит и чья сессия: вошедшему не владельцу оболочка её не откроет.
        var liveSession = await dbContext.Sessions
            .AsNoTracking()
            .Where(session => session.DeviceId == request.DeviceId
                && (session.State == SessionStateNames.Active
                    || session.State == SessionStateNames.Paused
                    || session.State == SessionStateNames.Ending))
            .Select(session => new
            {
                session.SessionId,
                session.State,
                session.PauseReason,
                session.StartedAtUtc,
                session.EndsAtUtc,
                session.PlayerAccountId,
                // День рождения игрока — для игр с возрастом (спека оболочки, §6.6). Тем же запросом.
                BirthDate = dbContext.PlayerAccounts
                    .Where(account => account.PlayerAccountId == session.PlayerAccountId)
                    .Join(dbContext.PlatformPersons, account => account.PlatformPersonId, person => (Guid?)person.PlatformPersonId,
                        (_, person) => person.BirthDate)
                    .FirstOrDefault()
            })
            .FirstOrDefaultAsync(cancellationToken);
        var busy = liveSession is not null;

        // Запертый при идущей сессии ПК экран не должен выдавать за свободный: пауза и блокировка
        // администратора держатся, и игроку за чужой сессией нечего делать, кроме как идти к стойке.
        string? hold = null;
        if (liveSession?.State == SessionStateNames.Paused)
        {
            hold = liveSession.PauseReason == SessionPauseReasonNames.Power
                ? DeviceLiveSessionHoldNames.PowerPaused
                : DeviceLiveSessionHoldNames.Paused;
        }
        else if (liveSession?.State == SessionStateNames.Active
            && await SessionLockHold.IsHeldAsync(dbContext, request.DeviceId, liveSession.SessionId, cancellationToken))
        {
            hold = DeviceLiveSessionHoldNames.Operator;
        }

        // На обслуживании ПК закрыт для игроков: код посадки звал бы к нему человека.
        var inMaintenance = device?.MaintenanceSinceUtc is not null;

        // Без киоска оболочки нет, и код звал бы человека к ПК, за который не сесть.
        var seatingCode = busy || inMaintenance || device?.KioskAbsentSinceUtc is not null || !allowOperationalCommands
            ? null
            : await seatingCodes.IssueAsync(request.OrganizationId, request.DeviceId, cancellationToken);

        // Свободная машина: вход, от которого не осталось сессии, гаснет здесь, а не по доброй
        // воле хоста (спека оболочки, §5.3).
        if (!busy && device is not null)
        {
            await deviceTokens.ExpireIdleAsync(deviceId, cancellationToken);
        }

        var features = allowOperationalCommands
            ? await featureSnapshot.GetEnabledAsync(request.OrganizationId, cancellationToken)
            : null;

        // Ключи ПК администраторов филиала: по ним без интернета придёт офлайн-аренда. Незаверенному ПК
        // ключей не даём — пустой список, а не null: агент забудет и прежние.
        var offlineLeaseKeys = allowOperationalCommands
            ? await dbContext.OfflineLeaseKeys.AsNoTracking()
                .Where(key => key.BranchId == request.BranchId && key.OrganizationId == request.OrganizationId && key.RevokedAtUtc == null)
                .OrderBy(key => key.RegisteredAtUtc)
                .Select(key => new OfflineLeaseKeyDto(key.KeyId, key.PublicKeyPem))
                .ToListAsync(cancellationToken)
            : [];

        // Заявку на вход с телефона ПК получает по SignalR; сердцебиение — страховка на обрыв.
        var pendingSignInClaim = allowOperationalCommands && !inMaintenance
            ? await signInClaims.PendingForDeviceAsync(deviceId, cancellationToken)
            : null;

        var rotationRequested = device?.CredentialRotationRequestedAtUtc is not null;

        // Кеш игр: свой сервер клуба, иначе встроенный на ПК администратора. Сам ПК администратора к кешу
        // не направляем — он и есть кеш (или рабочее место, которому игры не нужны).
        var isCacheHostRole = device?.Role == DeviceRoleNames.ManagerWorkstation;
        var cacheEnabled = allowOperationalCommands && branchInfo is { GameCacheDisabled: false };
        var gameCacheAddress = !cacheEnabled || isCacheHostRole
            ? string.Empty
            : branchInfo!.GameCacheAddress
                ?? (await BranchGameCache.HostAsync(
                    dbContext, request.BranchId, DeviceOnlineWindow.At(timeProvider.GetUtcNow(), diagnosticsOptions), cancellationToken))?.NetworkAddress
                ?? string.Empty;

        return new DeviceHeartbeatResponse(
            ServerTimeUtc: timeProvider.GetUtcNow(),
            HeartbeatIntervalSeconds: HeartbeatIntervalPolicy.Resolve(commands.Count > 0, heartbeatOptions.Value),
            Commands: commands,
            EffectiveGraceMinutes: GraceLeasePolicy.Resolve(branchGraceMinutes, leaseOptions.Value.LeaseMinutes),
            SeatingCode: seatingCode?.Code,
            SeatingCodeExpiresAtUtc: seatingCode?.ExpiresAtUtc,
            // Просьбу видит только машина, которую клуб уже принял: незаверенному ПК менять
            // нечего, а просьба на нём выглядела бы как разрешение.
            RotateCredential: allowOperationalCommands && rotationRequested,
            Branding: branchInfo?.Branding,
            Seat: seat is null ? null : new DeviceSeatDto(seat.Label ?? string.Empty, seat.ZoneName),
            SessionOwner: liveSession switch
            {
                null => new DeviceSessionOwnerDto(DeviceSessionOwnerKindNames.None),
                { PlayerAccountId: { } playerAccountId } => new DeviceSessionOwnerDto(
                    DeviceSessionOwnerKindNames.Player, playerAccountId,
                    liveSession.BirthDate is { } birthDate
                        ? PlayerBirthdays.AgeOn(birthDate, ClubLocalTime.Today(timeProvider.GetUtcNow(), branchInfo?.PreferredTimeZone))
                        : null),
                _ => new DeviceSessionOwnerDto(DeviceSessionOwnerKindNames.Guest)
            },
            Features: features,
            PendingSignInClaim: pendingSignInClaim,
            Maintenance: allowOperationalCommands && inMaintenance,
            MaintenanceSinceUtc: allowOperationalCommands ? device?.MaintenanceSinceUtc : null,
            MaintenanceByName: allowOperationalCommands && inMaintenance ? device?.MaintenanceByName : null,
            PolicyProfileVersion: allowOperationalCommands ? branchInfo?.PolicyProfileVersion ?? 0 : 0,
            GameLibraryVersion: allowOperationalCommands ? branchInfo?.GameLibraryVersion ?? 0 : 0,
            LiveSession: liveSession is null
                ? null
                : new DeviceLiveSessionDto(liveSession.SessionId, liveSession.StartedAtUtc, liveSession.EndsAtUtc, hold),
            OfflineLeaseKeys: offlineLeaseKeys,
            // Незаверенному ПК кеш не называем: hosts всех машин меняет только принятый клубом ПК.
            GameCacheAddress: gameCacheAddress,
            GameCacheHost: cacheEnabled && isCacheHostRole && branchInfo!.GameCacheAddress is null);
    }

    private sealed record SeatOfDevice(Guid SeatId, string? Label, string? ZoneName);
}
