using AFK4.Platform.Api.Diagnostics;
using Microsoft.Extensions.Options;

namespace AFK4.Platform.Api.Endpoints;

/// <summary>
/// Во что упирается ответ «на связи ли машина»: текущее время и допустимая давность последнего
/// сердцебиения. Пара ходит вместе, чтобы список устройств, карточка и карта зала не разошлись
/// в том, кого считать живым.
/// </summary>
public readonly record struct DeviceOnlineWindow(DateTimeOffset NowUtc, int StaleHeartbeatSeconds)
{
    public static DeviceOnlineWindow At(DateTimeOffset nowUtc, BranchDiagnosticsOptions options) =>
        new(nowUtc, options.StaleHeartbeatSeconds);

    public static DeviceOnlineWindow At(DateTimeOffset nowUtc, IOptions<BranchDiagnosticsOptions> options) =>
        At(nowUtc, options.Value);
}
