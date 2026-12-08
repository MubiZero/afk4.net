using System.Linq.Expressions;
using AFK4.Platform.Api.Data;
using AFK4.Shared.Contracts.Devices;

namespace AFK4.Platform.Api.Devices;

/// <summary>Как строка команды становится статусом для Панели; выражение, чтобы EF брал только нужные колонки.</summary>
public static class DeviceCommandStatusProjection
{
    public static readonly Expression<Func<DeviceCommandEntity, DeviceCommandStatusDto>> ToStatus = command =>
        new DeviceCommandStatusDto(
            command.DeviceId,
            command.CommandId,
            command.Type,
            command.Status,
            command.Message,
            command.CreatedAtUtc,
            command.UpdatedAtUtc,
            command.Outcome);
}
