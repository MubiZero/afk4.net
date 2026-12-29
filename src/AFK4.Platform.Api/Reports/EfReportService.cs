using AFK4.Platform.Api.Audit;
using AFK4.Platform.Api.Data;
using AFK4.Platform.Api.Platform.Analytics;
using AFK4.Platform.Api.Shifts;
using AFK4.Shared.Contracts.Billing;
using AFK4.Shared.Contracts.Payments;
using AFK4.Shared.Contracts.Pos;
using AFK4.Shared.Contracts.Reports;
using AFK4.Shared.Contracts.Sessions;
using AFK4.Shared.Contracts.Shifts;
using Microsoft.EntityFrameworkCore;

namespace AFK4.Platform.Api.Reports;

/// <summary>
/// Отчёты филиала. Суммы и количества считает база (GROUP BY), построчно грузится только то, что
/// уходит в ответ: год большого клуба — сотни тысяч строк, и сборка в памяти не укладывалась в минуту.
/// </summary>
public sealed class EfReportService(PlatformDbContext dbContext, TimeProvider? timeProvider = null) : IReportService
{
    private const int DefaultLimit = 50;
    private const int MaxLimit = 200;

    public async Task<ShiftReportResultDto> GetShiftReportAsync(
        Guid organizationId,
        Guid branchId,
        ReportSearchQuery query,
        CancellationToken cancellationToken)
    {
        var limit = NormalizeLimit(query);
        var shiftsQuery = dbContext.Shifts
            .AsNoTracking()
            .Where(shift => shift.OrganizationId == organizationId && shift.BranchId == branchId);

        // Смена относится к периоду, если пересекает его: ночная смена открыта вчера, а недостача
        // в ней появилась сегодня утром.
        if (query.FromUtc is not null)
        {
            var fromUtc = query.FromUtc.Value;
            shiftsQuery = shiftsQuery.Where(shift => shift.ClosedAtUtc == null || shift.ClosedAtUtc >= fromUtc);
        }

        if (query.ToUtc is not null)
        {
            var toUtc = query.ToUtc.Value;
            shiftsQuery = shiftsQuery.Where(shift => shift.OpenedAtUtc <= toUtc);
        }

        var shifts = await shiftsQuery
            .OrderByDescending(shift => shift.OpenedAtUtc)
            .Take(limit)
            .ToListAsync(cancellationToken);
        var shiftIds = shifts.Select(shift => shift.ShiftId).ToList();

        // Суммы по сменам из базы в виде строк-итогов: правило «что лежит в ящике» остаётся одно
        // (ShiftExpectedCash), а читать по нему двести тысяч платежей незачем.
        var cashMovements = (await dbContext.CashMovements
                .AsNoTracking()
                .Where(movement =>
                    movement.OrganizationId == organizationId &&
                    movement.BranchId == branchId &&
                    shiftIds.Contains(movement.ShiftId))
                .GroupBy(movement => new { movement.ShiftId, movement.MovementType, movement.CurrencyCode })
                .Select(group => new { group.Key, Amount = group.Sum(movement => movement.AmountMinorUnits) })
                .ToListAsync(cancellationToken))
            .Select(row => new CashMovementEntity
            {
                ShiftId = row.Key.ShiftId, MovementType = row.Key.MovementType,
                CurrencyCode = row.Key.CurrencyCode, AmountMinorUnits = row.Amount
            })
            .ToLookup(movement => movement.ShiftId);
        var payments = (await dbContext.Payments
                .AsNoTracking()
                .Where(payment =>
                    payment.OrganizationId == organizationId &&
                    payment.BranchId == branchId &&
                    payment.PaymentMethod == PaymentMethodNames.Cash &&
                    shiftIds.Contains(payment.ShiftId))
                .GroupBy(payment => new
                {
                    payment.ShiftId, payment.PaymentKind, payment.CurrencyCode,
                    HasSale = payment.PosSaleId != null,
                    SessionId = payment.PosSaleId == null ? payment.SessionId : null,
                    Checkout = payment.PosSaleId == null && payment.Note == CashMovementReasonNames.SessionCheckout
                })
                .Select(group => new { group.Key, Amount = group.Sum(payment => payment.AmountMinorUnits) })
                .ToListAsync(cancellationToken))
            .Select(row => new PaymentEntity
            {
                ShiftId = row.Key.ShiftId, PaymentKind = row.Key.PaymentKind, PaymentMethod = PaymentMethodNames.Cash,
                PosSaleId = row.Key.HasSale ? Guid.Empty : null, SessionId = row.Key.SessionId,
                Note = row.Key.Checkout ? CashMovementReasonNames.SessionCheckout : string.Empty,
                CurrencyCode = row.Key.CurrencyCode, AmountMinorUnits = row.Amount
            })
            .ToLookup(payment => payment.ShiftId);
        var ledgerEntries = (await dbContext.LedgerEntries
                .AsNoTracking()
                .Where(entry =>
                    entry.OrganizationId == organizationId &&
                    entry.BranchId == branchId &&
                    entry.ShiftId.HasValue &&
                    shiftIds.Contains(entry.ShiftId.Value))
                .CashEntries(dbContext.LedgerEntries)
                .GroupBy(entry => new { entry.ShiftId, entry.EntryType, entry.AccountType, HasSession = entry.SessionId != null, entry.CurrencyCode })
                .Select(group => new { group.Key, Amount = group.Sum(entry => entry.AmountMinorUnits) })
                .ToListAsync(cancellationToken))
            .Select(row => new LedgerEntryEntity
            {
                ShiftId = row.Key.ShiftId, EntryType = row.Key.EntryType, AccountType = row.Key.AccountType,
                SessionId = row.Key.HasSession ? Guid.Empty : null,
                CurrencyCode = row.Key.CurrencyCode, AmountMinorUnits = row.Amount
            })
            .ToLookup(entry => entry.ShiftId!.Value);

        // Товары, оплаченные расчётом сессии: своей оплаты у такого чека нет, деньги лежат в оплате расчёта.
        var settledGoods = (await dbContext.PosSales
                .AsNoTracking()
                .Where(sale => sale.OrganizationId == organizationId && sale.BranchId == branchId
                    && shiftIds.Contains(sale.ShiftId) && sale.SessionId != null && sale.PaidAtUtc != null
                    && !dbContext.Payments.Any(payment => payment.PosSaleId == sale.PosSaleId && payment.PaymentKind == PaymentKindNames.Payment))
                .GroupBy(sale => new { sale.ShiftId, sale.SessionId })
                .Select(group => new { group.Key, Amount = group.Sum(sale => sale.TotalMinorUnits) })
                .ToListAsync(cancellationToken))
            .ToLookup(row => row.Key.ShiftId, row => new KeyValuePair<Guid, long>(row.Key.SessionId!.Value, row.Amount));
        var staffNames = await StaffNamesAsync(organizationId, shifts, cancellationToken);

        var rows = shifts.Select(shift =>
        {
            var currencyCode = shift.CurrencyCode;
            var cash = ShiftExpectedCash.Compute(shift, cashMovements[shift.ShiftId], payments[shift.ShiftId], ledgerEntries[shift.ShiftId]);
            var isClosed = shift.State == ShiftStateNames.Closed;

            return new ShiftReportRowDto(
                shift.ShiftId,
                shift.OrganizationId,
                shift.BranchId,
                shift.OpenedByStaffUserId,
                shift.ClosedByStaffUserId,
                shift.State,
                Money(currencyCode, shift.StartingCashMinorUnits),
                Money(currencyCode, cash.CashMovements),
                Money(currencyCode, cash.PosCashPayments),
                Money(currencyCode, cash.PosCashRefunds),
                Money(currencyCode, cash.BillingCash),
                Money(currencyCode, cash.Expected),
                isClosed ? Money(currencyCode, shift.CountedCashMinorUnits) : null,
                isClosed ? Money(currencyCode, shift.CountedCashMinorUnits - cash.Expected) : null,
                shift.OpenedAtUtc,
                shift.ClosedAtUtc,
                Money(currencyCode, ShiftExpectedCash.GameCash(payments[shift.ShiftId], new Dictionary<Guid, long>(settledGoods[shift.ShiftId]))),
                staffNames.GetValueOrDefault(shift.OpenedByStaffUserId),
                Name(staffNames, shift.ClosedByStaffUserId),
                shift.ManagerSignOffStaffUserId,
                Name(staffNames, shift.ManagerSignOffStaffUserId),
                shift.SignOffReason);
        }).ToList();

        return new ShiftReportResultDto(rows, limit);
    }

