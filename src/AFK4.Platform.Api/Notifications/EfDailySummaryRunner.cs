using System.Globalization;
using AFK4.Platform.Api.Audit;
using AFK4.Platform.Api.Data;
using AFK4.Platform.Api.Platform.Analytics;
using AFK4.Platform.Api.Platform.Billing;
using AFK4.Platform.Api.Reports;
using AFK4.Shared.Contracts.Billing;
using AFK4.Shared.Contracts.Notifications;
using AFK4.Shared.Contracts.Pos;
using AFK4.Shared.Contracts.Shifts;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Options;

namespace AFK4.Platform.Api.Notifications;

public sealed class EfDailySummaryRunner(
    PlatformDbContext dbContext,
    IOrganizationOwnerResolver ownerResolver,
    INotificationService notifications,
    OrganizationAdminReportService revenueReports,
    IOptions<NotificationOptions>? options = null) : IDailySummaryRunner
{
    private readonly string locale = (options?.Value ?? new NotificationOptions()).DefaultLocale;

    public async Task<int> RunAsync(DateTimeOffset now, CancellationToken cancellationToken)
    {
        // Сводка за деловой день, который уже закончился: «вчера» по часам филиала, а не по UTC и не по
        // одному поясу на всю платформу. В Душанбе (UTC+5) граница по UTC резала бы день в 05:00 и
        // записывала ночную выручку не в тот день.
        var enqueued = 0;
        foreach (var (timeZone, organizationIds) in await GroupOrganizationsByZoneAsync(cancellationToken))
        {
            var summaryDate = BranchLocalTime.LocalDate(now, timeZone).AddDays(-1);
            var windowStart = BranchLocalTime.StartOfDayUtc(summaryDate, timeZone);
            var windowEnd = BranchLocalTime.StartOfDayUtc(summaryDate.AddDays(1), timeZone);

            var saleOrgIds = await dbContext.PosSales
                .Where(sale => sale.State == PosSaleStateNames.Paid
                    && sale.PaidAtUtc >= windowStart && sale.PaidAtUtc < windowEnd
                    && organizationIds.Contains(sale.OrganizationId))
                .Select(sale => sale.OrganizationId)
                .Distinct()
                .ToListAsync(cancellationToken);

            var shiftOrgIds = await dbContext.Shifts
                .Where(shift => shift.State == ShiftStateNames.Closed
                    && shift.ClosedAtUtc >= windowStart && shift.ClosedAtUtc < windowEnd
                    && organizationIds.Contains(shift.OrganizationId))
                .Select(shift => shift.OrganizationId)
                .Distinct()
                .ToListAsync(cancellationToken);

            // A day with refunds/comps but no sales or shift closes is exactly what the owner wants flagged.
            var moneyOrgIds = await dbContext.LedgerEntries
                .Where(entry => entry.CreatedAtUtc >= windowStart && entry.CreatedAtUtc < windowEnd
                    && organizationIds.Contains(entry.OrganizationId)
                    && (entry.EntryType == LedgerEntryTypeNames.Refund
                        || entry.EntryType == LedgerEntryTypeNames.Reversal
                        || entry.EntryType == LedgerEntryTypeNames.ManualCorrection))
                .Select(entry => entry.OrganizationId)
                .Distinct()
                .ToListAsync(cancellationToken);

            // Выручка дня — не только бар: игра, пакеты и неявки тоже заслуживают сводки.
            var earnedOrgIds = await dbContext.LedgerEntries
                .Where(entry => entry.CreatedAtUtc >= windowStart && entry.CreatedAtUtc < windowEnd
                    && organizationIds.Contains(entry.OrganizationId)
                    && BranchRevenue.LedgerEntryTypes.Contains(entry.EntryType))
                .Select(entry => entry.OrganizationId)
                .Distinct()
                .ToListAsync(cancellationToken);

            var compOrgIds = await dbContext.AuditRecords
                .Where(record => record.Action == AuditActionNames.SessionComp
                    && record.CreatedAtUtc >= windowStart && record.CreatedAtUtc < windowEnd
                    && organizationIds.Contains(record.OrganizationId))
                .Select(record => record.OrganizationId)
                .Distinct()
                .ToListAsync(cancellationToken);

            foreach (var organizationId in saleOrgIds.Union(shiftOrgIds).Union(moneyOrgIds).Union(earnedOrgIds).Union(compOrgIds))
            {
                if (await TrySummarizeAsync(organizationId, summaryDate, windowStart, windowEnd, now, cancellationToken))
                {
                    enqueued++;
                }
            }
        }

        return enqueued;
    }

    // Сводка уходит владельцу одна на организацию, поэтому у организации один пояс: первого по
    // времени создания филиала.
    private async Task<List<(TimeZoneInfo Zone, List<Guid> OrganizationIds)>> GroupOrganizationsByZoneAsync(
        CancellationToken cancellationToken)
    {
        var branches = await dbContext.Branches.AsNoTracking()
            .Select(branch => new { branch.OrganizationId, branch.PreferredTimeZone, branch.CreatedAtUtc })
            .ToListAsync(cancellationToken);

        return branches
            .GroupBy(branch => branch.OrganizationId)
            .Select(group => (
                OrganizationId: group.Key,
                ZoneId: group.OrderBy(branch => branch.CreatedAtUtc).First().PreferredTimeZone))
            .GroupBy(organization => BranchLocalTime.ResolveZone(organization.ZoneId).Id)
            .Select(group => (
                Zone: BranchLocalTime.ResolveZone(group.Key),
                OrganizationIds: group.Select(organization => organization.OrganizationId).ToList()))
            .ToList();
    }

    private async Task<bool> TrySummarizeAsync(
        Guid organizationId,
        DateOnly summaryDate,
        DateTimeOffset windowStart,
        DateTimeOffset windowEnd,
        DateTimeOffset now,
        CancellationToken cancellationToken)
    {
        var recipient = await ownerResolver.ResolveAsync(organizationId, cancellationToken);
        if (recipient is null)
        {
            return false;
        }

        var sales = await dbContext.PosSales
            .Where(sale => sale.OrganizationId == organizationId
                && sale.State == PosSaleStateNames.Paid
                && sale.PaidAtUtc >= windowStart && sale.PaidAtUtc < windowEnd)
            .ToListAsync(cancellationToken);

        var shifts = await dbContext.Shifts
            .Where(shift => shift.OrganizationId == organizationId
                && shift.State == ShiftStateNames.Closed
                && shift.ClosedAtUtc >= windowStart && shift.ClosedAtUtc < windowEnd)
            .ToListAsync(cancellationToken);

        var moneyEntries = await dbContext.LedgerEntries
            .Where(entry => entry.OrganizationId == organizationId
                && entry.CreatedAtUtc >= windowStart && entry.CreatedAtUtc < windowEnd
                && (entry.EntryType == LedgerEntryTypeNames.Refund
                    || entry.EntryType == LedgerEntryTypeNames.Reversal
                    || entry.EntryType == LedgerEntryTypeNames.ManualCorrection))
            .ToListAsync(cancellationToken);

        var compAudits = await dbContext.AuditRecords
            .Where(record => record.OrganizationId == organizationId
                && record.Action == AuditActionNames.SessionComp
                && record.CreatedAtUtc >= windowStart && record.CreatedAtUtc < windowEnd)
            .ToListAsync(cancellationToken);

        var revenueMinorUnits = await NetRevenueAsync(organizationId, now, cancellationToken);
        var discrepancyTotalMinorUnits = shifts.Sum(shift => shift.DifferenceMinorUnits);
        var discrepancyCount = shifts.Count(shift => shift.DifferenceMinorUnits != 0);
        var currency = sales.FirstOrDefault()?.CurrencyCode
            ?? shifts.FirstOrDefault()?.CurrencyCode
            ?? moneyEntries.FirstOrDefault()?.CurrencyCode
            ?? CurrencyCodes.Default;

        // Reuse the §5.6 aggregator for the org-wide high-risk rollup (per-actor detail lives in the
        // on-demand owner-daily-summary report). Discrepancy stays in its own tokens above.
        var antiFraud = OwnerDailySummaryAggregator.Build(
            summaryDate, currency, moneyEntries, compAudits, [], new Dictionary<Guid, string>());

        var request = new NotificationRequest(
            TemplateKey: NotificationTemplateKeys.OwnerDailySummary,
            Category: NotificationCategory.Digest,
            Recipient: new NotificationRecipient(
                Locale: string.Empty,
                EmailAddress: recipient.Email,
                StaffUserId: recipient.StaffUserId),
            Tokens: new Dictionary<string, string>
            {
                ["displayName"] = recipient.DisplayName,
                ["organizationName"] = recipient.OrganizationName,
                ["date"] = ReportMoney.Date(summaryDate),
                ["revenue"] = ReportMoney.Format(revenueMinorUnits, currency, locale),
                ["salesCount"] = sales.Count.ToString(CultureInfo.InvariantCulture),
                ["shiftsClosed"] = shifts.Count.ToString(CultureInfo.InvariantCulture),
                ["discrepancyCount"] = discrepancyCount.ToString(CultureInfo.InvariantCulture),
                ["discrepancyTotal"] = ReportMoney.Format(discrepancyTotalMinorUnits, currency, locale, signed: true),
                ["refundTotal"] = ReportMoney.Format(antiFraud.TotalRefundMinorUnits, currency, locale),
                ["compCount"] = antiFraud.TotalCompCount.ToString(CultureInfo.InvariantCulture),
                ["compValueTotal"] = ReportMoney.Format(antiFraud.TotalCompValueMinorUnits, currency, locale),
                ["manualCorrectionTotal"] = ReportMoney.Format(antiFraud.TotalManualCorrectionMinorUnits, currency, locale),
                ["writeOffTotal"] = ReportMoney.Format(antiFraud.TotalWriteOffMinorUnits, currency, locale),
            },
            IdempotencyKey: $"daily-summary:{organizationId:N}:{summaryDate:yyyy-MM-dd}",
            OrganizationId: organizationId);

        await notifications.SendAsync(request, cancellationToken);
        return true;
    }

    // Выручка — не своя формула, а «Сводка» (<see cref="OrganizationAdminReportService"/>) каждого филиала за
    // его собственные «вчера»: цифра в письме совпадает с цифрой в Панели.
    private async Task<long> NetRevenueAsync(Guid organizationId, DateTimeOffset now, CancellationToken cancellationToken)
    {
        var branches = await dbContext.Branches.AsNoTracking()
            .Where(branch => branch.OrganizationId == organizationId)
            .Select(branch => new { branch.BranchId, branch.PreferredTimeZone })
            .ToListAsync(cancellationToken);

        var total = 0L;
        foreach (var branch in branches)
        {
            var day = BranchLocalTime.LocalDate(now, BranchLocalTime.ResolveZone(branch.PreferredTimeZone)).AddDays(-1);
            total += await revenueReports.GetNetRevenueMinorUnitsAsync(organizationId, branch.BranchId, day, day, cancellationToken);
        }

        return total;
    }
}
