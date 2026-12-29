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
        // Окно — сутки филиала, а не UTC: иначе ночная выручка уезжала в соседнее письмо.
        var timeZone = await dbContext.Branches.AsNoTracking()
            .Where(branch => branch.OrganizationId == schedule.OrganizationId && branch.BranchId == schedule.BranchId)
            .Select(branch => branch.PreferredTimeZone)
            .SingleOrDefaultAsync(cancellationToken);
        var period = Window(now, schedule.Frequency, timeZone ?? "Asia/Dushanbe");

        var csv = await GenerateCsvAsync(schedule, period, cancellationToken);
        if (csv is null)
        {
            return false;
        }

        var recipient = await ownerResolver.ResolveAsync(schedule.OrganizationId, cancellationToken);
        if (recipient is null)
        {
            return false;
        }

        var windowDate = period.FromDate.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture);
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
                ["periodStart"] = ReportMoney.Date(period.FromDate),
                ["periodEnd"] = ReportMoney.Date(period.ToDate),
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
        OrganizationAdminReportPeriod period,
        CancellationToken cancellationToken)
    {
        var (organizationId, branchId) = (schedule.OrganizationId, schedule.BranchId);
        var query = new ReportSearchQuery(period.FromUtc, period.ToUtc.AddTicks(-1), null, All: true);
        var text = await ReportCsvContext.LoadAsync(dbContext, organizationId, branchId, locale: null, cancellationToken);
        return schedule.ReportType switch
        {
            ScheduledReportTypeNames.Shifts =>
                ReportCsvExporter.ExportShiftReport(await reportService.GetShiftReportAsync(organizationId, branchId, query, cancellationToken), text),
            ScheduledReportTypeNames.Sales =>
                ReportCsvExporter.ExportSalesReport(await reportService.GetSalesReportAsync(organizationId, branchId, query, cancellationToken), text),
            ScheduledReportTypeNames.GameplayTime =>
                ReportCsvExporter.ExportGameplayTimeReport(await reportService.GetGameplayTimeReportAsync(organizationId, branchId, query, cancellationToken), text),
            ScheduledReportTypeNames.CashOperations =>
                ReportCsvExporter.ExportCashOperationReport(await reportService.GetCashOperationReportAsync(organizationId, branchId, query, cancellationToken), text),
            ScheduledReportTypeNames.OperatorActions =>
                ReportCsvExporter.ExportOperatorActionReport(await reportService.GetOperatorActionReportAsync(organizationId, branchId, query, cancellationToken), text),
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

    private static OrganizationAdminReportPeriod Window(DateTimeOffset now, string frequency, string timeZoneId)
    {
        var today = BranchLocalTime.LocalDate(now, BranchLocalTime.ResolveZone(timeZoneId));
        var from = frequency switch
        {
            ReportScheduleFrequencyNames.Weekly => today.AddDays(-7),
            ReportScheduleFrequencyNames.Monthly => today.AddMonths(-1),
            _ => today.AddDays(-1),
        };
        return OrganizationAdminReportPeriod.Resolve(from, today.AddDays(-1), timeZoneId);
    }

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
