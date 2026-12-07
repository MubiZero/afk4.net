using AFK4.Platform.Api.Data;

namespace AFK4.Platform.Api.Devices;

/// <summary>
/// Жива ли машина — по времени последнего сердцебиения. Порогов три, и они разные намеренно:
/// у каждого своя цена ошибки.
/// <list type="bullet">
/// <item><see cref="IsOnline"/> — что видит человек (список устройств, карта зала, сводка):
/// порог <c>BranchDiagnosticsOptions.StaleHeartbeatSeconds</c>, 5 минут по умолчанию, чтобы короткий
/// сбой сети не красил зал в «нет связи».</item>
/// <item><see cref="AwakeWithin"/> — машине прямо сейчас отправят работу (передать пакет пробуждения
/// соседу, выключить по расписанию): нужен ПК, который работает сейчас, а не пять минут назад.</item>
/// <item><see cref="AsleepAfter"/> — кого будить по расписанию: лишний пакет пробуждения
/// работающему ПК ничего не делает, поэтому порог короче экранного.</item>
/// </list>
/// Платформенный пульс считает клуб молчащим по своей настройке
/// (<c>PlatformPulseOptions.AgentSilenceThresholdMinutes</c>, 15 минут): тревога на всю сеть не
/// должна срабатывать от перезагрузки одного ПК.
/// </summary>
public static class DeviceLiveness
{
    public static readonly TimeSpan AwakeWithin = TimeSpan.FromMinutes(1);

    public static readonly TimeSpan AsleepAfter = TimeSpan.FromMinutes(2);

    /// <summary>
    /// На связи ли машина для экранов.
    ///
    /// Флаг <c>IsOnline</c> в базе залипает: его ставит каждое сердцебиение, а снимают только
    /// руками при удалении устройства. Машина, у которой выдернули сеть или питание, оставалась
    /// «в сети» навсегда, поэтому правда — во времени последнего сердцебиения.
    /// </summary>
    public static bool IsOnline(DeviceEntity device, DateTimeOffset now, int staleHeartbeatSeconds) =>
        device.IsOnline
        && device.LastHeartbeatAtUtc is { } lastHeartbeatAtUtc
        && lastHeartbeatAtUtc >= now - TimeSpan.FromSeconds(staleHeartbeatSeconds);
}
