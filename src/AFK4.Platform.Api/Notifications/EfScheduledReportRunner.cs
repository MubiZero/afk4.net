using System.Globalization;
using System.Text;
using AFK4.Localization;
using AFK4.Platform.Api.Data;
using AFK4.Platform.Api.Platform.Analytics;
using AFK4.Platform.Api.Reports;
using AFK4.Shared.Contracts.Notifications;
using AFK4.Shared.Contracts.Reports;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Options;

namespace AFK4.Platform.Api.Notifications;

public sealed class EfScheduledReportRunner(
    PlatformDbContext dbContext,
    IReportService reportService,
    IOrganizationOwnerResolver ownerResolver,
    INotificationService notifications,
    IOptions<NotificationOptions>? options = null) : IScheduledReportRunner
{
    private readonly string locale = (options?.Value ?? new NotificationOptions()).DefaultLocale;

    private static readonly IReadOnlyDictionary<string, IReadOnlyDictionary<string, string>> Catalogs =
        LocalizationService.ReadEmbeddedCatalogs();

    public async Task<int> RunAsync(DateTimeOffset now, CancellationToken cancellationToken)
    {
        var due = await dbContext.ReportSchedules
            .Where(schedule => schedule.IsActive && schedule.NextRunUtc <= now)
            .ToListAsync(cancellationToken);

        var enqueued = 0;
        foreach (var schedule in due)
        {
            if (await TryDeliverAsync(schedule, now, cancellationToken))
            {
                enqueued++;
            }

            schedule.LastRunUtc = now;
            schedule.NextRunUtc = AdvanceFrom(now, schedule.Frequency);
            schedule.UpdatedAtUtc = now;
        }

        if (due.Count > 0)
        {
            await dbContext.SaveChangesAsync(cancellationToken);
        }

        return enqueued;
    }

    private async Task<bool> TryDeliverAsync(ReportScheduleEntity schedule, DateTimeOffset now, CancellationToken cancellationToken)
    {
        // «За вчера» — это вчера по часам клуба: сутки по UTC резали бы ночь пополам.
        var zone = BranchLocalTime.ResolveZone(await dbContext.Branches
            .AsNoTracking()
            .Where(branch => branch.BranchId == schedule.BranchId)
            .Select(branch => branch.PreferredTimeZone)
            .SingleOrDefaultAsync(cancellationToken));
        var (firstDay, endDay) = Window(BranchLocalTime.LocalDate(now, zone), schedule.Frequency);
        var windowStart = BranchLocalTime.StartOfDayUtc(firstDay, zone);
        var windowEnd = BranchLocalTime.StartOfDayUtc(endDay, zone);

        var csv = await GenerateCsvAsync(schedule, windowStart, windowEnd, cancellationToken);
        if (csv is null)
        {
            return false;
        }

        var recipient = await ownerResolver.ResolveAsync(schedule.OrganizationId, cancellationToken);
        if (recipient is null)
        {
            return false;
        }

        var windowDate = firstDay.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture);
        var request = new NotificationRequest(
            TemplateKey: NotificationTemplateKeys.ScheduledReport,
            Category: NotificationCategory.Digest,
            Recipient: new NotificationRecipient(
                Locale: string.Empty,
                EmailAddress: recipient.Email,
                StaffUserId: recipient.StaffUserId),
            Tokens: new Dictionary<string, string>
            {
                ["displayName"] = recipient.DisplayName,
                ["organizationName"] = recipient.OrganizationName,
                ["reportType"] = ReportName(schedule.ReportType),
                ["periodStart"] = ReportMoney.Date(firstDay),
                // Последний день периода, а не полночь следующего.
                ["periodEnd"] = ReportMoney.Date(endDay.AddDays(-1)),
            },
            IdempotencyKey: $"report-scheduled:{schedule.ReportScheduleId:N}:{windowDate}",
            OrganizationId: schedule.OrganizationId,
            BranchId: schedule.BranchId,
            Attachments:
            [
                new NotificationAttachment(
                    FileName: $"{schedule.ReportType}_{windowDate}.csv",
                    ContentType: "text/csv",
                    Content: Encoding.UTF8.GetBytes(csv)),
            ]);

        await notifications.SendAsync(request, cancellationToken);
        return true;
    }

    private async Task<string?> GenerateCsvAsync(
        ReportScheduleEntity schedule,
        DateTimeOffset windowStart,
        DateTimeOffset windowEnd,
        CancellationToken cancellationToken)
    {
        var query = new ReportSearchQuery(windowStart, windowEnd, null);
        return schedule.ReportType switch
        {
            ScheduledReportTypeNames.Shifts =>
                ReportCsvExporter.ExportShiftReport(await reportService.GetShiftReportAsync(schedule.OrganizationId, schedule.BranchId, query, cancellationToken)),
            ScheduledReportTypeNames.Sales =>
                ReportCsvExporter.ExportSalesReport(await reportService.GetSalesReportAsync(schedule.OrganizationId, schedule.BranchId, query, cancellationToken)),
            ScheduledReportTypeNames.GameplayTime =>
                ReportCsvExporter.ExportGameplayTimeReport(await reportService.GetGameplayTimeReportAsync(schedule.OrganizationId, schedule.BranchId, query, cancellationToken)),
            ScheduledReportTypeNames.CashOperations =>
                ReportCsvExporter.ExportCashOperationReport(await reportService.GetCashOperationReportAsync(schedule.OrganizationId, schedule.BranchId, query, cancellationToken)),
            ScheduledReportTypeNames.OperatorActions =>
                ReportCsvExporter.ExportOperatorActionReport(await reportService.GetOperatorActionReportAsync(schedule.OrganizationId, schedule.BranchId, query, cancellationToken)),
            _ => null,
        };
    }

    /// <summary>Название отчёта тем же словом, что в Панели, а не внутренним кодом.</summary>
    private string ReportName(string reportType)
    {
        var parts = reportType.Split('_');
        var key = "op.reports.schedule.type." + parts[0]
            + string.Concat(parts.Skip(1).Select(part => char.ToUpperInvariant(part[0]) + part[1..]));
        var catalog = Catalogs.GetValueOrDefault(locale) ?? Catalogs["ru"];
        return catalog.GetValueOrDefault(key) ?? reportType;
    }

    /// <summary>Дни периода: с первого по конец (не включая), до сегодняшнего дня клуба.</summary>
    private static (DateOnly Start, DateOnly End) Window(DateOnly today, string frequency) =>
        (frequency switch
        {
            ReportScheduleFrequencyNames.Weekly => today.AddDays(-7),
            ReportScheduleFrequencyNames.Monthly => today.AddMonths(-1),
            _ => today.AddDays(-1),
        }, today);

    private static DateTimeOffset AdvanceFrom(DateTimeOffset now, string frequency)
    {
        // Запуск — в полночь UTC, то есть в 05:00 по Душанбе: день клуба к этому часу уже закончен.
        var end = new DateTimeOffset(now.UtcDateTime.Date, TimeSpan.Zero);
        return frequency switch
        {
            ReportScheduleFrequencyNames.Weekly => end.AddDays(7),
            ReportScheduleFrequencyNames.Monthly => end.AddMonths(1),
            _ => end.AddDays(1),
        };
    }
}
