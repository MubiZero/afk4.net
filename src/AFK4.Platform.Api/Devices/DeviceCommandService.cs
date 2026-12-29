using AFK4.Platform.Api.Data;
using AFK4.Platform.Api.Identity;
using AFK4.Platform.Api.Sessions;
using AFK4.Shared.Contracts.Devices;
using AFK4.Shared.Contracts.Install;
using AFK4.Shared.Contracts.Sessions;
using Microsoft.EntityFrameworkCore;
using static AFK4.Platform.Api.Endpoints.EndpointHelpers;

namespace AFK4.Platform.Api.Devices;

public enum DeviceCommandStatus
{
    /// <summary>Команда записана и отправлена (или поставлена в очередь сердцебиения).</summary>
    Sent,

    /// <summary>Повтор нажатия с тем же ключом: отдана уже записанная команда, ничего не тронуто.</summary>
    Replayed,

    BadRequest,
    Conflict,

    /// <summary>ПК не одобрен: это отказ, который пишется в журнал, а не просто ошибка запроса.</summary>
    NotApproved
}

/// <param name="ExecutedByDeviceId">У пробуждения команду исполняет сосед; иначе null.</param>
/// <param name="Code">Машинное имя отказа из <see cref="DeviceCommandErrorCodeNames"/>; у старых отказов его нет.</param>
public sealed record DeviceCommandResult(
    DeviceCommandStatus Status,
    DeviceCommandDto? Command = null,
    Guid? ExecutedByDeviceId = null,
    string? Error = null,
    string? Code = null)
{
    public static DeviceCommandResult BadRequest(string error, string? code = null) =>
        new(DeviceCommandStatus.BadRequest, Error: error, Code: code);

    public static DeviceCommandResult Conflict(string error, string? code = null) =>
        new(DeviceCommandStatus.Conflict, Error: error, Code: code);
}