    private async Task<Dictionary<Guid, string>> StaffNamesAsync(
        Guid organizationId, IReadOnlyCollection<ShiftEntity> shifts, CancellationToken cancellationToken)
    {
        var ids = shifts
            .SelectMany(shift => new[] { shift.OpenedByStaffUserId, shift.ClosedByStaffUserId, shift.ManagerSignOffStaffUserId })
            .OfType<Guid>()
            .Distinct()
            .ToList();
        return await dbContext.StaffUsers
            .AsNoTracking()
            .Where(user => user.OrganizationId == organizationId && ids.Contains(user.StaffUserId))
            .ToDictionaryAsync(user => user.StaffUserId, user => user.DisplayName, cancellationToken);
    }

    private static string? Name(IReadOnlyDictionary<Guid, string> names, Guid? staffUserId) =>
        staffUserId is { } id ? names.GetValueOrDefault(id) : null;

    public async Task<SalesReportResultDto> GetSalesReportAsync(
        Guid organizationId,
        Guid branchId,
        ReportSearchQuery query,
        CancellationToken cancellationToken)
    {
        var limit = NormalizeLimit(query);
        var salesQuery = SalesCreatedIn(organizationId, branchId, query);
        var currencyCode = await ResolveSalesCurrencyAsync(organizationId, branchId, query, cancellationToken);
        var branchPayments = dbContext.Payments
            .AsNoTracking()
            .Where(payment => payment.OrganizationId == organizationId && payment.BranchId == branchId && payment.PosSaleId != null);

        // Чужая валюта в строке или платеже чека — отказ, а не тихая сумма разных денег.
        var foreignLines = await (
                from line in dbContext.PosSaleLines.AsNoTracking()
                join sale in salesQuery on line.PosSaleId equals sale.PosSaleId
                where line.CurrencyCode != sale.CurrencyCode
                select new { sale.PosSaleId, Sale = sale.CurrencyCode, Other = line.CurrencyCode })
            .ToListAsync(cancellationToken);
        foreach (var row in foreignLines.Where(row => !IsCurrency(row.Other, row.Sale)))
        {
            throw new InvalidOperationException($"Sales report line currency does not match sale {row.PosSaleId:D} currency.");
        }

        var foreignPayments = await (
                from payment in branchPayments
                join sale in salesQuery on payment.PosSaleId equals (Guid?)sale.PosSaleId
                where payment.CurrencyCode != sale.CurrencyCode
                select new { sale.PosSaleId, Sale = sale.CurrencyCode, Other = payment.CurrencyCode })
            .ToListAsync(cancellationToken);
        foreach (var row in foreignPayments.Where(row => !IsCurrency(row.Other, row.Sale)))
        {
            throw new InvalidOperationException($"Sales report payment currency does not match sale {row.PosSaleId:D} currency.");
        }

        var paid = await (
                from payment in branchPayments
                join sale in salesQuery on payment.PosSaleId equals (Guid?)sale.PosSaleId
                group payment by payment.PaymentKind into kinds
                select new { Kind = kinds.Key, Amount = kinds.Sum(payment => payment.AmountMinorUnits) })
            .ToListAsync(cancellationToken);
        // Бар, оплаченный вместе с сессией, платежа на чек не имеет: деньги пришли одним платежом с
        // игрой. Без этой суммы он не попадал в «Продажи на сумму», а в выгрузке стоял «Оплачено 0,00».
        var paidWithSession = salesQuery.Where(sale => sale.SessionId != null && sale.PaidAtUtc != null &&
            !branchPayments.Any(payment => payment.PosSaleId == sale.PosSaleId && payment.PaymentKind == PaymentKindNames.Payment));
        var paidWithSessionTotal = await paidWithSession.SumAsync(sale => (long?)sale.TotalMinorUnits, cancellationToken) ?? 0;
        var costs = await (
                from line in dbContext.PosSaleLines.AsNoTracking()
                join sale in salesQuery on line.PosSaleId equals sale.PosSaleId
                where sale.State == PosSaleStateNames.Paid || sale.State == PosSaleStateNames.Refunded
                group line by sale.State into states
                select new { State = states.Key, Amount = states.Sum(line => (long)line.Quantity * line.UnitCostMinorUnits) })
            .ToListAsync(cancellationToken);

        var pageSales = await salesQuery
            .OrderByDescending(sale => sale.CreatedAtUtc)
            .Take(limit)
            .ToListAsync(cancellationToken);
        var saleIds = pageSales.Select(sale => sale.PosSaleId).ToList();
        var lines = (await dbContext.PosSaleLines
                .AsNoTracking()
                .Where(line => saleIds.Contains(line.PosSaleId))
                .GroupBy(line => line.PosSaleId)
                .Select(group => new
                {
                    SaleId = group.Key,
                    Count = group.Count(),
                    Quantity = group.Sum(line => line.Quantity),
                    Cost = group.Sum(line => (long)line.Quantity * line.UnitCostMinorUnits)
                })
                .ToListAsync(cancellationToken))
            .ToDictionary(row => row.SaleId);
        var payments = (await branchPayments
                .Where(payment => saleIds.Contains(payment.PosSaleId!.Value))
                .GroupBy(payment => new { payment.PosSaleId, payment.PaymentKind })
                .Select(group => new { group.Key, Amount = group.Sum(payment => payment.AmountMinorUnits) })
                .ToListAsync(cancellationToken))
            .ToDictionary(row => (row.Key.PosSaleId!.Value, row.Key.PaymentKind), row => row.Amount);

        var rows = pageSales.Select(sale =>
        {
            var line = lines.GetValueOrDefault(sale.PosSaleId);
            var grossCost = sale.State is PosSaleStateNames.Paid or PosSaleStateNames.Refunded ? line?.Cost ?? 0 : 0;
            var refundedCost = sale.State == PosSaleStateNames.Refunded ? checked(-grossCost) : 0;
            var paidAmount = payments.TryGetValue((sale.PosSaleId, PaymentKindNames.Payment), out var direct)
                ? direct
                : sale.SessionId != null && sale.PaidAtUtc != null ? sale.TotalMinorUnits : 0;

            return new SalesReportRowDto(
                sale.PosSaleId,
                sale.OrganizationId,
                sale.BranchId,
                sale.ShiftId,
                sale.CreatedByStaffUserId,
                sale.State,
                Money(sale.CurrencyCode, sale.TotalMinorUnits),
                Money(sale.CurrencyCode, paidAmount),
                Money(sale.CurrencyCode, payments.GetValueOrDefault((sale.PosSaleId, PaymentKindNames.Refund))),
                line?.Count ?? 0,
                line?.Quantity ?? 0,
                sale.CreatedAtUtc,
                sale.PaidAtUtc,
                sale.RefundedAtUtc,
                sale.VoidedAtUtc,
                Money(sale.CurrencyCode, grossCost),
                Money(sale.CurrencyCode, refundedCost),
                Money(sale.CurrencyCode, checked(grossCost + refundedCost)));
        }).ToList();

        var grossSales = paid.Where(row => row.Kind == PaymentKindNames.Payment).Sum(row => row.Amount) + paidWithSessionTotal;
        var refunds = paid.Where(row => row.Kind == PaymentKindNames.Refund).Sum(row => row.Amount);
        var grossCostTotal = CheckedSum(costs.Select(row => row.Amount));
        var refundedCostTotal = checked(-costs.Where(row => row.State == PosSaleStateNames.Refunded).Sum(row => row.Amount));

        return new SalesReportResultDto(
            rows,
            limit,
            Money(currencyCode, grossSales),
            Money(currencyCode, refunds),
            Money(currencyCode, checked(grossSales + refunds)),
            Money(currencyCode, grossCostTotal),
            Money(currencyCode, refundedCostTotal),
            Money(currencyCode, checked(grossCostTotal + refundedCostTotal)));
    }

