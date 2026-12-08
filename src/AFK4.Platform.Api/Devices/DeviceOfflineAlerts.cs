using AFK4.Platform.Api.Data;
using AFK4.Platform.Api.Notifications.Telegram;
using AFK4.Platform.Api.Platform.Health;
using AFK4.Shared.Contracts.Devices;
using AFK4.Shared.Contracts.Install;
using Microsoft.EntityFrameworkCore;

namespace AFK4.Platform.Api.Devices;

/// <summary>
/// «Нет связи с ПК» владельцу в Telegram. Судит по свежести сердцебиения (<see cref="DeviceLiveness"/>), а не по залипающему
/// флагу <c>IsOnline</c>. Чтобы не засыпать сообщениями:
/// <list type="bullet">
/// <item>ПК должен молчать <see cref="SilentFor"/>: короткий сбой сети и перезагрузка не в счёт;</item>
/// <item>одно молчание — одно сообщение: пока на ПК стоит отметка <c>OfflineAlertedAtUtc</c>, о нём больше не пишут,
/// первое же сердцебиение отметку снимает (мигающий ПК даёт сообщение на каждое долгое молчание, а не на каждый обрыв);</item>
/// <item>ПК, пропавшие почти разом (<see cref="PowerOutage.SameOutageWindow"/>), — одна группа и одно сообщение, а ждём их
/// <see cref="SilentTogetherFor"/>: так отключение света во всём клубе успевает закончиться, и о нём скажет
/// <see cref="PowerOutage"/> по возвращению ПК, а не N тревог «нет связи»;</item>
/// <item>выключенные командой (расписание, «выключить» в Панели) и стоящие на обслуживании молчат по делу.</item>
/// </list>
/// Сообщения о возвращении связи нет: после отключения света о нём и так пишет <see cref="PowerOutage"/>, а владельцу,
/// который проверил питание, достаточно увидеть ПК зелёным на карте зала.
/// </summary>
public sealed class DeviceOfflineAlerts(PlatformDbContext dbContext, TelegramReports reports, TimeProvider clock)
{
    public static readonly TimeSpan SilentFor = TimeSpan.FromMinutes(10);

    public static readonly TimeSpan SilentTogetherFor = TimeSpan.FromMinutes(30);

    /// <summary>С какой тишины ПК вообще считается пропавшим: чтобы увидеть, что рядом пропал ещё один.</summary>
    private static readonly TimeSpan CountedSilentFor = TimeSpan.FromMinutes(5);

    /// <summary>Молчавшие дольше не оповещаем: списанный ПК или клуб, которого давно нет, не повод будить владельца.</summary>
    private static readonly TimeSpan GivenUpAfter = TimeSpan.FromHours(3);

    /// <summary>Команда «выключить» отдана в пределах этого срока до последнего сердцебиения: ПК выключили, он не пропал.</summary>
    private const int ShutdownBeforeLastSeenMinutes = 10;

    public async Task<int> RunOnceAsync(CancellationToken cancellationToken)
    {
        var now = clock.GetUtcNow();
        var aliveSince = now - DeviceLiveness.AwakeWithin;
        foreach (var back in await dbContext.Devices
            .Where(device => device.OfflineAlertedAtUtc != null && device.LastHeartbeatAtUtc >= aliveSince)
            .ToListAsync(cancellationToken))
        {
            back.OfflineAlertedAtUtc = null;
        }

        await dbContext.SaveChangesAsync(cancellationToken);

        var silentSince = now - CountedSilentFor;
        var notBefore = now - GivenUpAfter;
        var silent = await dbContext.Devices
            .Where(device => device.Role == DeviceRoleNames.GamingPc
                && device.EnrollmentState == DeviceEnrollmentStateNames.Approved
                && device.MaintenanceSinceUtc == null
                && device.OfflineAlertedAtUtc == null
                && device.LastHeartbeatAtUtc <= silentSince
                && device.LastHeartbeatAtUtc >= notBefore
                && !dbContext.DeviceCommands.Any(command => command.DeviceId == device.DeviceId
                    && command.Type == DeviceCommandTypeNames.Shutdown
                    && command.CreatedAtUtc.AddMinutes(ShutdownBeforeLastSeenMinutes) >= device.LastHeartbeatAtUtc))
            .OrderBy(device => device.LastHeartbeatAtUtc)
            .ToListAsync(cancellationToken);

        var alerted = 0;
        foreach (var branch in silent.GroupBy(device => device.BranchId))
        {
            foreach (var group in Groups(branch.ToList()))
            {
                var wait = group.Count > 1 ? SilentTogetherFor : SilentFor;
                if (group[^1].LastHeartbeatAtUtc > now - wait)
                {
                    continue;
                }

                await reports.DevicesOfflineAsync(group[0].OrganizationId, branch.Key, group, cancellationToken);
                foreach (var device in group)
                {
                    device.OfflineAlertedAtUtc = now;
                }

                await dbContext.SaveChangesAsync(cancellationToken);
                alerted += group.Count;
            }
        }

        return alerted;
    }

    /// <summary>Цепочки ПК, чьи последние сердцебиения идут друг за другом не реже, чем раз в <see cref="PowerOutage.SameOutageWindow"/>.</summary>
    private static List<List<DeviceEntity>> Groups(List<DeviceEntity> byLastSeen)
    {
        var groups = new List<List<DeviceEntity>>();
        foreach (var device in byLastSeen)
        {
            if (groups.Count > 0 && device.LastHeartbeatAtUtc - groups[^1][^1].LastHeartbeatAtUtc <= PowerOutage.SameOutageWindow)
            {
                groups[^1].Add(device);
            }
            else
            {
                groups.Add([device]);
            }
        }

        return groups;
    }
}

public sealed class DeviceOfflineAlertsHostedService(
    IServiceProvider serviceProvider,
    TimeProvider timeProvider,
    ILogger<DeviceOfflineAlertsHostedService> logger)
    : PlatformPeriodicJob(serviceProvider, timeProvider, logger)
{
    public static readonly TimeSpan TickInterval = TimeSpan.FromMinutes(1);

    protected override string JobName => PlatformJobNames.DeviceOfflineAlerts;

    protected override TimeSpan Interval => TickInterval;

    protected override Task<int> TickAsync(IServiceProvider scopedServices, CancellationToken cancellationToken) =>
        scopedServices.GetRequiredService<DeviceOfflineAlerts>().RunOnceAsync(cancellationToken);
}