/// <summary>
/// Команда сотрудника на ПК клуба («заблокировать», «перезагрузить», «на обслуживание»...): проверки,
/// что её можно отдать, и всё, что сервер делает сам, не дожидаясь агента. Право сотрудника на команду
/// проверяет вызывающий: от типа команды зависит, какое право нужно.
/// </summary>
public sealed class DeviceCommandService(
    PlatformDbContext dbContext,
    IDeviceCommandDispatchService commandDispatchService,
    IDeviceCommandStore commandStore,
    IHeartbeatSessionCommandPlanner sessionPlanner,
    EfDeviceBoundPlayerTokens deviceTokens,
    TimeProvider timeProvider)
{
    /// <param name="device">Отслеживаемая запись ПК: обслуживание пишется прямо в неё.</param>
    /// <param name="staff">Кто отдаёт команду: запоминается как поставивший на обслуживание.</param>
    public async Task<DeviceCommandResult> SendAsync(
        DeviceEntity device,
        CreateDeviceCommandRequest request,
        StaffContext staff,
        CancellationToken cancellationToken)
    {
        var deviceId = device.DeviceId;

        if (string.IsNullOrWhiteSpace(request.Type))
        {
            return DeviceCommandResult.BadRequest("Command type is required.");
        }

        if (request.Payload is null)
        {
            return DeviceCommandResult.BadRequest("Command payload is required.");
        }

        // Опечатка в типе раньше доезжала до агента и возвращалась «не умею» — в журнале
        // команда висела отправленной.
        if (!DeviceCommandPolicy.IsStaffCommand(request.Type))
        {
            return DeviceCommandResult.BadRequest(
                $"Unknown device command type '{request.Type}'.",
                DeviceCommandErrorCodeNames.UnknownType);
        }

        var payloadError = DeviceCommandPolicy.ValidatePayload(request.Type, request.Payload);
        if (payloadError is not null)
        {
            return DeviceCommandResult.BadRequest(payloadError, DeviceCommandErrorCodeNames.InvalidPayload);
        }

        var clientKey = string.IsNullOrWhiteSpace(request.IdempotencyKey) ? null : request.IdempotencyKey.Trim();
        if (clientKey is { Length: > DeviceCommandIdempotency.MaxClientKeyLength })
        {
            return DeviceCommandResult.BadRequest("Idempotency key is too long.", DeviceCommandErrorCodeNames.InvalidPayload);
        }

        var idempotencyKey = clientKey is null ? null : DeviceCommandIdempotency.Scope(deviceId, clientKey);
        if (idempotencyKey is not null
            && await commandStore.FindByIdempotencyKeyAsync(idempotencyKey, cancellationToken) is { } recorded)
        {
            // Повтор нажатия: команда уже записана и, возможно, уже исполнена. Ни обслуживание,
            // ни выход, ни журнал второй раз не трогаем — отдаём ту же команду.
            var expectedType = request.Type == DeviceCommandTypeNames.Wake
                ? DeviceCommandTypeNames.WakeNeighbor
                : request.Type;
            return recorded.Type == expectedType
                ? new DeviceCommandResult(DeviceCommandStatus.Replayed, recorded)
                : DeviceCommandResult.Conflict(
                    "The idempotency key was already used for another command.",
                    DeviceCommandErrorCodeNames.IdempotencyConflict);
        }

        if (device.EnrollmentState != DeviceEnrollmentStateNames.Approved)
        {
            return new DeviceCommandResult(DeviceCommandStatus.NotApproved, Error: "Device enrollment is not approved.");
        }

        // Чужую игру не выключают, не перезагружают и не уводят в обслуживание: сначала
        // закончить сессию, потом трогать машину.
        if (DeviceCommandPolicy.RequiresFreeDevice(request.Type)
            && await HasActiveDeviceSessionAsync(dbContext, device, cancellationToken))
        {
            return DeviceCommandResult.Conflict(
                "Device has an active, paused, or ending session.",
                DeviceCommandErrorCodeNames.ActiveSession);
        }

        // ПК без киоска — не игровое место: блокировать, писать игроку и уводить в обслуживание
        // некого и незачем. Питание и профиль защиты ему по-прежнему можно слать.
        if (device.KioskAbsentSinceUtc is not null && DeviceCommandPolicy.RequiresKiosk(request.Type))
        {
            return DeviceCommandResult.Conflict(
                "The kiosk is removed from this PC; it is not a gaming place.",
                DeviceCommandErrorCodeNames.KioskRemoved);
        }

        var targetDeviceId = deviceId;
        var commandRequest = request with { IdempotencyKey = idempotencyKey };
        // «Блокировать» посреди сессии закрывает экран, а не заканчивает визит. Решает это сервер:
        // присланное клиентом значение не в счёт.
        if (request.Type == DeviceCommandTypeNames.Lock)
        {
            var payload = new Dictionary<string, string>(request.Payload);
            payload.Remove(DeviceCommandPayloadNames.KeepSession);
            if (await dbContext.Sessions.AnyAsync(
                session => session.DeviceId == deviceId && SessionStateNames.Live.Contains(session.State),
                cancellationToken))
            {
                payload[DeviceCommandPayloadNames.KeepSession] = "true";
            }

            commandRequest = commandRequest with { Payload = payload };
        }

        if (request.Type == DeviceCommandTypeNames.Unlock)
        {
            commandRequest = commandRequest with
            {
                Payload = await sessionPlanner.WithSessionLeaseAsync(deviceId, request.Payload, cancellationToken)
            };
        }

        if (request.Type == DeviceCommandTypeNames.Wake)
        {
            // Спящему ПК команду не отдать: будит сосед по подсети волшебным пакетом.
            var wake = await DeviceWake.PlanAsync(dbContext, device, timeProvider, cancellationToken);
            if (wake.Error is not null)
            {
                return DeviceCommandResult.Conflict(wake.Error.Value.Message, wake.Error.Value.Code);
            }

            targetDeviceId = wake.HelperDeviceId;
            commandRequest = wake.Command! with { IdempotencyKey = idempotencyKey };
        }

        // Обслуживание запоминает сервер: по нему стойка не начнёт сессию, карта покажет машину
        // закрытой, а агент, пропустивший команду, догонит по сердцебиению.
        if (request.Type == DeviceCommandTypeNames.MaintenanceOn && device.MaintenanceSinceUtc is null)
        {
            // Повторное «на обслуживание» не переписывает, кто и когда: полоса на ПК и восемь
            // часов до автоснятия считаются от первого нажатия.
            device.MaintenanceSinceUtc = timeProvider.GetUtcNow();
            device.MaintenanceByStaffUserId = staff.StaffUserId == Guid.Empty ? null : staff.StaffUserId;
            device.MaintenanceByName = staff.DisplayName;
            await dbContext.SaveChangesAsync(cancellationToken);
        }
        else if (request.Type == DeviceCommandTypeNames.MaintenanceOff)
        {
            DeviceMaintenance.Clear(device);
            await dbContext.SaveChangesAsync(cancellationToken);
        }

        // Выход игрока гарантирует сервер, а не хост: погасшие токены не откроют аккаунт, даже
        // если хост команду не получил или её проигнорировал.
        if (request.Type == DeviceCommandTypeNames.SignOut)
        {
            await deviceTokens.RevokeForDeviceAsync(deviceId, cancellationToken);
        }

        // Неповторяемые команды едут только сердцебиением: оно же помечает их отданными. Через
        // SignalR и сердцебиение сразу агент получил бы перезагрузку дважды.
        var command = DeviceCommandPolicy.IsOneShot(commandRequest.Type)
            ? await commandDispatchService.EnqueueAsync(targetDeviceId, commandRequest, cancellationToken)
            : await commandDispatchService.DispatchAsync(targetDeviceId, commandRequest, cancellationToken);

        return new DeviceCommandResult(
            DeviceCommandStatus.Sent,
            command,
            ExecutedByDeviceId: targetDeviceId == deviceId ? null : targetDeviceId);
    }
}