    /// <summary>Валюта чеков, созданных в периоде. Две разных валюты в одном отчёте — отказ.</summary>
    public async Task<string> ResolveSalesCurrencyAsync(
        Guid organizationId, Guid branchId, ReportSearchQuery query, CancellationToken cancellationToken)
    {
        var currencies = (await SalesCreatedIn(organizationId, branchId, query)
                .Select(sale => sale.CurrencyCode)
                .Distinct()
                .ToListAsync(cancellationToken))
            .Select(CurrencyCodes.Normalize)
            .Distinct(StringComparer.Ordinal)
            .OrderBy(currency => currency, StringComparer.Ordinal)
            .ToList();
        if (currencies.Any(string.IsNullOrWhiteSpace))
        {
            throw new InvalidOperationException("Sales report contains a sale with an empty currency code.");
        }

        if (currencies.Count > 1)
        {
            throw new InvalidOperationException(
                $"Sales report range contains multiple currencies: {string.Join(", ", currencies)}.");
        }

        return currencies.FirstOrDefault() ?? CurrencyCodes.Default;
    }

    private IQueryable<PosSaleEntity> SalesCreatedIn(Guid organizationId, Guid branchId, ReportSearchQuery query)
    {
        var sales = dbContext.PosSales
            .AsNoTracking()
            .Where(sale => sale.OrganizationId == organizationId && sale.BranchId == branchId);
        if (query.FromUtc is { } fromUtc)
        {
            sales = sales.Where(sale => sale.CreatedAtUtc >= fromUtc);
        }

        if (query.ToUtc is { } toUtc)
        {
            sales = sales.Where(sale => sale.CreatedAtUtc <= toUtc);
        }

        if (query.ShiftId is { } shiftId)
        {
            sales = sales.Where(sale => sale.ShiftId == shiftId);
        }

        return sales;
    }

    private IQueryable<SessionEntity> SessionsStartedIn(Guid organizationId, Guid branchId, ReportSearchQuery query)
    {
        var sessions = dbContext.Sessions
            .AsNoTracking()
            .Where(session =>
                session.OrganizationId == organizationId &&
                session.BranchId == branchId &&
                session.StartedAtUtc.HasValue);
        if (query.FromUtc is { } fromUtc)
        {
            sessions = sessions.Where(session => session.StartedAtUtc >= fromUtc);
        }

        if (query.ToUtc is { } toUtc)
        {
            sessions = sessions.Where(session => session.StartedAtUtc <= toUtc);
        }

        return sessions;
    }

    /// <summary>Сколько секунд сыграно в сессиях, начатых в периоде, и сколько таких сессий.</summary>
    public async Task<(long Seconds, int Sessions)> GetPlayedSecondsAsync(
        Guid organizationId, Guid branchId, ReportSearchQuery query, CancellationToken cancellationToken)
    {
        var played = await PlayedBySessionAsync(organizationId, branchId, query, cancellationToken);
        return (played.Values.Sum(seconds => (long)seconds), played.Count);
    }

