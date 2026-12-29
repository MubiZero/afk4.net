using AFK4.Platform.Api.Platform.Health;

namespace AFK4.Platform.Api.Sessions;

/// <summary>
/// Periodically runs <see cref="AutoProtectionRunner"/> to warn/lock sessions that
/// hit a fixed time-out or an open-tab credit limit.
/// </summary>
public sealed class AutoProtectionHostedService(
    IServiceProvider serviceProvider,
    AutoProtectionOptions options,
    TimeProvider timeProvider,
    ILogger<AutoProtectionHostedService> logger)
    : PlatformPeriodicJob(serviceProvider, timeProvider, logger)
{
    protected override string JobName => PlatformJobNames.AutoProtection;

    protected override TimeSpan Interval => options.TickInterval;

    protected override Task<int> TickAsync(IServiceProvider scopedServices, CancellationToken cancellationToken)
    {
        return RunAsync(scopedServices, cancellationToken);
    }

    private static async Task<int> RunAsync(IServiceProvider scopedServices, CancellationToken cancellationToken)
    {
        // Время после отключения света — раньше защиты: она не должна запереть ПК по старому концу.
        var returned = await scopedServices.GetRequiredService<AFK4.Platform.Api.Devices.PowerOutage>().SweepAsync(cancellationToken);
        return returned + await scopedServices.GetRequiredService<AutoProtectionRunner>().RunOnceAsync(cancellationToken);
    }
}
