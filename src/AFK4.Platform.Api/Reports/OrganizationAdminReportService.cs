using AFK4.Platform.Api.Data;
using AFK4.Platform.Api.Platform.Analytics;
using AFK4.Platform.Api.Audit;
using AFK4.Platform.Api.Shifts;
using AFK4.Shared.Contracts.Billing;
using AFK4.Shared.Contracts.Payments;
using AFK4.Shared.Contracts.Reports;
using AFK4.Shared.Contracts.Shifts;
using Microsoft.EntityFrameworkCore;

namespace AFK4.Platform.Api.Reports;

public sealed class OrganizationAdminReportService(
    PlatformDbContext dbContext,
    IReportService reports)
{
    public async Task<OrganizationAdminSummaryReportDto> GetSummaryAsync(
        Guid organizationId, Guid branchId, DateOnly fromDate, DateOnly toDate, CancellationToken cancellationToken)
    {
        var period = await ResolvePeriodAsync(organizationId, branchId, fromDate, toDate, cancellationToken);
        var query = Query(period);
        var currency = await reports.ResolveSalesCurrencyAsync(organizationId, branchId, query, cancellationToken);
        var played = await reports.GetPlayedSecondsAsync(organizationId, branchId, query, cancellationToken);
        var shifts = await reports.GetShiftReportAsync(organizationId, branchId, query, cancellationToken);

        // Расхождение относится ко дню закрытия: ночная смена открыта вчера, а недостача — сегодняшняя.
        var discrepancyAttention = shifts.Rows
            .Where(row => row.State == ShiftStateNames.Closed && row.Difference?.MinorUnits != 0 &&
                row.ClosedAtUtc >= period.FromUtc && row.ClosedAtUtc < period.ToUtc)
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
        var trendGoods = await GoodsMovementsAsync(organizationId, branchId, trendPeriod, cancellationToken);
        var trendGameplay = await GameplayEntriesAsync(organizationId, branchId, trendPeriod, cancellationToken);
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
            trend.Add(new(date, Money(currency, posRevenue + gameplayRevenue)));
        }

        return new OrganizationAdminSummaryReportDto(
            Dto(period), attention.Count, attention.Take(3).ToList(),
            new OrganizationAdminReportFiguresDto(
                Money(currency, periodPos.Net + periodGameplay.Net + periodTournaments.Net),
                Money(currency, periodGameplay.Net),
                Money(currency, periodPos.Net), played.Seconds,
                Money(currency, periodTournaments.Net)),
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

    /// <param name="full">Для выгрузки: вместе со всеми кассовыми операциями периода. Экрану хватает
    /// последних 200: выбранную смену он читает целиком по <c>reports/cash-operations?shiftId=</c>, а эти
    /// строки показывает только Панель прошлой сборки.</param>
    public async Task<OrganizationAdminShiftCashReportDto> GetShiftCashAsync(
        Guid organizationId, Guid branchId, DateOnly fromDate, DateOnly toDate, CancellationToken cancellationToken,
        bool full = false)
    {
        var period = await ResolvePeriodAsync(organizationId, branchId, fromDate, toDate, cancellationToken);
        var shifts = await reports.GetShiftReportAsync(organizationId, branchId, Query(period), cancellationToken);
        var cash = await reports.GetCashOperationReportAsync(organizationId, branchId,
            full ? Query(period) : Query(period) with { All = false, Limit = 200 }, cancellationToken);
        return new OrganizationAdminShiftCashReportDto(
            Dto(period), shifts.Rows, cash.Rows, cash.CashInTotal, cash.CashOutTotal, cash.NetCashTotal);
    }

    public async Task<OrganizationAdminRevenueReportDto> GetRevenueAsync(
        Guid organizationId, Guid branchId, DateOnly fromDate, DateOnly toDate, CancellationToken cancellationToken)
    {
        var period = await ResolvePeriodAsync(organizationId, branchId, fromDate, toDate, cancellationToken);
        var (previousFrom, previousTo) = OrganizationAdminReportPeriod.PreviousOf(fromDate, toDate);
        var previousPeriod = await ResolvePeriodAsync(organizationId, branchId, previousFrom, previousTo, cancellationToken);
        var currentQuery = Query(period);
        var currency = await reports.ResolveSalesCurrencyAsync(organizationId, branchId, currentQuery, cancellationToken);
        var played = await reports.GetPlayedSecondsAsync(organizationId, branchId, currentQuery, cancellationToken);
        var gameplayEntries = await GameplayMoneyAsync(organizationId, branchId, period, cancellationToken);
        var gameplayMoney = GameplayTotals.Of(gameplayEntries.Where(row => !row.IsTournament));
        var tournamentMoney = GameplayTotals.Of(gameplayEntries.Where(row => row.IsTournament));
        var previousEntries = await GameplayMoneyAsync(organizationId, branchId, previousPeriod, cancellationToken);
        var previousGameplayMoney = GameplayTotals.Of(previousEntries.Where(row => !row.IsTournament));
        var previousTournamentMoney = GameplayTotals.Of(previousEntries.Where(row => row.IsTournament));
        var goods = await GoodsMoneyAsync(organizationId, branchId, period, cancellationToken);
        var posMoney = GoodsTotals.Of(goods);
        var previousPosMoney = GoodsTotals.Of(await GoodsMoneyAsync(organizationId, branchId, previousPeriod, cancellationToken));
        var net = posMoney.Net + gameplayMoney.Net + tournamentMoney.Net;
        var previousNet = previousPosMoney.Net + previousGameplayMoney.Net + previousTournamentMoney.Net;
        var difference = net - previousNet;
        decimal? percent = previousNet == 0 ? null : Math.Round(difference * 100m / Math.Abs(previousNet), 2);
        var staffIds = goods.Select(row => row.StaffUserId).Concat(gameplayEntries.Select(row => row.CreatedByStaffUserId)).Distinct().ToList();
        var staffNames = await dbContext.StaffUsers.AsNoTracking()
            .Where(row => row.OrganizationId == organizationId && staffIds.Contains(row.StaffUserId))
            .ToDictionaryAsync(row => row.StaffUserId, row => row.DisplayName, cancellationToken);
        var paymentMethods = (await GoodsByPaymentMethodAsync(organizationId, branchId, period, posMoney.Net, cancellationToken))
            .Select(row => new OrganizationAdminRevenueBreakdownDto(row.Key, row.Key, Money(currency, row.Value)))
            .OrderByDescending(row => row.Revenue.MinorUnits).ToList();
        var operatorAmounts = goods.Select(row => (CreatedByStaffUserId: row.StaffUserId, row.AmountMinorUnits))
            .Concat(gameplayEntries.Select(row => (row.CreatedByStaffUserId, row.Impact)))
            .GroupBy(row => row.CreatedByStaffUserId)
            .Select(group => new OrganizationAdminRevenueBreakdownDto(group.Key.ToString("D"), SystemActorIds.ResolveDisplayName(group.Key, staffNames), Money(currency, group.Sum(row => row.Item2))))
            .OrderByDescending(row => row.Revenue.MinorUnits).ToList();

        return new OrganizationAdminRevenueReportDto(
            Dto(period),
            Money(currency, posMoney.Paid + gameplayMoney.Charged + tournamentMoney.Charged),
            Money(currency, posMoney.Refunded + gameplayMoney.Refunded + tournamentMoney.Refunded),
            Money(currency, net),
            Money(currency, gameplayMoney.Net),
            played.Seconds,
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
    // Игра — записи журнала по BranchRevenue: игра, пакеты, неявки и возвраты за них. Итоги за период
    // складывает база.
    private Task<List<RevenueLedgerEntry>> GameplayMoneyAsync(
        Guid organizationId, Guid branchId, OrganizationAdminReportPeriod period, CancellationToken cancellationToken) =>
        LedgerIn(organizationId, branchId, period).RevenueTotalsAsync(dbContext.LedgerEntries, cancellationToken);

    // Построчно — только для тренда: ему нужен день каждой записи, и окно всегда семь дней.
    private Task<List<RevenueLedgerEntry>> GameplayEntriesAsync(
        Guid organizationId, Guid branchId, OrganizationAdminReportPeriod period, CancellationToken cancellationToken) =>
        LedgerIn(organizationId, branchId, period).RevenueEntries(dbContext.LedgerEntries).ToListAsync(cancellationToken);

    private IQueryable<LedgerEntryEntity> LedgerIn(Guid organizationId, Guid branchId, OrganizationAdminReportPeriod period) =>
        dbContext.LedgerEntries.AsNoTracking()
            .Where(row => row.OrganizationId == organizationId && row.BranchId == branchId &&
                row.CreatedAtUtc >= period.FromUtc && row.CreatedAtUtc < period.ToUtc);

    // Бар — чеки: сумма в день оплаты, минус та же сумма в день возврата (BranchRevenue.GoodsMovements).
    // Не платежи: бар, оплаченный при расчёте сессии, приходит одним платежом с игрой, привязанным к
    // сессии, а не к чеку, — по платежам с чеком он терялся из отчёта.
    private IQueryable<PosSaleEntity> SalesPaidIn(Guid organizationId, Guid branchId, OrganizationAdminReportPeriod period) =>
        dbContext.PosSales.AsNoTracking()
            .Where(row => row.OrganizationId == organizationId && row.BranchId == branchId &&
                row.PaidAtUtc >= period.FromUtc && row.PaidAtUtc < period.ToUtc);

    private IQueryable<PosSaleEntity> SalesRefundedIn(Guid organizationId, Guid branchId, OrganizationAdminReportPeriod period) =>
        dbContext.PosSales.AsNoTracking()
            .Where(row => row.OrganizationId == organizationId && row.BranchId == branchId && row.PaidAtUtc != null &&
                row.RefundedAtUtc >= period.FromUtc && row.RefundedAtUtc < period.ToUtc);

    // Оплаты и возвраты бара за период по сотрудникам, сложенные базой. Времени движения в строках нет.
    private async Task<List<GoodsMovement>> GoodsMoneyAsync(
        Guid organizationId, Guid branchId, OrganizationAdminReportPeriod period, CancellationToken cancellationToken)
    {
        var paid = await SalesPaidIn(organizationId, branchId, period)
            .GroupBy(row => row.CreatedByStaffUserId)
            .Select(group => new { Staff = group.Key, Amount = group.Sum(row => row.TotalMinorUnits) })
            .ToListAsync(cancellationToken);
        var refunded = await SalesRefundedIn(organizationId, branchId, period)
            .GroupBy(row => row.CreatedByStaffUserId)
            .Select(group => new { Staff = group.Key, Amount = group.Sum(row => row.TotalMinorUnits) })
            .ToListAsync(cancellationToken);
        return paid.Select(row => new GoodsMovement(default, row.Amount, row.Staff))
            .Concat(refunded.Select(row => new GoodsMovement(default, -row.Amount, row.Staff)))
            .ToList();
    }

    private async Task<List<GoodsMovement>> GoodsMovementsAsync(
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

    // «Оплата товаров» — те же деньги бара, что в итоге, разложенные по способам. Чек, оплаченный
    // своими платежами, берётся по ним. Чек, рассчитанный вместе с сессией, платежа не имеет: способ —
    // тот, которым оплачен весь счёт. Что не разложить без догадок (счёт несколькими способами), идёт
    // строкой «mixed», и блок всегда сходится с баром.
    private async Task<Dictionary<string, long>> GoodsByPaymentMethodAsync(
        Guid organizationId, Guid branchId, OrganizationAdminReportPeriod period, long goodsNet, CancellationToken cancellationToken)
    {
        var payments = dbContext.Payments.AsNoTracking()
            .Where(row => row.OrganizationId == organizationId && row.BranchId == branchId);
        var paidSales = SalesPaidIn(organizationId, branchId, period);
        var direct = await (
                from payment in payments
                join sale in paidSales on payment.PosSaleId equals (Guid?)sale.PosSaleId
                where payment.PaymentKind == PaymentKindNames.Payment
                group payment by payment.PaymentMethod into methods
                select new { Method = methods.Key, Amount = methods.Sum(payment => payment.AmountMinorUnits) })
            .ToListAsync(cancellationToken);
        // Только платежи самого расчёта: наличные, взятые за игру при посадке, к бару не относятся.
        var checkout = payments.Where(payment =>
            payment.PaymentKind == PaymentKindNames.Payment && payment.Note == CashMovementReasonNames.SessionCheckout);
        var withSession = await paidSales
            .Where(sale => sale.SessionId != null &&
                !payments.Any(payment => payment.PosSaleId == sale.PosSaleId && payment.PaymentKind == PaymentKindNames.Payment))
            .Select(sale => new
            {
                sale.TotalMinorUnits,
                First = checkout.Where(payment => payment.SessionId == sale.SessionId).Min(payment => payment.PaymentMethod),
                Last = checkout.Where(payment => payment.SessionId == sale.SessionId).Max(payment => payment.PaymentMethod)
            })
            .ToListAsync(cancellationToken);
        var returned = await (
                from payment in payments
                join sale in SalesRefundedIn(organizationId, branchId, period) on payment.PosSaleId equals (Guid?)sale.PosSaleId
                where payment.PaymentKind == PaymentKindNames.Refund
                group payment by payment.PaymentMethod into methods
                select new { Method = methods.Key, Amount = methods.Sum(payment => payment.AmountMinorUnits) })
            .ToListAsync(cancellationToken);

        var result = direct.Select(row => (row.Method, row.Amount))
            .Concat(returned.Select(row => (row.Method, row.Amount)))
            .Concat(withSession.Where(row => row.First != null && row.First == row.Last).Select(row => (Method: row.First!, Amount: row.TotalMinorUnits)))
            .GroupBy(row => row.Method)
            .ToDictionary(group => group.Key, group => group.Sum(row => row.Amount));
        var rest = goodsNet - result.Values.Sum();
        if (rest != 0)
        {
            result["mixed"] = rest;
        }

        return result.Where(row => row.Value != 0).ToDictionary();
    }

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
        new(period.FromUtc, period.ToUtc.AddTicks(-1), null, All: true);

    private static OrganizationAdminReportPeriodDto Dto(OrganizationAdminReportPeriod period) =>
        new(period.FromDate, period.ToDate, period.TimeZone, period.FromUtc, period.ToUtc);

    private static MoneyDto Money(string currencyCode, long minorUnits) => new(currencyCode, minorUnits);
}