    private async Task<Dictionary<Guid, int>> PlayedBySessionAsync(
        Guid organizationId, Guid branchId, ReportSearchQuery query, CancellationToken cancellationToken)
    {
        var now = Now();
        var times = await SessionsStartedIn(organizationId, branchId, query)
            .Select(session => new { session.SessionId, session.State, session.UpdatedAtUtc, session.StartedAtUtc, session.EndedAtUtc, session.EndsAtUtc, session.PausedAtUtc, session.TotalPausedSeconds })
            .ToListAsync(cancellationToken);
        return times.ToDictionary(
            row => row.SessionId,
            row => PlayedSeconds(row.StartedAtUtc, ClosedAt(row.State, row.EndedAtUtc, row.UpdatedAtUtc), row.EndsAtUtc, row.PausedAtUtc, row.TotalPausedSeconds, now));
    }

    /// <summary>
    /// Часы из пакета и бонуса внутри сыгранного. Пакет списывается вперёд на весь заказ: на пятой минуте
    /// часового пакета отчёт показывал «всего 0,1, из них из пакетов 1».
    /// </summary>
    private static (int Package, int Bonus) PrepaidPartOf(int played, long package, long bonus)
    {
        var fromPackage = (int)Math.Min(package, played);
        return (fromPackage, (int)Math.Min(bonus, played - fromPackage));
    }

    public async Task<GameplayTimeReportResultDto> GetGameplayTimeReportAsync(
        Guid organizationId,
        Guid branchId,
        ReportSearchQuery query,
        CancellationToken cancellationToken)
    {
        var limit = NormalizeLimit(query);
        var now = Now();
        var sessionsQuery = SessionsStartedIn(organizationId, branchId, query);
        var branchLedger = dbContext.LedgerEntries
            .AsNoTracking()
            .Where(entry => entry.OrganizationId == organizationId && entry.BranchId == branchId);

        var consumed = await (
                from entry in branchLedger
                join session in sessionsQuery on entry.SessionId equals (Guid?)session.SessionId
                where entry.EntryType == LedgerEntryTypeNames.PackageConsumption ||
                      entry.EntryType == LedgerEntryTypeNames.BonusConsumption
                group entry by new { session.SessionId, entry.EntryType } into types
                select new { types.Key, Seconds = types.Sum(entry => (long)Math.Abs(entry.QuantitySeconds)) })
            .ToListAsync(cancellationToken);
        var consumedSeconds = consumed.ToDictionary(row => (row.Key.SessionId, row.Key.EntryType), row => row.Seconds);
        var played = await PlayedBySessionAsync(organizationId, branchId, query, cancellationToken);
        var prepaid = played.ToDictionary(
            row => row.Key,
            row => PrepaidPartOf(
                row.Value,
                consumedSeconds.GetValueOrDefault((row.Key, LedgerEntryTypeNames.PackageConsumption)),
                consumedSeconds.GetValueOrDefault((row.Key, LedgerEntryTypeNames.BonusConsumption))));

        // «Выручка за игру» — та же цифра, что в «Выручке»: по дню, когда прошли деньги, вместе с
        // проданными пакетами и за вычетом возвратов. Раньше здесь считались списания начатых в периоде
        // сессий, и две вкладки показывали под одной подписью разные суммы.
        var periodLedger = branchLedger;
        if (query.FromUtc is { } fromUtc)
        {
            periodLedger = periodLedger.Where(entry => entry.CreatedAtUtc >= fromUtc);
        }

        if (query.ToUtc is { } toUtc)
        {
            periodLedger = periodLedger.Where(entry => entry.CreatedAtUtc <= toUtc);
        }

        var revenueRows = (await periodLedger.RevenueTotalsAsync(dbContext.LedgerEntries, cancellationToken))
            .Where(row => !row.IsTournament)
            .ToList();

        var sessions = await sessionsQuery
            .OrderByDescending(session => session.StartedAtUtc)
            .Take(limit)
            .ToListAsync(cancellationToken);
        var sessionIds = sessions.Select(session => session.SessionId).ToList();
        var sessionEntries = await branchLedger
            .Where(entry => entry.SessionId.HasValue && sessionIds.Contains(entry.SessionId.Value))
            .ToListAsync(cancellationToken);
        var entryTypes = sessionEntries.ToDictionary(entry => entry.LedgerEntryId, entry => entry.EntryType);
        var bySession = sessionEntries.ToLookup(entry => entry.SessionId!.Value);
        var playerIds = sessions.Where(session => session.PlayerAccountId != null).Select(session => session.PlayerAccountId!.Value).Distinct().ToList();
        var playerNames = await dbContext.PlayerAccounts
            .AsNoTracking()
            .Where(player => player.OrganizationId == organizationId && playerIds.Contains(player.PlayerAccountId))
            .ToDictionaryAsync(player => player.PlayerAccountId, player => player.DisplayName, cancellationToken);

        var rows = sessions.Select(session =>
        {
            var entries = bySession[session.SessionId].ToList();
            var currencyCode = entries.FirstOrDefault()?.CurrencyCode ?? CurrencyCodes.Default;
            var revenue = entries.Sum(entry => BranchRevenue.LedgerImpact(
                entry.EntryType,
                entry.AmountMinorUnits,
                entry.ReversesLedgerEntryId is { } reversed ? entryTypes.GetValueOrDefault(reversed) : null));

            var endedAtUtc = ClosedAt(session.State, session.EndedAtUtc, session.UpdatedAtUtc);
            var part = prepaid.GetValueOrDefault(session.SessionId);

            return new GameplayTimeReportRowDto(
                session.SessionId,
                session.OrganizationId,
                session.BranchId,
                session.SeatId,
                session.DeviceId,
                session.CreatedByStaffUserId,
                session.PlayerKind,
                session.PlayerAccountId,
                session.State,
                PlayedSeconds(session.StartedAtUtc, endedAtUtc, session.EndsAtUtc, session.PausedAtUtc, session.TotalPausedSeconds, now),
                part.Package,
                part.Bonus,
                Money(currencyCode, revenue),
                session.StartedAtUtc,
                endedAtUtc,
                session.EndsAtUtc,
                session.PlayerAccountId is { } playerId ? playerNames.GetValueOrDefault(playerId) : null);
        }).ToList();

        return new GameplayTimeReportResultDto(
            rows,
            limit,
            played.Values.Sum(seconds => (long)seconds),
            prepaid.Values.Sum(part => (long)part.Package),
            prepaid.Values.Sum(part => (long)part.Bonus),
            Money(
                revenueRows.FirstOrDefault()?.CurrencyCode ?? CurrencyCodes.Default,
                revenueRows.Sum(row => row.Impact)),
            played.Count);
    }

