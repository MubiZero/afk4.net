using AFK4.Platform.Api.Data;
using AFK4.Platform.Api.Platform.Analytics;
using AFK4.Platform.Api.Audit;
using AFK4.Platform.Api.Shifts;
using AFK4.Shared.Contracts.Billing;
using AFK4.Shared.Contracts.Reports;
using AFK4.Shared.Contracts.Shifts;
using Microsoft.EntityFrameworkCore;

namespace AFK4.Platform.Api.Reports;

public sealed class OrganizationAdminReportService(
    PlatformDbContext dbContext,
    IReportService reports)
{
    private const int DetailLimit = 200;

    public async Task<OrganizationAdminSummaryReportDto> GetSummaryAsync(
        Guid organizationId, Guid branchId, DateOnly fromDate, DateOnly toDate, CancellationToken cancellationToken)
    {
        var period = await ResolvePeriodAsync(organizationId, branchId, fromDate, toDate, cancellationToken);
        var query = Query(period);
        var sales = await reports.GetSalesReportAsync(organizationId, branchId, query, cancellationToken);
        var gameplay = await reports.GetGameplayTimeReportAsync(organizationId, branchId, query, cancellationToken);
        var shifts = await reports.GetShiftReportAsync(organizationId, branchId, query, cancellationToken);

        var discrepancyAttention = shifts.Rows
            .Where(row => row.State == ShiftStateNames.Closed && row.Difference?.MinorUnits != 0)
            .Select(row => new OrganizationAdminReportAttentionDto(
                "shift_discrepancy", $"Shift {row.ShiftId:D}", "Closed shift cash discrepancy",
                row.ShiftId, row.Difference))
            .ToList();
        var criticalActions = new[] { AuditActionNames.RefundLedgerEntry, AuditActionNames.ManualLedgerCorrection, AuditActionNames.PayDebt, AuditActionNames.RefundPosSale, AuditActionNames.MoneyActionExecuted };
        var failedMoneyRecords = await dbContext.AuditRecords.AsNoTracking()
            .Where(row => row.OrganizationId == organizationId && row.BranchId == branchId &&
                row.CreatedAtUtc >= period.FromUtc && row.CreatedAtUtc < period.ToUtc &&
                row.Outcome == AuditOutcome.Denied && criticalActions.Contains(row.Action))
            .OrderByDescending(row => row.CreatedAtUtc)
            .ToListAsync(cancellationToken);
        var failedMoneyAttention = failedMoneyRecords.Select(row => new OrganizationAdminReportAttentionDto(
                "money_operation_failed", "Money operation needs review", row.Action,
                row.TargetId == null ? null : Guid.TryParse(row.TargetId, out var targetId) ? targetId : null,
                row.AmountMinorUnits == null ? null : new MoneyDto(CurrencyCodes.Default, row.AmountMinorUnits.Value)))
            .ToList();
        var attention = failedMoneyAttention.Concat(discrepancyAttention).ToList();
        var activeShift = await dbContext.Shifts.AsNoTracking()
            .Where(row => row.OrganizationId == organizationId && row.BranchId == branchId && row.State == ShiftStateNames.Open)
            .OrderByDescending(row => row.OpenedAtUtc)
            .FirstOrDefaultAsync(cancellationToken);
        // Открытая смена не пишет колонку ExpectedCashMinorUnits (это делает только закрытие) —
        // считаем тем же правилом, что и закрытие, а не отдаём хранимый 0.
        var activeShiftExpectedCashMinorUnits = activeShift is null
            ? 0
            : ShiftExpectedCash.Compute(
                activeShift,
                await dbContext.CashMovements.AsNoTracking().Where(movement => movement.ShiftId == activeShift.ShiftId).ToListAsync(cancellationToken),
                await dbContext.Payments.AsNoTracking().Where(payment => payment.ShiftId == activeShift.ShiftId).ToListAsync(cancellationToken),
                await dbContext.LedgerEntries.AsNoTracking().Where(entry => entry.ShiftId == activeShift.ShiftId).CashEntries(dbContext.LedgerEntries).ToListAsync(cancellationToken))
                .Expected;

        var trend = new List<OrganizationAdminRevenueTrendPointDto>(7);
        var trendFromDate = toDate.AddDays(-6);
        var trendPeriod = await ResolvePeriodAsync(organizationId, branchId, trendFromDate, toDate, cancellationToken);
        var trendGoods = await GoodsMoneyAsync(organizationId, branchId, trendPeriod, cancellationToken);
        var trendGameplay = await GameplayMoneyAsync(organizationId, branchId, trendPeriod, cancellationToken);
        var periodMoney = await GameplayMoneyAsync(organizationId, branchId, period, cancellationToken);
        var periodGameplay = GameplayTotals.Of(periodMoney.Where(row => !row.IsTournament));
        var periodTournaments = GameplayTotals.Of(periodMoney.Where(row => row.IsTournament));
        var periodPos = GoodsTotals.Of(await GoodsMoneyAsync(organizationId, branchId, period, cancellationToken));
        var trendTimeZone = TimeZoneInfo.FindSystemTimeZoneById(period.TimeZone);
        for (var offset = 6; offset >= 0; offset--)
        {
            var date = toDate.AddDays(-offset);
            var posRevenue = trendGoods.Where(row => BranchLocalTime.LocalDate(row.AtUtc, trendTimeZone) == date).Sum(row => row.AmountMinorUnits);
            var gameplayRevenue = trendGameplay.Where(row => BranchLocalTime.LocalDate(row.CreatedAtUtc, trendTimeZone) == date).Sum(row => row.Impact);
            trend.Add(new(date, Money(sales.NetSalesTotal.CurrencyCode, posRevenue + gameplayRevenue)));
        }

        return new OrganizationAdminSummaryReportDto(
            Dto(period), attention.Count, attention.Take(3).ToList(),
            new OrganizationAdminReportFiguresDto(
                Money(sales.NetSalesTotal.CurrencyCode, periodPos.Net + periodGameplay.Net + periodTournaments.Net),
                Money(sales.NetSalesTotal.CurrencyCode, periodGameplay.Net),
                Money(sales.NetSalesTotal.CurrencyCode, periodPos.Net), gameplay.TotalDurationSeconds,
                Money(sales.NetSalesTotal.CurrencyCode, periodTournaments.Net)),
            trend,
            activeShift is null ? null : new OrganizationAdminActiveShiftDto(
                activeShift.ShiftId, activeShift.OpenedByStaffUserId, activeShift.OpenedAtUtc,
                Money(activeShift.CurrencyCode, activeShiftExpectedCashMinorUnits), true));
    }

    /// <summary>
    /// Чистая выручка филиала за период — та же цифра, что «Сводка» (<see cref="GetSummaryAsync"/>); для
    /// сообщений, которым не нужна вся Сводка целиком.
    /// </summary>
    public async Task<long> GetNetRevenueMinorUnitsAsync(
        Guid organizationId, Guid branchId, DateOnly fromDate, DateOnly toDate, CancellationToken cancellationToken)
    {
        var period = await ResolvePeriodAsync(organizationId, branchId, fromDate, toDate, cancellationToken);
        return GoodsTotals.Of(await GoodsMoneyAsync(organizationId, branchId, period, cancellationToken)).Net
            + GameplayTotals.Of(await GameplayMoneyAsync(organizationId, branchId, period, cancellationToken)).Net;
    }

    public async Task<OrganizationAdminShiftCashReportDto> GetShiftCashAsync(
        Guid organizationId, Guid branchId, DateOnly fromDate, DateOnly toDate, CancellationToken cancellationToken)
    {
        var period = await ResolvePeriodAsync(organizationId, branchId, fromDate, toDate, cancellationToken);
        var query = Query(period);
        var shifts = await reports.GetShiftReportAsync(organizationId, branchId, query, cancellationToken);
        var cash = await reports.GetCashOperationReportAsync(organizationId, branchId, query, cancellationToken);
        return new OrganizationAdminShiftCashReportDto(Dto(period), shifts.Rows, cash.Rows, cash.CashInTotal, cash.CashOutTotal, cash.NetCashTotal);
    }

    public async Task<OrganizationAdminRevenueReportDto> GetRevenueAsync(
        Guid organizationId, Guid branchId, DateOnly fromDate, DateOnly toDate, CancellationToken cancellationToken)
    {
        var period = await ResolvePeriodAsync(organizationId, branchId, fromDate, toDate, cancellationToken);
        var (previousFrom, previousTo) = OrganizationAdminReportPeriod.PreviousOf(fromDate, toDate);
        var previousPeriod = await ResolvePeriodAsync(organizationId, branchId, previousFrom, previousTo, cancellationToken);
        var currentQuery = Query(period);
        var sales = await reports.GetSalesReportAsync(organizationId, branchId, currentQuery, cancellationToken);
        var gameplay = await reports.GetGameplayTimeReportAsync(organizationId, branchId, currentQuery, cancellationToken);
        var gameplayEntries = await GameplayMoneyAsync(organizationId, branchId, period, cancellationToken);
        var gameplayMoney = GameplayTotals.Of(gameplayEntries.Where(row => !row.IsTournament));
        var tournamentMoney = GameplayTotals.Of(gameplayEntries.Where(row => row.IsTournament));
        var previousEntries = await GameplayMoneyAsync(organizationId, branchId, previousPeriod, cancellationToken);
        var previousGameplayMoney = GameplayTotals.Of(previousEntries.Where(row => !row.IsTournament));
        var previousTournamentMoney = GameplayTotals.Of(previousEntries.Where(row => row.IsTournament));
        var payments = await PosMoneyAsync(organizationId, branchId, period, cancellationToken);
        var goods = await GoodsMoneyAsync(organizationId, branchId, period, cancellationToken);
        var posMoney = GoodsTotals.Of(goods);
        var previousPosMoney = GoodsTotals.Of(await GoodsMoneyAsync(organizationId, branchId, previousPeriod, cancellationToken));
        var net = posMoney.Net + gameplayMoney.Net + tournamentMoney.Net;
        var previousNet = previousPosMoney.Net + previousGameplayMoney.Net + previousTournamentMoney.Net;
        var difference = net - previousNet;
        decimal? percent = previousNet == 0 ? null : Math.Round(difference * 100m / Math.Abs(previousNet), 2);
        var currency = sales.NetSalesTotal.CurrencyCode;
        var staffIds = goods.Select(row => row.StaffUserId).Concat(gameplayEntries.Select(row => row.CreatedByStaffUserId)).Distinct().ToList();
        var staffNames = await dbContext.StaffUsers.AsNoTracking()
            .Where(row => row.OrganizationId == organizationId && staffIds.Contains(row.StaffUserId))
            .ToDictionaryAsync(row => row.StaffUserId, row => row.DisplayName, cancellationToken);
        var paymentMethods = payments.GroupBy(row => row.PaymentMethod)
            .Select(group => new OrganizationAdminRevenueBreakdownDto(group.Key, group.Key, Money(currency, group.Sum(row => row.AmountMinorUnits))))
            .OrderByDescending(row => row.Revenue.MinorUnits).ToList();
        // Бар, оплаченный при расчёте сессии, приходит одним платежом вместе с игрой, и по способам его не
        // разделить. Без этой строки разбивка не сходилась с выручкой бара.
        var withSession = posMoney.Net - payments.Sum(row => row.AmountMinorUnits);
        if (withSession != 0)
        {
            paymentMethods.Add(new(SessionCheckoutMethodKey, SessionCheckoutMethodKey, Money(currency, withSession)));
        }
        var operatorAmounts = goods.Select(row => (CreatedByStaffUserId: row.StaffUserId, row.AmountMinorUnits))
            .Concat(gameplayEntries.Select(row => (row.CreatedByStaffUserId, row.Impact)))
            .GroupBy(row => row.CreatedByStaffUserId)
            .Select(group => new OrganizationAdminRevenueBreakdownDto(group.Key.ToString("D"), staffNames.GetValueOrDefault(group.Key, "Staff"), Money(currency, group.Sum(row => row.Item2))))
            .OrderByDescending(row => row.Revenue.MinorUnits).ToList();

        return new OrganizationAdminRevenueReportDto(
            Dto(period),
            Money(currency, posMoney.Paid + gameplayMoney.Charged + tournamentMoney.Charged),
            Money(currency, posMoney.Refunded + gameplayMoney.Refunded + tournamentMoney.Refunded),
            Money(currency, net),
            Money(currency, gameplayMoney.Net),
            gameplay.TotalDurationSeconds,
            Money(currency, posMoney.Net),
            Money(currency, tournamentMoney.Net),
            new OrganizationAdminRevenueComparisonDto(Money(currency, previousNet), difference, percent),
            [
                new("gameplay", Money(currency, gameplayMoney.Net)),
                new("pos", Money(currency, posMoney.Net)),
                new("tournaments", Money(currency, tournamentMoney.Net))
            ],
            paymentMethods,
            operatorAmounts);
    }

    // Деньги — по дню, когда они прошли (решение владельца 2026-09-23). Одно правило на сводку,
    // «Выручку», тренд и разбивки по способам оплаты и кассирам. Раньше цифры брали продажи и
    // сессии, начатые в периоде, — возврат приписывался дню продажи, а возврат за игру не
    // вычитался вовсе, — тогда как тренд и разбивки считали движения денег по их дню. Неделя на
    // графике не сходилась с итогом той же недели. Время игры по-прежнему считается по сессиям:
    // это часы, а не деньги; список продаж — по-прежнему список продаж.
    //
    // Игра — записи журнала по BranchRevenue: игра, пакеты, неявки и возвраты за них.
    private Task<List<RevenueLedgerEntry>> GameplayMoneyAsync(
        Guid organizationId, Guid branchId, OrganizationAdminReportPeriod period, CancellationToken cancellationToken) =>
        dbContext.LedgerEntries.AsNoTracking()
            .Where(row => row.OrganizationId == organizationId && row.BranchId == branchId &&
                row.CreatedAtUtc >= period.FromUtc && row.CreatedAtUtc < period.ToUtc)
            .RevenueEntries(dbContext.LedgerEntries)
            .ToListAsync(cancellationToken);

    // Бар — чеки: сумма в день оплаты, минус та же сумма в день возврата (BranchRevenue.GoodsMovements).
    // Не платежи: бар, оплаченный при расчёте сессии, приходит одним платежом с игрой, привязанным к
    // сессии, а не к чеку, — по платежам с чеком он терялся из отчёта.
    private async Task<List<GoodsMovement>> GoodsMoneyAsync(
        Guid organizationId, Guid branchId, OrganizationAdminReportPeriod period, CancellationToken cancellationToken)
    {
        var sales = await dbContext.PosSales.AsNoTracking()
            .Where(row => row.OrganizationId == organizationId && row.BranchId == branchId &&
                ((row.PaidAtUtc >= period.FromUtc && row.PaidAtUtc < period.ToUtc) ||
                    (row.RefundedAtUtc >= period.FromUtc && row.RefundedAtUtc < period.ToUtc)))
            .Select(row => new { row.PaidAtUtc, row.RefundedAtUtc, row.TotalMinorUnits, row.CreatedByStaffUserId })
            .ToListAsync(cancellationToken);
        return sales
            .SelectMany(sale => BranchRevenue.GoodsMovements(sale.PaidAtUtc, sale.RefundedAtUtc, sale.TotalMinorUnits)
                .Select(movement => new GoodsMovement(movement.AtUtc, movement.AmountMinorUnits, sale.CreatedByStaffUserId)))
            .Where(movement => movement.AtUtc >= period.FromUtc && movement.AtUtc < period.ToUtc)
            .ToList();
    }

    private sealed record GoodsMovement(DateTimeOffset AtUtc, long AmountMinorUnits, Guid StaffUserId);

    private readonly record struct GoodsTotals(long Paid, long Refunded)
    {
        public long Net => Paid + Refunded;

        public static GoodsTotals Of(IEnumerable<GoodsMovement> movements)
        {
            long paid = 0, refunded = 0;
            foreach (var movement in movements)
            {
                if (movement.AmountMinorUnits < 0) refunded += movement.AmountMinorUnits;
                else paid += movement.AmountMinorUnits;
            }
            return new(paid, refunded);
        }
    }

    /// <summary>Строка разбивки «способ не выделить»: бар оплачен вместе со временем за ПК.</summary>
    public const string SessionCheckoutMethodKey = "session_checkout";

    // Оплаты по чекам — только для разбивки бара по способам оплаты.
    private Task<List<PaymentEntity>> PosMoneyAsync(
        Guid organizationId, Guid branchId, OrganizationAdminReportPeriod period, CancellationToken cancellationToken) =>
        dbContext.Payments.AsNoTracking()
            .Where(row => row.OrganizationId == organizationId && row.BranchId == branchId && row.PosSaleId != null &&
                row.CreatedAtUtc >= period.FromUtc && row.CreatedAtUtc < period.ToUtc)
            .ToListAsync(cancellationToken);

    private readonly record struct GameplayTotals(long Charged, long Refunded)
    {
        public long Net => Charged + Refunded;

        public static GameplayTotals Of(IEnumerable<RevenueLedgerEntry> entries)
        {
            long charged = 0, refunded = 0;
            foreach (var entry in entries)
            {
                var impact = entry.Impact;
                if (impact >= 0) charged += impact;
                else refunded += impact;
            }
            return new(charged, refunded);
        }
    }

    private async Task<OrganizationAdminReportPeriod> ResolvePeriodAsync(
        Guid organizationId, Guid branchId, DateOnly fromDate, DateOnly toDate, CancellationToken cancellationToken)
    {
        var timeZone = await dbContext.Branches.AsNoTracking()
            .Where(branch => branch.OrganizationId == organizationId && branch.BranchId == branchId)
            .Select(branch => branch.PreferredTimeZone)
            .SingleAsync(cancellationToken);
        return OrganizationAdminReportPeriod.Resolve(fromDate, toDate, timeZone);
    }

    private static ReportSearchQuery Query(OrganizationAdminReportPeriod period) =>
        new(period.FromUtc, period.ToUtc.AddTicks(-1), DetailLimit);

    private static OrganizationAdminReportPeriodDto Dto(OrganizationAdminReportPeriod period) =>
        new(period.FromDate, period.ToDate, period.TimeZone, period.FromUtc, period.ToUtc);

    private static MoneyDto Money(string currencyCode, long minorUnits) => new(currencyCode, minorUnits);
}
