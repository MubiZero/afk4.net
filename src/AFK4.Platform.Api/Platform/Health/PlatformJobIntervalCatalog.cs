using AFK4.Platform.Api.Loyalty;
using AFK4.Platform.Api.Devices;
using AFK4.Platform.Api.Media;
using AFK4.Platform.Api.Notifications;
using AFK4.Platform.Api.Outbox;
using AFK4.Platform.Api.Payments.Eskhata;
using AFK4.Platform.Api.Platform.Analytics;
using AFK4.Platform.Api.Platform.Billing;
using AFK4.Platform.Api.Players;
using AFK4.Platform.Api.Reservations;
using AFK4.Platform.Api.Sessions;
using Microsoft.Extensions.Options;

namespace AFK4.Platform.Api.Platform.Health;

/// <summary>
/// Единственный источник интервалов наблюдаемых заданий (<see cref="PlatformJobNames.Watched"/>).
/// И сторож (<see cref="PlatformHealthWatchJob"/>), и обзор здоровья строят снимок по одному
/// и тому же словарю — раньше он жил только внутри сторожа, и обзор рисковал завести свою,
/// неизбежно расходящуюся копию.
/// </summary>
public sealed class PlatformJobIntervalCatalog(
    IOptions<PlatformHealthOptions> healthOptions,
    IOptions<BillingOptions> billingOptions,
    IOptions<NotificationOptions> notificationOptions,
    IOptions<OutboxOptions> outboxOptions,
    AutoProtectionOptions autoProtectionOptions,
    ReservationNoShowOptions reservationNoShowOptions,
    ReservationRequestExpiryOptions reservationRequestExpiryOptions,
    DeviceMaintenanceExpiryOptions deviceMaintenanceExpiryOptions,
    ReputationSnapshotOptions reputationSnapshotOptions,
    IOptions<PlatformAnalyticsOptions> analyticsOptions)
{
    public IReadOnlyDictionary<string, TimeSpan> Build() => new Dictionary<string, TimeSpan>(StringComparer.Ordinal)
    {
        [PlatformJobNames.InvoiceGeneration] = billingOptions.Value.GenerationInterval,
        [PlatformJobNames.BillingOutbox] = outboxOptions.Value.PollInterval,
        [PlatformJobNames.NotificationDispatch] = notificationOptions.Value.PollInterval,
        [PlatformJobNames.DailySummary] = notificationOptions.Value.DailySummaryInterval,
        [PlatformJobNames.ScheduledReports] = notificationOptions.Value.ScheduledReportInterval,
        [PlatformJobNames.AutoProtection] = autoProtectionOptions.TickInterval,
        [PlatformJobNames.HealthWatch] = healthOptions.Value.WatchInterval,
        [PlatformJobNames.SubscriptionSnapshots] = analyticsOptions.Value.SnapshotInterval,
        [PlatformJobNames.BranchSnapshots] = analyticsOptions.Value.SnapshotInterval,
        [PlatformJobNames.ReservationNoShow] = reservationNoShowOptions.TickInterval,
        [PlatformJobNames.ReservationRequestExpiry] = reservationRequestExpiryOptions.TickInterval,
        [PlatformJobNames.DeviceMaintenanceExpiry] = deviceMaintenanceExpiryOptions.TickInterval,
        [PlatformJobNames.PlayerReminders] = notificationOptions.Value.PlayerReminderInterval,
        [PlatformJobNames.ReputationSnapshot] = reputationSnapshotOptions.TickInterval,
        [PlatformJobNames.BirthdayGifts] = BirthdayGiftHostedService.TickInterval,
        [PlatformJobNames.OrphanMediaSweep] = OrphanMediaSweepHostedService.TickInterval,
        [PlatformJobNames.EskhataReconciliation] = EskhataReconciliationHostedService.TickInterval,
        [PlatformJobNames.TelegramUpdates] = Notifications.Telegram.TelegramUpdatesJob.TickInterval,
        [PlatformJobNames.PcSchedule] = Devices.PcScheduleHostedService.TickInterval,
        [PlatformJobNames.DeviceOfflineAlerts] = Devices.DeviceOfflineAlertsHostedService.TickInterval
    };
}