    public async Task<CashOperationReportResultDto> GetCashOperationReportAsync(
        Guid organizationId,
        Guid branchId,
        ReportSearchQuery query,
        CancellationToken cancellationToken)
    {
        var limit = NormalizeLimit(query);
        var movements = dbContext.CashMovements
            .AsNoTracking()
            .Where(movement => movement.OrganizationId == organizationId && movement.BranchId == branchId);
        var payments = dbContext.Payments
            .AsNoTracking()
            .Where(payment =>
                payment.OrganizationId == organizationId &&
                payment.BranchId == branchId &&
                payment.PaymentMethod == PaymentMethodNames.Cash);
        var ledger = dbContext.LedgerEntries
            .AsNoTracking()
            .Where(entry =>
                entry.OrganizationId == organizationId &&
                entry.BranchId == branchId &&
                entry.ShiftId.HasValue)
            // Возврат за игру уходит на баланс игрока, касса не двигается; в кассовых операциях остаётся
            // возврат пополнения — оно и было деньгами в ящике. Правило одно с закрытием смены.
            .CashEntries(dbContext.LedgerEntries);

        if (query.FromUtc is { } fromUtc)
        {
            movements = movements.Where(movement => movement.CreatedAtUtc >= fromUtc);
            payments = payments.Where(payment => payment.CreatedAtUtc >= fromUtc);
            ledger = ledger.Where(entry => entry.CreatedAtUtc >= fromUtc);
        }

        if (query.ToUtc is { } toUtc)
        {
            movements = movements.Where(movement => movement.CreatedAtUtc <= toUtc);
            payments = payments.Where(payment => payment.CreatedAtUtc <= toUtc);
            ledger = ledger.Where(entry => entry.CreatedAtUtc <= toUtc);
        }

        if (query.ShiftId is { } shiftId)
        {
            movements = movements.Where(movement => movement.ShiftId == shiftId);
            payments = payments.Where(payment => payment.ShiftId == shiftId);
            ledger = ledger.Where(entry => entry.ShiftId == shiftId);
        }

        // Приход и расход — по знаку вклада в ящик, по всему периоду, а не по странице строк.
        var movementTotals = await movements
            .GroupBy(movement => movement.MovementType == CashMovementTypeNames.CashIn)
            .Select(group => new { In = group.Key, Amount = group.Sum(movement => movement.AmountMinorUnits) })
            .ToListAsync(cancellationToken);
        var paymentTotals = await payments
            .GroupBy(payment => payment.AmountMinorUnits > 0)
            .Select(group => new { Positive = group.Key, Amount = group.Sum(payment => payment.AmountMinorUnits) })
            .ToListAsync(cancellationToken);
        var ledgerTotals = await ledger
            .GroupBy(entry => new { Debt = entry.EntryType == LedgerEntryTypeNames.DebtPayment ||
                (entry.EntryType == LedgerEntryTypeNames.Refund && entry.AccountType == LedgerAccountTypeNames.Debt), Positive = entry.AmountMinorUnits > 0 })
            .Select(group => new { group.Key, Amount = group.Sum(entry => entry.AmountMinorUnits) })
            .ToListAsync(cancellationToken);
        var impacts = movementTotals.Select(row => row.In ? row.Amount : -row.Amount)
            .Concat(paymentTotals.Select(row => row.Amount))
            .Concat(ledgerTotals.Select(row => row.Key.Debt ? -row.Amount : row.Amount))
            .ToList();
        var cashInTotal = impacts.Where(amount => amount > 0).Sum();
        var cashOutTotal = impacts.Where(amount => amount < 0).Sum();
        var totalRows = await movements.CountAsync(cancellationToken)
            + await payments.CountAsync(cancellationToken)
            + await ledger.CountAsync(cancellationToken);

        // Первые limit строк из трёх источников вместе лежат среди первых limit каждого.
        var movementRows = await movements.OrderByDescending(movement => movement.CreatedAtUtc).Take(limit).ToListAsync(cancellationToken);
        var paymentRows = await payments.OrderByDescending(payment => payment.CreatedAtUtc).Take(limit).ToListAsync(cancellationToken);
        var ledgerRows = await ledger.OrderByDescending(entry => entry.CreatedAtUtc).Take(limit).ToListAsync(cancellationToken);
        var pageRows = movementRows
            .Select(movement => new CashOperationReportRowDto(
                movement.CashMovementId,
                movement.OrganizationId,
                movement.BranchId,
                movement.ShiftId,
                movement.CreatedByStaffUserId,
                "cash_movement",
                movement.MovementType,
                Money(movement.CurrencyCode, movement.MovementType == CashMovementTypeNames.CashIn
                    ? movement.AmountMinorUnits
                    : -movement.AmountMinorUnits),
                movement.Reason,
                movement.CreatedAtUtc))
            .Concat(paymentRows.Select(payment => new CashOperationReportRowDto(
                payment.PaymentId,
                payment.OrganizationId,
                payment.BranchId,
                payment.ShiftId,
                payment.CreatedByStaffUserId,
                "pos_payment",
                payment.PaymentKind,
                Money(payment.CurrencyCode, payment.AmountMinorUnits),
                payment.Note,
                payment.CreatedAtUtc)))
            .Concat(ledgerRows.Select(entry => new CashOperationReportRowDto(
                entry.LedgerEntryId,
                entry.OrganizationId,
                entry.BranchId,
                entry.ShiftId,
                entry.CreatedByStaffUserId,
                "ledger_entry",
                entry.EntryType,
                Money(entry.CurrencyCode, ShiftExpectedCash.CashImpact(entry)),
                entry.Reason,
                entry.CreatedAtUtc)))
            .OrderByDescending(row => row.CreatedAtUtc)
            .ThenByDescending(row => row.OperationId)
            .Take(limit)
            .ToList();
        var resultCurrencyCode = pageRows.FirstOrDefault()?.CashImpact.CurrencyCode ?? CurrencyCodes.Default;

        var actorIds = pageRows
            .Select(row => row.CreatedByStaffUserId)
            .Distinct()
            .ToList();
        var actorNames = await dbContext.StaffUsers
            .AsNoTracking()
            .Where(user => user.OrganizationId == organizationId && actorIds.Contains(user.StaffUserId))
            .ToDictionaryAsync(user => user.StaffUserId, user => user.DisplayName, cancellationToken);

        return new CashOperationReportResultDto(
            pageRows
                .Select(row => row with
                {
                    CreatedByDisplayName = SystemActorIds.ResolveDisplayName(row.CreatedByStaffUserId, actorNames)
                })
                .ToList(),
            limit,
            Money(resultCurrencyCode, cashInTotal),
            Money(resultCurrencyCode, cashOutTotal),
            Money(resultCurrencyCode, cashInTotal + cashOutTotal),
            totalRows);
    }

    public async Task<OperatorActionReportResultDto> GetOperatorActionReportAsync(
        Guid organizationId,
        Guid branchId,
        ReportSearchQuery query,
        CancellationToken cancellationToken)
    {
        var limit = NormalizeLimit(query);
        // «Действия сотрудников» — это то, что меняет деньги и настройки, и отказы. Просмотры
        // экранов остаются в журнале, но здесь они топили всё остальное.
        var auditQuery = dbContext.AuditRecords
            .AsNoTracking()
            .Where(record => record.OrganizationId == organizationId && record.BranchId == branchId)
            .WithoutSuccessfulViews();

        if (query.FromUtc is not null)
        {
            var fromUtc = query.FromUtc.Value;
            auditQuery = auditQuery.Where(record => record.CreatedAtUtc >= fromUtc);
        }

        if (query.ToUtc is not null)
        {
            var toUtc = query.ToUtc.Value;
            auditQuery = auditQuery.Where(record => record.CreatedAtUtc <= toUtc);
        }

        if (query.ActorStaffUserId is not null)
        {
            var actorStaffUserId = query.ActorStaffUserId.Value;
            auditQuery = auditQuery.Where(record => record.ActorStaffUserId == actorStaffUserId);
        }

        // Amount bounds only match money-relevant records (those carrying an amount); amountless rows
        // are excluded when a bound is set.
        if (query.MinAmountMinorUnits is not null)
        {
            var minAmount = query.MinAmountMinorUnits.Value;
            auditQuery = auditQuery.Where(record =>
                record.AmountMinorUnits != null && record.AmountMinorUnits >= minAmount);
        }

        if (query.MaxAmountMinorUnits is not null)
        {
            var maxAmount = query.MaxAmountMinorUnits.Value;
            auditQuery = auditQuery.Where(record =>
                record.AmountMinorUnits != null && record.AmountMinorUnits <= maxAmount);
        }

        var groups = await auditQuery
            .GroupBy(record => new { record.ActorStaffUserId, record.Action, record.Outcome })
            .Select(group => new
            {
                group.Key,
                Count = group.Count(),
                First = group.Min(record => record.CreatedAtUtc),
                Last = group.Max(record => record.CreatedAtUtc)
            })
            .ToListAsync(cancellationToken);
        var actorIds = groups
            .Where(group => group.Key.ActorStaffUserId.HasValue)
            .Select(group => group.Key.ActorStaffUserId!.Value)
            .Distinct()
            .ToList();
        var actorNames = await dbContext.StaffUsers
            .AsNoTracking()
            .Where(user => user.OrganizationId == organizationId && actorIds.Contains(user.StaffUserId))
            .ToDictionaryAsync(user => user.StaffUserId, user => user.DisplayName, cancellationToken);
        var rows = groups
            .Select(group => new OperatorActionReportRowDto(
                group.Key.ActorStaffUserId,
                SystemActorIds.ResolveDisplayName(group.Key.ActorStaffUserId, actorNames),
                group.Key.Action,
                group.Key.Outcome,
                group.Count,
                group.First,
                group.Last))
            .OrderByDescending(row => row.LastAtUtc)
            .ThenBy(row => row.ActorDisplayName, StringComparer.OrdinalIgnoreCase)
            .ThenBy(row => row.Action, StringComparer.Ordinal)
            .Take(limit)
            .ToList();

        return new OperatorActionReportResultDto(rows, limit, groups.Sum(group => group.Count), groups.Count);
    }

    public async Task<ShiftRevenueDto?> GetShiftRevenueAsync(
        Guid organizationId, Guid branchId, Guid shiftId, CancellationToken cancellationToken)
    {
        var shift = await dbContext.Shifts
            .AsNoTracking()
            .SingleOrDefaultAsync(s => s.OrganizationId == organizationId && s.BranchId == branchId && s.ShiftId == shiftId, cancellationToken);
        if (shift is null)
        {
            return null;
        }

        var data = await LoadShiftRevenueSourcesAsync(organizationId, branchId, new HashSet<Guid> { shift.ShiftId }, cancellationToken);
        return BuildShiftRevenue(shift, data);
    }

    public async Task<ShiftRevenueDto?> GetCurrentShiftRevenueAsync(
        Guid organizationId, Guid branchId, CancellationToken cancellationToken)
    {
        var shift = await dbContext.Shifts
            .AsNoTracking()
            .Where(s => s.OrganizationId == organizationId && s.BranchId == branchId && s.State == ShiftStateNames.Open)
            .OrderByDescending(s => s.OpenedAtUtc)
            .FirstOrDefaultAsync(cancellationToken);
        if (shift is null)
        {
            return null;
        }

        var data = await LoadShiftRevenueSourcesAsync(organizationId, branchId, new HashSet<Guid> { shift.ShiftId }, cancellationToken);
        return BuildShiftRevenue(shift, data);
    }

    public async Task<ShiftRevenueListDto> GetShiftRevenueAsync(
        Guid organizationId, Guid branchId, ReportSearchQuery query, CancellationToken cancellationToken)
    {
        var limit = NormalizeLimit(query);
        var shiftsQuery = dbContext.Shifts
            .AsNoTracking()
            .Where(s => s.OrganizationId == organizationId && s.BranchId == branchId);

        if (query.FromUtc is not null)
        {
            var fromUtc = query.FromUtc.Value;
            shiftsQuery = shiftsQuery.Where(s => s.OpenedAtUtc >= fromUtc);
        }

        if (query.ToUtc is not null)
        {
            var toUtc = query.ToUtc.Value;
            shiftsQuery = shiftsQuery.Where(s => s.OpenedAtUtc <= toUtc);
        }

        var shifts = await shiftsQuery
            .OrderByDescending(s => s.OpenedAtUtc)
            .Take(limit)
            .ToListAsync(cancellationToken);

        var data = await LoadShiftRevenueSourcesAsync(
            organizationId, branchId, shifts.Select(s => s.ShiftId).ToHashSet(), cancellationToken);

        var rows = shifts.Select(s => BuildShiftRevenue(s, data)).ToList();
        return new ShiftRevenueListDto(rows, limit);
    }

    // Batch-loads every money source for the given shift ids in one query each (mirrors GetShiftReportAsync),
    // avoiding an N+1 when building a shift history.
    private async Task<ShiftRevenueSources> LoadShiftRevenueSourcesAsync(
        Guid organizationId, Guid branchId, IReadOnlyCollection<Guid> shiftIds, CancellationToken cancellationToken)
    {
        var ledger = await dbContext.LedgerEntries
            .AsNoTracking()
            .Where(e => e.OrganizationId == organizationId && e.BranchId == branchId && e.ShiftId != null && shiftIds.Contains(e.ShiftId.Value))
            .ToListAsync(cancellationToken);
        var payments = await dbContext.Payments
            .AsNoTracking()
            .Where(p => p.OrganizationId == organizationId && p.BranchId == branchId && shiftIds.Contains(p.ShiftId))
            .ToListAsync(cancellationToken);
        var sales = await dbContext.PosSales
            .AsNoTracking()
            .Where(s => s.OrganizationId == organizationId && s.BranchId == branchId && shiftIds.Contains(s.ShiftId))
            .ToListAsync(cancellationToken);
        var cashMovements = await dbContext.CashMovements
            .AsNoTracking()
            .Where(m => m.OrganizationId == organizationId && m.BranchId == branchId && shiftIds.Contains(m.ShiftId))
            .ToListAsync(cancellationToken);
        var revenue = await dbContext.LedgerEntries
            .AsNoTracking()
            .Where(e => e.OrganizationId == organizationId && e.BranchId == branchId && e.ShiftId != null && shiftIds.Contains(e.ShiftId.Value))
            .RevenueEntries(dbContext.LedgerEntries)
            .ToListAsync(cancellationToken);
        var cashLedger = await dbContext.LedgerEntries
            .AsNoTracking()
            .Where(e => e.OrganizationId == organizationId && e.BranchId == branchId && e.ShiftId != null && shiftIds.Contains(e.ShiftId.Value))
            .CashEntries(dbContext.LedgerEntries)
            .ToListAsync(cancellationToken);
        var openedFrom = await dbContext.Shifts
            .Where(s => shiftIds.Contains(s.ShiftId))
            .MinAsync(s => (DateTimeOffset?)s.OpenedAtUtc, cancellationToken);
        // Отпустить без оплаты можно и между сменами: такое списание достаётся следующей смене, поэтому окно
        // смены начинается с закрытия предыдущей.
        var closings = openedFrom is null
            ? []
            : await dbContext.Shifts
                .AsNoTracking()
                .Where(s => s.OrganizationId == organizationId && s.BranchId == branchId && s.ClosedAtUtc != null)
                .Select(s => s.ClosedAtUtc!.Value)
                .ToListAsync(cancellationToken);
        var earliestClosing = openedFrom is { } first
            ? closings.Where(closedAt => closedAt <= first).Select(closedAt => (DateTimeOffset?)closedAt).Max()
            : null;
        var writeOffsFrom = earliestClosing ?? DateTimeOffset.MinValue;
        var writeOffs = openedFrom is null
            ? []
            : await dbContext.AuditRecords
                .AsNoTracking()
                .Where(a => a.OrganizationId == organizationId && a.BranchId == branchId &&
                    a.Action == AuditActionNames.EndSession && a.Outcome == AuditOutcome.Succeeded &&
                    a.AmountMinorUnits != null && a.CreatedAtUtc >= writeOffsFrom)
                .ToListAsync(cancellationToken);
        return new ShiftRevenueSources(
            ledger.ToLookup(e => e.ShiftId!.Value),
            payments.ToLookup(p => p.ShiftId),
            sales.ToLookup(s => s.ShiftId),
            cashMovements.ToLookup(m => m.ShiftId),
            revenue.ToLookup(e => e.ShiftId!.Value),
            cashLedger.ToLookup(e => e.ShiftId!.Value),
            writeOffs,
            closings,
            await StaffNamesAsync(
                organizationId,
                await dbContext.Shifts.AsNoTracking().Where(s => shiftIds.Contains(s.ShiftId)).ToListAsync(cancellationToken),
                cancellationToken));
    }

    private sealed record ShiftRevenueSources(
        ILookup<Guid, LedgerEntryEntity> Ledger,
        ILookup<Guid, PaymentEntity> Payments,
        ILookup<Guid, PosSaleEntity> Sales,
        ILookup<Guid, CashMovementEntity> CashMovements,
        ILookup<Guid, RevenueLedgerEntry> Revenue,
        ILookup<Guid, LedgerEntryEntity> CashLedger,
        IReadOnlyList<AuditRecordEntity> WriteOffs,
        IReadOnlyList<DateTimeOffset> Closings,
        IReadOnlyDictionary<Guid, string> StaffNames);

    private static ShiftRevenueDto BuildShiftRevenue(ShiftEntity shift, ShiftRevenueSources data)
    {
        var currency = shift.CurrencyCode;
        bool Cur(string code) => IsCurrency(code, currency);

        var previousClosing = data.Closings
            .Where(closedAt => closedAt <= shift.OpenedAtUtc && closedAt != shift.ClosedAtUtc)
            .DefaultIfEmpty(DateTimeOffset.MinValue)
            .Max();

        // Refund payments are stored with a NEGATIVE AmountMinorUnits (see EfPosService.RefundSaleAsync),
        // so summing payment+refund amounts as-is yields the correct net; do not negate refunds.
        var ledger = data.Ledger[shift.ShiftId].ToList();
        var payments = data.Payments[shift.ShiftId].ToList();
        var sales = data.Sales[shift.ShiftId].ToList();
        var cashMovements = data.CashMovements[shift.ShiftId].ToList();

        // Одно правило с «Сводкой» (BranchRevenue), только по смене, а не по дню. Неявка — заработок клуба,
        // но не проданное время: отдельной строкой, иначе отчёт покажет часы, которых не было.
        var revenue = data.Revenue[shift.ShiftId].Where(e => Cur(e.CurrencyCode)).ToList();
        var earnedTime = revenue.Where(e => !e.IsNoShow && !e.IsTournament).Sum(e => e.Impact);
        var earnedNoShow = revenue.Where(e => e.IsNoShow).Sum(e => e.Impact);
        var earnedTournaments = revenue.Where(e => e.IsTournament).Sum(e => e.Impact);
        // Чек — в смену, где оплачен, возврат — в смену, где отдан (его платёж). Раньше возвращённый чек
        // выпадал из смены продажи задним числом, а смена возврата его не видела.
        var earnedGoods = sales.Where(s => Cur(s.CurrencyCode) && s.PaidAtUtc != null).Sum(s => s.TotalMinorUnits)
            + payments.Where(p => p.PosSaleId != null && p.PaymentKind == PaymentKindNames.Refund && Cur(p.CurrencyCode))
                .Sum(p => p.AmountMinorUnits);

        long MethodNet(string method) =>
            payments
                .Where(p => p.PaymentMethod == method && Cur(p.CurrencyCode)
                    && (p.PaymentKind == PaymentKindNames.Payment || p.PaymentKind == PaymentKindNames.Refund))
                .Sum(p => p.AmountMinorUnits);

        var cash = MethodNet(PaymentMethodNames.Cash);
        var nonCash = MethodNet(PaymentMethodNames.CardManual);
        var walletTopUps = ledger
            .Where(e => e.EntryType == LedgerEntryTypeNames.TopUp && Cur(e.CurrencyCode))
            .Sum(e => e.AmountMinorUnits);

        var drawer = ShiftExpectedCash.Compute(shift, cashMovements, payments, data.CashLedger[shift.ShiftId]);
        var settledGoods = sales
            .Where(s => s.SessionId != null && s.PaidAtUtc != null
                && !payments.Any(p => p.PosSaleId == s.PosSaleId && p.PaymentKind == PaymentKindNames.Payment))
            .GroupBy(s => s.SessionId!.Value)
            .ToDictionary(group => group.Key, group => group.Sum(s => s.TotalMinorUnits));
        var gameCash = ShiftExpectedCash.GameCash(payments.Where(p => Cur(p.CurrencyCode)), settledGoods);
        var expectedCash = drawer.Expected;
        var isClosed = shift.State == ShiftStateNames.Closed;

        return new ShiftRevenueDto(
            shift.ShiftId,
            shift.OrganizationId,
            shift.BranchId,
            shift.OpenedByStaffUserId,
            shift.ClosedByStaffUserId,
            shift.State,
            new EarnedBreakdownDto(
                Money(currency, earnedTime),
                Money(currency, earnedGoods),
                Money(currency, earnedNoShow),
                Money(currency, earnedTournaments),
                Money(currency, earnedTime + earnedGoods + earnedNoShow + earnedTournaments)),
            new InflowBreakdownDto(Money(currency, cash), Money(currency, nonCash), Money(currency, walletTopUps), Money(currency, cash + nonCash)),
            new CashReconciliationDto(
                Money(currency, shift.StartingCashMinorUnits),
                Money(currency, expectedCash),
                isClosed ? Money(currency, shift.CountedCashMinorUnits) : null,
                isClosed ? Money(currency, shift.CountedCashMinorUnits - expectedCash) : null,
                Money(currency, drawer.PosCashPayments + drawer.PosCashRefunds),
                Money(currency, drawer.BillingCash - drawer.DebtCash),
                Money(currency, drawer.DebtCash),
                Money(currency, drawer.CashIn),
                Money(currency, drawer.CashOut),
                Money(currency, gameCash)),
            shift.OpenedAtUtc,
            shift.ClosedAtUtc,
            Money(currency, data.WriteOffs
                .Where(a => a.CreatedAtUtc > previousClosing && (shift.ClosedAtUtc is null || a.CreatedAtUtc <= shift.ClosedAtUtc))
                .Sum(a => a.AmountMinorUnits ?? 0)),
            data.StaffNames.GetValueOrDefault(shift.OpenedByStaffUserId),
            Name(data.StaffNames, shift.ClosedByStaffUserId),
            shift.ManagerSignOffStaffUserId,
            Name(data.StaffNames, shift.ManagerSignOffStaffUserId),
            shift.SignOffReason);
    }

    // Выгрузка и список смен периода — весь период целиком; страницей режется только экран.
    private static int NormalizeLimit(ReportSearchQuery query) =>
        query.All ? int.MaxValue : query.Limit is null or <= 0 ? DefaultLimit : Math.Min(query.Limit.Value, MaxLimit);

    private static bool IsCurrency(string actual, string expected)
    {
        return string.Equals(
            CurrencyCodes.Normalize(actual),
            CurrencyCodes.Normalize(expected),
            StringComparison.Ordinal);
    }

    private static long CheckedSum(IEnumerable<long> values)
    {
        return values.Aggregate(0L, (total, value) => checked(total + value));
    }

    private DateTimeOffset Now() => (timeProvider ?? TimeProvider.System).GetUtcNow();

    // «Завершается» — уже закрыта и посчитана, ждём только, пока ПК подтвердит блокировку. ПК без связи
    // не подтвердит часами, поэтому игра кончилась в момент закрытия, а не «идёт» дальше.
    private static DateTimeOffset? ClosedAt(string state, DateTimeOffset? endedAtUtc, DateTimeOffset updatedAtUtc) =>
        endedAtUtc ?? (state == SessionStateNames.Ending ? updatedAtUtc : null);

    // Сыгранное, а не заказанное: идущая сессия — по «сейчас» (на паузе — по началу паузы), законченная —
    // по концу. Будущие часы до EndsAtUtc ещё никто не играл.
    private static int PlayedSeconds(
        DateTimeOffset? startedAtUtc,
        DateTimeOffset? endedAtUtc,
        DateTimeOffset? endsAtUtc,
        DateTimeOffset? pausedAtUtc,
        int totalPausedSeconds,
        DateTimeOffset now)
    {
        if (startedAtUtc is not { } started)
        {
            return 0;
        }

        var end = endedAtUtc ?? (endsAtUtc is { } planned && planned < now ? planned : now);
        if (pausedAtUtc is { } pausedAt && pausedAt < end)
        {
            end = pausedAt;
        }

        var seconds = Math.Floor((end - started).TotalSeconds) - Math.Max(0, totalPausedSeconds);
        return (int)Math.Clamp(seconds, 0, int.MaxValue);
    }

    private static MoneyDto Money(string currencyCode, long minorUnits)
    {
        return new MoneyDto(currencyCode, minorUnits);
    }
}
