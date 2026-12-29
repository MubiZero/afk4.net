using AFK4.Shared.Contracts.Sessions;
using AFK4.Platform.Api.Data;
using AFK4.Platform.Api.Reports;
using AFK4.Shared.Contracts.Billing;
using AFK4.Shared.Contracts.Payments;
using AFK4.Shared.Contracts.Pos;
using AFK4.Shared.Contracts.Shifts;
using Microsoft.EntityFrameworkCore;

namespace AFK4.Platform.Api.Tests;

public sealed class EfReportServiceTests
{
    private static readonly Guid ActorStaffUserId = Guid.Parse("55555555-5555-4555-8555-555555555555");
    private static readonly Guid OtherBranchId = Guid.Parse("99999999-9999-4999-8999-999999999999");
    private static readonly DateTimeOffset ReportDay = DateTimeOffset.Parse("2026-05-14T00:00:00Z");

    [Fact]
    public async Task GetShiftReportAsync_ReturnsBranchRowsNewestFirstWithCashAggregates()
    {
        await using var db = CreateDbContext();
        var service = new EfReportService(db);
        var closedShiftId = Guid.Parse("11111111-1111-4111-8111-111111111111");
        var openShiftId = Guid.Parse("22222222-2222-4222-8222-222222222222");
        SeedShift(db, closedShiftId, ShiftStateNames.Closed, ReportDay.AddHours(9), countedCash: 67000);
        SeedShift(db, openShiftId, ShiftStateNames.Open, ReportDay.AddHours(12), countedCash: 0);
        SeedShift(
            db,
            Guid.Parse("33333333-3333-4333-8333-333333333333"),
            ShiftStateNames.Closed,
            ReportDay.AddHours(13),
            countedCash: 12345,
            branchId: OtherBranchId);
        SeedCashMovement(db, closedShiftId, CashMovementTypeNames.CashIn, 5000);
        SeedCashMovement(db, closedShiftId, CashMovementTypeNames.CashOut, 1000);
        SeedPayment(db, closedShiftId, Guid.NewGuid(), PaymentMethodNames.Cash, "payment", 2400);
        SeedPayment(db, closedShiftId, Guid.NewGuid(), PaymentMethodNames.Cash, "refund", -1200);
        SeedPayment(db, closedShiftId, Guid.NewGuid(), PaymentMethodNames.CardManual, "payment", 9999);
        SeedShiftLedgerEntry(db, closedShiftId, LedgerEntryTypeNames.TopUp, 10000);
        SeedShiftLedgerEntry(db, closedShiftId, LedgerEntryTypeNames.DebtPayment, -3000);
        SeedShiftLedgerEntry(db, closedShiftId, LedgerEntryTypeNames.ManualCorrection, -500);
        SeedShiftLedgerEntry(db, closedShiftId, LedgerEntryTypeNames.GameplayCharge, -9000);
        await db.SaveChangesAsync();

        var result = await service.GetShiftReportAsync(
            TestIds.OrganizationId,
            TestIds.BranchId,
            new ReportSearchQuery(ReportDay, ReportDay.AddDays(1), 10),
            CancellationToken.None);

        Assert.Equal(10, result.Limit);
        Assert.Collection(
            result.Rows,
            first =>
            {
                Assert.Equal(openShiftId, first.ShiftId);
                Assert.Null(first.CountedCash);
                Assert.Null(first.Difference);
            },
            second =>
            {
                Assert.Equal(closedShiftId, second.ShiftId);
                Assert.Equal(4000, second.CashMovementsTotal.MinorUnits);
                Assert.Equal(2400, second.PosCashPaymentsTotal.MinorUnits);
                Assert.Equal(-1200, second.PosRefundsTotal.MinorUnits);
                Assert.Equal(12500, second.BillingCashImpactTotal.MinorUnits);
                Assert.Equal(67700, second.ExpectedCash.MinorUnits);
                Assert.Equal(67000, second.CountedCash?.MinorUnits);
                Assert.Equal(-700, second.Difference?.MinorUnits);
            });
    }

    [Fact]
    public async Task MixedPaymentRefund_ReportsCashAndSaleEconomicsWithoutDoubleCounting()
    {
        await using var db = CreateDbContext();
        var shiftId = Guid.NewGuid();
        var saleId = Guid.NewGuid();
        SeedShift(db, shiftId, ShiftStateNames.Closed, ReportDay.AddHours(9), countedCash: 50_000);
        SeedSale(
            db,
            saleId,
            shiftId,
            PosSaleStateNames.Refunded,
            10_000,
            ReportDay.AddHours(11),
            refundedAtUtc: ReportDay.AddHours(12));
        SeedSaleLine(db, saleId, quantity: 2, lineTotal: 10_000, unitCostMinorUnits: 1_500);
        SeedPayment(db, shiftId, saleId, PaymentMethodNames.Wallet, "payment", 4_000);
        SeedPayment(db, shiftId, saleId, PaymentMethodNames.Cash, "payment", 6_000);
        SeedPayment(db, shiftId, saleId, PaymentMethodNames.Wallet, "refund", -4_000);
        SeedPayment(db, shiftId, saleId, PaymentMethodNames.Cash, "refund", -6_000);
        await db.SaveChangesAsync();

        var service = new EfReportService(db);
        var query = new ReportSearchQuery(ReportDay, ReportDay.AddDays(1), 10);
        var shiftReport = await service.GetShiftReportAsync(
            TestIds.OrganizationId,
            TestIds.BranchId,
            query,
            CancellationToken.None);
        var salesReport = await service.GetSalesReportAsync(
            TestIds.OrganizationId,
            TestIds.BranchId,
            query,
            CancellationToken.None);

        var shift = Assert.Single(shiftReport.Rows);
        Assert.Equal(6_000, shift.PosCashPaymentsTotal.MinorUnits);
        Assert.Equal(-6_000, shift.PosRefundsTotal.MinorUnits);
        Assert.Equal(50_000, shift.ExpectedCash.MinorUnits);

        var sale = Assert.Single(salesReport.Rows);
        Assert.Equal(10_000, sale.PaidAmount.MinorUnits);
        Assert.Equal(-10_000, sale.RefundAmount.MinorUnits);
        Assert.Equal(3_000, sale.GrossCostOfGoods.MinorUnits);
        Assert.Equal(-3_000, sale.RefundedCostOfGoods.MinorUnits);
        Assert.Equal(0, sale.NetCostOfGoods.MinorUnits);
        Assert.Equal(10_000, salesReport.GrossSalesTotal.MinorUnits);
        Assert.Equal(-10_000, salesReport.RefundsTotal.MinorUnits);
        Assert.Equal(3_000, salesReport.GrossCostOfGoodsTotal.MinorUnits);
        Assert.Equal(-3_000, salesReport.RefundedCostOfGoodsTotal.MinorUnits);
    }

    [Fact]
    public async Task GetSalesReportAsync_ReturnsRowsAndTotalsForBranch()
    {
        await using var db = CreateDbContext();
        var service = new EfReportService(db);
        var shiftId = Guid.Parse("11111111-1111-4111-8111-111111111111");
        var refundedSaleId = Guid.Parse("aaaaaaaa-aaaa-4aaa-aaaa-aaaaaaaaaaaa");
        var paidSaleId = Guid.Parse("bbbbbbbb-bbbb-4bbb-bbbb-bbbbbbbbbbbb");
        SeedShift(db, shiftId, ShiftStateNames.Open, ReportDay.AddHours(8), countedCash: 0);
        SeedSale(db, refundedSaleId, shiftId, PosSaleStateNames.Refunded, 2400, ReportDay.AddHours(11), refundedAtUtc: ReportDay.AddHours(12));
        SeedSale(db, paidSaleId, shiftId, PosSaleStateNames.Paid, 5000, ReportDay.AddHours(13));
        SeedSale(db, Guid.Parse("cccccccc-cccc-4ccc-cccc-cccccccccccc"), shiftId, PosSaleStateNames.Paid, 9999, ReportDay.AddHours(14), OtherBranchId);
        SeedSaleLine(db, refundedSaleId, quantity: 2, lineTotal: 2400, unitCostMinorUnits: 400);
        SeedSaleLine(db, paidSaleId, quantity: 1, lineTotal: 5000, unitCostMinorUnits: 1500);
        SeedPayment(db, refundedSaleId, refundedSaleId, PaymentMethodNames.Cash, "payment", 2400);
        SeedPayment(db, refundedSaleId, refundedSaleId, PaymentMethodNames.Cash, "refund", -2400);
        SeedPayment(db, paidSaleId, paidSaleId, PaymentMethodNames.CardManual, "payment", 5000);
        await db.SaveChangesAsync();

        var result = await service.GetSalesReportAsync(
            TestIds.OrganizationId,
            TestIds.BranchId,
            new ReportSearchQuery(ReportDay, ReportDay.AddDays(1), 500),
            CancellationToken.None);

        Assert.Equal(200, result.Limit);
        Assert.Equal(7400, result.GrossSalesTotal.MinorUnits);
        Assert.Equal(-2400, result.RefundsTotal.MinorUnits);
        Assert.Equal(5000, result.NetSalesTotal.MinorUnits);
        Assert.Equal(2300, result.GrossCostOfGoodsTotal.MinorUnits);
        Assert.Equal(-800, result.RefundedCostOfGoodsTotal.MinorUnits);
        Assert.Equal(1500, result.NetCostOfGoodsTotal.MinorUnits);
        Assert.Collection(
            result.Rows,
            first =>
            {
                Assert.Equal(paidSaleId, first.PosSaleId);
                Assert.Equal(5000, first.PaidAmount.MinorUnits);
                Assert.Equal(1, first.ItemQuantity);
                Assert.Equal(1500, first.GrossCostOfGoods.MinorUnits);
                Assert.Equal(0, first.RefundedCostOfGoods.MinorUnits);
                Assert.Equal(1500, first.NetCostOfGoods.MinorUnits);
            },
            second =>
            {
                Assert.Equal(refundedSaleId, second.PosSaleId);
                Assert.Equal(2400, second.PaidAmount.MinorUnits);
                Assert.Equal(-2400, second.RefundAmount.MinorUnits);
                Assert.Equal(2, second.ItemQuantity);
                Assert.Equal(800, second.GrossCostOfGoods.MinorUnits);
                Assert.Equal(-800, second.RefundedCostOfGoods.MinorUnits);
                Assert.Equal(0, second.NetCostOfGoods.MinorUnits);
            });
    }

    [Fact]
    public async Task GetSalesReportAsync_LimitAppliesOnlyToRows_NotTotals()
    {
        await using var db = CreateDbContext();
        var shiftId = Guid.NewGuid();
        var olderSaleId = Guid.NewGuid();
        var newerSaleId = Guid.NewGuid();
        SeedSale(db, olderSaleId, shiftId, PosSaleStateNames.Paid, 2_000, ReportDay.AddHours(10));
        SeedSale(db, newerSaleId, shiftId, PosSaleStateNames.Paid, 5_000, ReportDay.AddHours(11));
        SeedSaleLine(db, olderSaleId, quantity: 1, lineTotal: 2_000, unitCostMinorUnits: 500);
        SeedSaleLine(db, newerSaleId, quantity: 1, lineTotal: 5_000, unitCostMinorUnits: 1_500);
        SeedPayment(db, shiftId, olderSaleId, PaymentMethodNames.Cash, "payment", 2_000);
        SeedPayment(db, shiftId, newerSaleId, PaymentMethodNames.Cash, "payment", 5_000);
        await db.SaveChangesAsync();

        var result = await new EfReportService(db).GetSalesReportAsync(
            TestIds.OrganizationId,
            TestIds.BranchId,
            new ReportSearchQuery(ReportDay, ReportDay.AddDays(1), 1),
            CancellationToken.None);

        Assert.Single(result.Rows);
        Assert.Equal(newerSaleId, result.Rows[0].PosSaleId);
        Assert.Equal(7_000, result.GrossSalesTotal.MinorUnits);
        Assert.Equal(2_000, result.GrossCostOfGoodsTotal.MinorUnits);
    }

    [Fact]
    public async Task GetSalesReportAsync_LineCurrencyDiffersFromSale_FailsClosed()
    {
        await using var db = CreateDbContext();
        var saleId = Guid.NewGuid();
        var shiftId = Guid.NewGuid();
        SeedSale(db, saleId, shiftId, PosSaleStateNames.Paid, 5000, ReportDay.AddHours(13));
        SeedSaleLine(
            db,
            saleId,
            quantity: 1,
            lineTotal: 5000,
            unitCostMinorUnits: 1500,
            currencyCode: "USD");
        await db.SaveChangesAsync();

        var exception = await Assert.ThrowsAsync<InvalidOperationException>(() =>
            new EfReportService(db).GetSalesReportAsync(
                TestIds.OrganizationId,
                TestIds.BranchId,
                new ReportSearchQuery(ReportDay, ReportDay.AddDays(1), 1),
                CancellationToken.None));

        Assert.Contains("line currency", exception.Message, StringComparison.OrdinalIgnoreCase);
        Assert.Contains(saleId.ToString("D"), exception.Message, StringComparison.Ordinal);
    }

    [Fact]
    public async Task GetSalesReportAsync_RangeContainsMultipleSaleCurrencies_FailsClosed()
    {
        await using var db = CreateDbContext();
        var shiftId = Guid.NewGuid();
        SeedSale(db, Guid.NewGuid(), shiftId, PosSaleStateNames.Paid, 5000, ReportDay.AddHours(13));
        SeedSale(
            db,
            Guid.NewGuid(),
            shiftId,
            PosSaleStateNames.Paid,
            6000,
            ReportDay.AddHours(14),
            currencyCode: "USD");
        await db.SaveChangesAsync();

        var exception = await Assert.ThrowsAsync<InvalidOperationException>(() =>
            new EfReportService(db).GetSalesReportAsync(
                TestIds.OrganizationId,
                TestIds.BranchId,
                new ReportSearchQuery(ReportDay, ReportDay.AddDays(1), 1),
                CancellationToken.None));

        Assert.Contains("multiple currencies", exception.Message, StringComparison.OrdinalIgnoreCase);
        Assert.Contains("TJS", exception.Message, StringComparison.Ordinal);
        Assert.Contains("USD", exception.Message, StringComparison.Ordinal);
    }

    [Fact]
    public async Task GetSalesReportAsync_PaymentCurrencyDiffersFromSale_FailsClosed()
    {
        await using var db = CreateDbContext();
        var saleId = Guid.NewGuid();
        var shiftId = Guid.NewGuid();
        SeedSale(db, saleId, shiftId, PosSaleStateNames.Paid, 5000, ReportDay.AddHours(13));
        SeedPayment(
            db,
            shiftId,
            saleId,
            PaymentMethodNames.CardManual,
            "payment",
            5000,
            currencyCode: "USD");
        await db.SaveChangesAsync();

        var exception = await Assert.ThrowsAsync<InvalidOperationException>(() =>
            new EfReportService(db).GetSalesReportAsync(
                TestIds.OrganizationId,
                TestIds.BranchId,
                new ReportSearchQuery(ReportDay, ReportDay.AddDays(1), 10),
                CancellationToken.None));

        Assert.Contains("payment currency", exception.Message, StringComparison.OrdinalIgnoreCase);
        Assert.Contains(saleId.ToString("D"), exception.Message, StringComparison.Ordinal);
    }

    [Fact]
    public async Task GetGameplayTimeReportAsync_ReturnsSessionRowsWithLedgerAggregates()
    {
        await using var db = CreateDbContext();
        var service = new EfReportService(db);
        var endedSessionId = Guid.Parse("44444444-4444-4444-8444-444444444444");
        var activeSessionId = Guid.Parse("55555555-5555-4555-8555-555555555555");
        SeedSession(db, endedSessionId, "registered", ReportDay.AddHours(10), ReportDay.AddHours(12));
        SeedSession(db, activeSessionId, "guest", ReportDay.AddHours(13), null, ReportDay.AddHours(15));
        SeedSession(
            db,
            Guid.Parse("66666666-6666-4666-8666-666666666666"),
            "guest",
            ReportDay.AddHours(14),
            ReportDay.AddHours(15),
            branchId: OtherBranchId);
        SeedSessionLedgerEntry(db, endedSessionId, LedgerEntryTypeNames.GameplayCharge, -12000);
        SeedSessionLedgerEntry(db, endedSessionId, LedgerEntryTypeNames.PostpaidDebt, 3000);
        SeedSessionLedgerEntry(db, endedSessionId, LedgerEntryTypeNames.PackageConsumption, 0, quantitySeconds: -1800);
        SeedSessionLedgerEntry(db, endedSessionId, LedgerEntryTypeNames.BonusConsumption, 0, quantitySeconds: -600);
        await db.SaveChangesAsync();

        var result = await service.GetGameplayTimeReportAsync(
            TestIds.OrganizationId,
            TestIds.BranchId,
            new ReportSearchQuery(ReportDay, ReportDay.AddDays(1), 10),
            CancellationToken.None);

        Assert.Equal(14400, result.TotalDurationSeconds);
        Assert.Equal(1800, result.TotalPackageSeconds);
        Assert.Equal(600, result.TotalBonusSeconds);
        Assert.Equal(15000, result.GameplayRevenueTotal.MinorUnits);
        Assert.Collection(
            result.Rows,
            first =>
            {
                Assert.Equal(activeSessionId, first.SessionId);
                Assert.Equal(7200, first.DurationSeconds);
                Assert.Equal(0, first.GameplayRevenue.MinorUnits);
            },
            second =>
            {
                Assert.Equal(endedSessionId, second.SessionId);
                Assert.Equal(7200, second.DurationSeconds);
                Assert.Equal(1800, second.PackageSeconds);
                Assert.Equal(600, second.BonusSeconds);
                Assert.Equal(15000, second.GameplayRevenue.MinorUnits);
            });
    }

    // Пакет списывается вперёд на весь заказ: «из пакетов» не может быть больше сыгранного.
    [Fact]
    public async Task GetGameplayTimeReportAsync_PackageHoursNeverExceedPlayedHours()
    {
        await using var db = CreateDbContext();
        var sessionId = Guid.NewGuid();
        SeedSession(db, sessionId, "registered", ReportDay.AddHours(10), ReportDay.AddHours(10).AddMinutes(6));
        SeedSessionLedgerEntry(db, sessionId, LedgerEntryTypeNames.PackageConsumption, 0, quantitySeconds: -3600);
        SeedSessionLedgerEntry(db, sessionId, LedgerEntryTypeNames.BonusConsumption, 0, quantitySeconds: -600);
        await db.SaveChangesAsync();

        var result = await new EfReportService(db).GetGameplayTimeReportAsync(
            TestIds.OrganizationId, TestIds.BranchId,
            new ReportSearchQuery(ReportDay, ReportDay.AddDays(1), 10), CancellationToken.None);

        Assert.Equal(360, result.TotalDurationSeconds);
        Assert.Equal(360, result.TotalPackageSeconds);
        Assert.Equal(0, result.TotalBonusSeconds);
        Assert.Equal(360, Assert.Single(result.Rows).PackageSeconds);
    }

    // Та же «Выручка за игру», что в «Выручке»: проданный пакет входит, возврат за ранний конец вычтен.
    [Fact]
    public async Task GetGameplayTimeReportAsync_RevenueFollowsBranchRevenueRule()
    {
        await using var db = CreateDbContext();
        var sessionId = Guid.NewGuid();
        SeedSession(db, sessionId, "registered", ReportDay.AddHours(10), ReportDay.AddHours(11));
        SeedSessionLedgerEntry(db, sessionId, LedgerEntryTypeNames.GameplayCharge, -1_200);
        await db.SaveChangesAsync();
        var charge = await db.LedgerEntries.SingleAsync();
        SeedSessionLedgerEntry(db, sessionId, LedgerEntryTypeNames.Refund, 900);
        db.ChangeTracker.Entries<LedgerEntryEntity>().Single(entry => entry.State == EntityState.Added)
            .Entity.ReversesLedgerEntryId = charge.LedgerEntryId;
        SeedSessionLedgerEntry(db, sessionId, LedgerEntryTypeNames.PackagePurchase, -4_000);
        db.ChangeTracker.Entries<LedgerEntryEntity>().Single(entry => entry.Entity.EntryType == LedgerEntryTypeNames.PackagePurchase)
            .Entity.SessionId = null;
        await db.SaveChangesAsync();

        var result = await new EfReportService(db).GetGameplayTimeReportAsync(
            TestIds.OrganizationId, TestIds.BranchId,
            new ReportSearchQuery(ReportDay, ReportDay.AddDays(1), 10), CancellationToken.None);

        Assert.Equal(4_300, result.GameplayRevenueTotal.MinorUnits);
        Assert.Equal(300, Assert.Single(result.Rows).GameplayRevenue.MinorUnits);
    }

    // Бар, оплаченный вместе с сессией, платежа на чек не имеет, но деньги за него взяты.
    [Fact]
    public async Task GetSalesReportAsync_SalePaidWithSession_CountsAsSold()
    {
        await using var db = CreateDbContext();
        var saleId = Guid.NewGuid();
        SeedSale(db, saleId, Guid.NewGuid(), PosSaleStateNames.Paid, 700, ReportDay.AddHours(10));
        db.PosSales.Local.Single().SessionId = Guid.NewGuid();
        SeedSaleLine(db, saleId, quantity: 1, lineTotal: 700, unitCostMinorUnits: 100);
        await db.SaveChangesAsync();

        var result = await new EfReportService(db).GetSalesReportAsync(
            TestIds.OrganizationId, TestIds.BranchId,
            new ReportSearchQuery(ReportDay, ReportDay.AddDays(1), 10), CancellationToken.None);

        Assert.Equal(700, result.GrossSalesTotal.MinorUnits);
        Assert.Equal(700, Assert.Single(result.Rows).PaidAmount.MinorUnits);
    }

    // Расчёт прошёл, а ПК не на связи и блокировку не подтвердил: сессия «завершается» без конца.
    // Время игры на этом останавливается, а не тикает до сих пор.
    [Fact]
    public async Task GetGameplayTimeReportAsync_EndingSession_StopsAtTheMomentItWasClosed()
    {
        await using var db = CreateDbContext();
        var sessionId = Guid.NewGuid();
        SeedSession(db, sessionId, "guest", ReportDay.AddHours(10), null);
        var session = db.Sessions.Local.Single();
        session.State = SessionStateNames.Ending;
        session.UpdatedAtUtc = ReportDay.AddHours(11);
        await db.SaveChangesAsync();

        var result = await new EfReportService(db).GetGameplayTimeReportAsync(
            TestIds.OrganizationId,
            TestIds.BranchId,
            new ReportSearchQuery(ReportDay, ReportDay.AddDays(1), 10),
            CancellationToken.None);

        var row = Assert.Single(result.Rows);
        Assert.Equal(3_600, row.DurationSeconds);
        Assert.Equal(ReportDay.AddHours(11), row.EndedAtUtc);
        Assert.Equal(3_600, result.TotalDurationSeconds);
    }

    [Fact]
    public async Task GetGameplayTimeReportAsync_LimitAppliesOnlyToRows_NotTotals()
    {
        await using var db = CreateDbContext();
        var olderSessionId = Guid.NewGuid();
        var newerSessionId = Guid.NewGuid();
        SeedSession(db, olderSessionId, "guest", ReportDay.AddHours(8), ReportDay.AddHours(9));
        SeedSession(db, newerSessionId, "guest", ReportDay.AddHours(10), ReportDay.AddHours(12));
        SeedSessionLedgerEntry(db, olderSessionId, LedgerEntryTypeNames.GameplayCharge, -2_000);
        SeedSessionLedgerEntry(db, newerSessionId, LedgerEntryTypeNames.GameplayCharge, -5_000);
        await db.SaveChangesAsync();

        var result = await new EfReportService(db).GetGameplayTimeReportAsync(
            TestIds.OrganizationId,
            TestIds.BranchId,
            new ReportSearchQuery(ReportDay, ReportDay.AddDays(1), 1),
            CancellationToken.None);

        Assert.Single(result.Rows);
        Assert.Equal(newerSessionId, result.Rows[0].SessionId);
        Assert.Equal(10_800, result.TotalDurationSeconds);
        Assert.Equal(7_000, result.GameplayRevenueTotal.MinorUnits);
    }

    [Fact]
    public async Task GetCashOperationReportAsync_ReturnsCashImpactRowsAndTotals()
    {
        await using var db = CreateDbContext();
        var service = new EfReportService(db);
        var shiftId = Guid.Parse("11111111-1111-4111-8111-111111111111");
        var saleId = Guid.Parse("77777777-7777-4777-8777-777777777777");
        SeedShift(db, shiftId, ShiftStateNames.Open, ReportDay.AddHours(8), countedCash: 0);
        SeedCashMovement(db, shiftId, CashMovementTypeNames.CashIn, 5000, ReportDay.AddHours(9));
        SeedCashMovement(db, shiftId, CashMovementTypeNames.CashOut, 1000, ReportDay.AddHours(10));
        SeedPayment(db, shiftId, saleId, PaymentMethodNames.Cash, "payment", 2400, ReportDay.AddHours(11));
        SeedPayment(db, shiftId, saleId, PaymentMethodNames.Cash, "refund", -1200, ReportDay.AddHours(12));
        SeedPayment(db, shiftId, saleId, PaymentMethodNames.CardManual, "payment", 9999, ReportDay.AddHours(13));
        SeedShiftLedgerEntry(db, shiftId, LedgerEntryTypeNames.TopUp, 10000, createdAtUtc: ReportDay.AddHours(14));
        SeedShiftLedgerEntry(db, shiftId, LedgerEntryTypeNames.DebtPayment, -3000, createdAtUtc: ReportDay.AddHours(15));
        SeedShiftLedgerEntry(db, shiftId, LedgerEntryTypeNames.ManualCorrection, -500, createdAtUtc: ReportDay.AddHours(16));
        SeedShiftLedgerEntry(db, shiftId, LedgerEntryTypeNames.Refund, -700, createdAtUtc: ReportDay.AddHours(17));
        await db.SaveChangesAsync();

        var result = await service.GetCashOperationReportAsync(
            TestIds.OrganizationId,
            TestIds.BranchId,
            new ReportSearchQuery(ReportDay, ReportDay.AddDays(1), 20),
            CancellationToken.None);

        Assert.Equal(20400, result.CashInTotal.MinorUnits);
        Assert.Equal(-3400, result.CashOutTotal.MinorUnits);
        Assert.Equal(17000, result.NetCashTotal.MinorUnits);
        Assert.Equal(8, result.Rows.Count);
        Assert.Equal(LedgerEntryTypeNames.Refund, result.Rows[0].OperationType);
        Assert.Equal(-700, result.Rows[0].CashImpact.MinorUnits);
        Assert.DoesNotContain(result.Rows, row => row.OperationType == PaymentMethodNames.CardManual);
    }

    // Аудит 12.2026: отчёт кассовых операций и расчёт кассы смены считали по разным правилам. Возврат
    // пополнения видел только отчёт, правку долга засчитывали оба, и смена показывала ложную недостачу.
    [Fact]
    public async Task CashOperationReport_AgreesWithTheShiftExpectedCash_OnRefundsAndDebtCorrections()
    {
        await using var db = CreateDbContext();
        var service = new EfReportService(db);
        var shiftId = Guid.NewGuid();
        SeedShift(db, shiftId, ShiftStateNames.Open, ReportDay.AddHours(8), countedCash: 0);
        SeedShiftLedgerEntry(db, shiftId, LedgerEntryTypeNames.TopUp, 10_000, createdAtUtc: ReportDay.AddHours(9));
        SeedShiftLedgerEntry(db, shiftId, LedgerEntryTypeNames.Refund, -2_500, createdAtUtc: ReportDay.AddHours(10));
        SeedShiftLedgerEntry(db, shiftId, LedgerEntryTypeNames.ManualCorrection, 800, createdAtUtc: ReportDay.AddHours(11));
        db.LedgerEntries.Add(new LedgerEntryEntity
        {
            LedgerEntryId = Guid.NewGuid(), OrganizationId = TestIds.OrganizationId, BranchId = TestIds.BranchId,
            ShiftId = shiftId, PlayerAccountId = Guid.NewGuid(), EntryType = LedgerEntryTypeNames.ManualCorrection,
            AccountType = LedgerAccountTypeNames.Debt, AmountMinorUnits = 1_900, CurrencyCode = "TJS",
            Description = "debt correction", Reason = "report seed", CreatedByStaffUserId = ActorStaffUserId,
            CreatedAtUtc = ReportDay.AddHours(12)
        });
        await db.SaveChangesAsync();
        var query = new ReportSearchQuery(ReportDay, ReportDay.AddDays(1), 20);

        var shiftRow = Assert.Single((await service.GetShiftReportAsync(
            TestIds.OrganizationId, TestIds.BranchId, query, CancellationToken.None)).Rows);
        var cashOperations = await service.GetCashOperationReportAsync(
            TestIds.OrganizationId, TestIds.BranchId, query, CancellationToken.None);

        // Пополнение, возврат пополнения и правка кошелька: правка долга наличных не двигает.
        Assert.Equal(10_000 - 2_500 + 800, cashOperations.NetCashTotal.MinorUnits);
        Assert.Equal(50_000 + cashOperations.NetCashTotal.MinorUnits, shiftRow.ExpectedCash.MinorUnits);
    }

    // Журнал кассы отвечает на вопрос «кто взял деньги», и до этого в строке был только
    // идентификатор сотрудника. Экран смены подставлял в колонку «Оператор» имя того, кто сейчас
    // смотрит, — каждое чужое движение выглядело его собственным.
    [Fact]
    public async Task GetCashOperationReportAsync_NamesWhoMadeEachOperation()
    {
        await using var db = CreateDbContext();
        var shiftId = Guid.NewGuid();
        var otherCashier = Guid.Parse("22222222-2222-4222-8222-222222222222");
        var departedCashier = Guid.Parse("33333333-3333-4333-8333-333333333333");
        SeedStaffUser(db, ActorStaffUserId, "Мадина");
        SeedStaffUser(db, otherCashier, "Зарина");
        SeedCashMovement(db, shiftId, CashMovementTypeNames.CashIn, 5_000, ReportDay.AddHours(9));
        SeedCashMovement(db, shiftId, CashMovementTypeNames.CashOut, 1_000, ReportDay.AddHours(10), otherCashier);
        SeedCashMovement(db, shiftId, CashMovementTypeNames.CashOut, 700, ReportDay.AddHours(11), departedCashier);
        await db.SaveChangesAsync();

        var result = await new EfReportService(db).GetCashOperationReportAsync(
            TestIds.OrganizationId,
            TestIds.BranchId,
            new ReportSearchQuery(ReportDay, ReportDay.AddDays(1), 20),
            CancellationToken.None);

        Assert.Equal(3, result.Rows.Count);
        Assert.Equal("Зарина", result.Rows.Single(row => row.CreatedByStaffUserId == otherCashier).CreatedByDisplayName);
        Assert.Equal("Мадина", result.Rows.Single(row => row.CreatedByStaffUserId == ActorStaffUserId).CreatedByDisplayName);
        // Сотрудника удалили из справочника — строка всё равно называет кого-то, а не пустоту.
        Assert.Equal(
            departedCashier.ToString("N")[..8],
            result.Rows.Single(row => row.CreatedByStaffUserId == departedCashier).CreatedByDisplayName);
    }

    [Fact]
    public async Task GetCashOperationReportAsync_LimitAppliesOnlyToRows_NotTotals()
    {
        await using var db = CreateDbContext();
        var shiftId = Guid.NewGuid();
        SeedCashMovement(db, shiftId, CashMovementTypeNames.CashIn, 5_000, ReportDay.AddHours(9));
        SeedCashMovement(db, shiftId, CashMovementTypeNames.CashOut, 1_000, ReportDay.AddHours(10));
        await db.SaveChangesAsync();

        var result = await new EfReportService(db).GetCashOperationReportAsync(
            TestIds.OrganizationId,
            TestIds.BranchId,
            new ReportSearchQuery(ReportDay, ReportDay.AddDays(1), 1),
            CancellationToken.None);

        Assert.Single(result.Rows);
        Assert.Equal(5_000, result.CashInTotal.MinorUnits);
        Assert.Equal(-1_000, result.CashOutTotal.MinorUnits);
        Assert.Equal(4_000, result.NetCashTotal.MinorUnits);
    }

    [Fact]
    public async Task GetOperatorActionReportAsync_GroupsAuditRowsByActorActionAndOutcome()
    {
        await using var db = CreateDbContext();
        var service = new EfReportService(db);
        db.StaffUsers.Add(new StaffUserEntity
        {
            StaffUserId = ActorStaffUserId,
            OrganizationId = TestIds.OrganizationId,
            UserName = "manager",
            NormalizedUserName = "MANAGER",
            DisplayName = "Manager One",
            PasswordHash = "hash",
            IsActive = true,
            CreatedAtUtc = ReportDay
        });
        SeedAuditRecord(db, ActorStaffUserId, "sessions.start", "succeeded", ReportDay.AddHours(9));
        SeedAuditRecord(db, ActorStaffUserId, "sessions.start", "succeeded", ReportDay.AddHours(10));
        SeedAuditRecord(db, ActorStaffUserId, "sessions.end", "denied", ReportDay.AddHours(11));
        SeedAuditRecord(db, null, "system.cleanup", "succeeded", ReportDay.AddHours(12));
        SeedAuditRecord(db, ActorStaffUserId, "sessions.start", "succeeded", ReportDay.AddHours(13), branchId: OtherBranchId);
        await db.SaveChangesAsync();

        var result = await service.GetOperatorActionReportAsync(
            TestIds.OrganizationId,
            TestIds.BranchId,
            new ReportSearchQuery(ReportDay, ReportDay.AddDays(1), 10),
            CancellationToken.None);

        Assert.Equal(4, result.TotalActionCount);
        Assert.Collection(
            result.Rows,
            first =>
            {
                Assert.Null(first.ActorStaffUserId);
                Assert.Equal("System", first.ActorDisplayName);
                Assert.Equal("system.cleanup", first.Action);
                Assert.Equal(1, first.Count);
            },
            second =>
            {
                Assert.Equal(ActorStaffUserId, second.ActorStaffUserId);
                Assert.Equal("Manager One", second.ActorDisplayName);
                Assert.Equal("sessions.end", second.Action);
                Assert.Equal("denied", second.Outcome);
                Assert.Equal(1, second.Count);
            },
            third =>
            {
                Assert.Equal(ActorStaffUserId, third.ActorStaffUserId);
                Assert.Equal("sessions.start", third.Action);
                Assert.Equal(2, third.Count);
            });
    }

    [Fact]
    public async Task GetOperatorActionReportAsync_LeavesOutScreenViewsButKeepsRefusals()
    {
        await using var db = CreateDbContext();
        var service = new EfReportService(db);
        SeedAuditRecord(db, ActorStaffUserId, "dashboard.summary.view", "Succeeded", ReportDay.AddHours(9));
        SeedAuditRecord(db, ActorStaffUserId, "layout.view", "Succeeded", ReportDay.AddHours(10));
        SeedAuditRecord(db, ActorStaffUserId, "audit.view", "Denied", ReportDay.AddHours(11));
        SeedAuditRecord(db, ActorStaffUserId, "billing.refund", "Succeeded", ReportDay.AddHours(12));
        await db.SaveChangesAsync();

        var result = await service.GetOperatorActionReportAsync(
            TestIds.OrganizationId,
            TestIds.BranchId,
            new ReportSearchQuery(ReportDay, ReportDay.AddDays(1), 10),
            CancellationToken.None);

        Assert.Equal(2, result.TotalActionCount);
        Assert.Equal(["billing.refund", "audit.view"], result.Rows.Select(row => row.Action));
    }

    [Fact]
    public async Task GetOperatorActionReportAsync_FilterByActor_ReturnsOnlyThatActorsRows()
    {
        var otherActorId = Guid.Parse("66666666-6666-4666-8666-666666666666");
        await using var db = CreateDbContext();
        var service = new EfReportService(db);
        SeedAuditRecord(db, ActorStaffUserId, "money_action.refund", "succeeded", ReportDay.AddHours(9));
        SeedAuditRecord(db, ActorStaffUserId, "money_action.refund", "succeeded", ReportDay.AddHours(10));
        SeedAuditRecord(db, otherActorId, "money_action.refund", "succeeded", ReportDay.AddHours(11));
        await db.SaveChangesAsync();

        var result = await service.GetOperatorActionReportAsync(
            TestIds.OrganizationId,
            TestIds.BranchId,
            new ReportSearchQuery(ReportDay, ReportDay.AddDays(1), 10, ActorStaffUserId: ActorStaffUserId),
            CancellationToken.None);

        Assert.Equal(2, result.TotalActionCount);
        var row = Assert.Single(result.Rows);
        Assert.Equal(ActorStaffUserId, row.ActorStaffUserId);
        Assert.Equal("money_action.refund", row.Action);
        Assert.Equal(2, row.Count);
    }

    [Fact]
    public async Task GetOperatorActionReportAsync_FilterByAmountRange_ExcludesOutOfRangeAndAmountlessRows()
    {
        await using var db = CreateDbContext();
        var service = new EfReportService(db);
        SeedAuditRecord(db, ActorStaffUserId, "money_action.refund", "succeeded", ReportDay.AddHours(9), amountMinorUnits: 3000);
        SeedAuditRecord(db, ActorStaffUserId, "money_action.refund", "succeeded", ReportDay.AddHours(10), amountMinorUnits: 8000);
        SeedAuditRecord(db, ActorStaffUserId, "sessions.start", "succeeded", ReportDay.AddHours(11));
        await db.SaveChangesAsync();

        var result = await service.GetOperatorActionReportAsync(
            TestIds.OrganizationId,
            TestIds.BranchId,
            new ReportSearchQuery(ReportDay, ReportDay.AddDays(1), 10, MinAmountMinorUnits: 5000),
            CancellationToken.None);

        Assert.Equal(1, result.TotalActionCount);
        var row = Assert.Single(result.Rows);
        Assert.Equal("money_action.refund", row.Action);
        Assert.Equal(1, row.Count);
    }

    private static PlatformDbContext CreateDbContext()
    {
        var options = new DbContextOptionsBuilder<PlatformDbContext>()
            .UseInMemoryDatabase(Guid.NewGuid().ToString("N"))
            .Options;

        return new PlatformDbContext(options);
    }

    private static void SeedShift(
        PlatformDbContext db,
        Guid shiftId,
        string state,
        DateTimeOffset openedAtUtc,
        long countedCash,
        Guid? branchId = null)
    {
        db.Shifts.Add(new ShiftEntity
        {
            ShiftId = shiftId,
            OrganizationId = TestIds.OrganizationId,
            BranchId = branchId ?? TestIds.BranchId,
            OpenedByStaffUserId = ActorStaffUserId,
            ClosedByStaffUserId = state == ShiftStateNames.Closed ? ActorStaffUserId : null,
            State = state,
            CurrencyCode = "TJS",
            StartingCashMinorUnits = 50000,
            CountedCashMinorUnits = countedCash,
            ExpectedCashMinorUnits = 0,
            DifferenceMinorUnits = 0,
            OpeningNote = "front register",
            ClosingNote = state == ShiftStateNames.Closed ? "balanced" : string.Empty,
            OpenedAtUtc = openedAtUtc,
            ClosedAtUtc = state == ShiftStateNames.Closed ? openedAtUtc.AddHours(8) : null
        });
    }

    private static void SeedStaffUser(PlatformDbContext db, Guid staffUserId, string displayName)
    {
        db.StaffUsers.Add(new StaffUserEntity
        {
            StaffUserId = staffUserId,
            OrganizationId = TestIds.OrganizationId,
            UserName = displayName.ToLowerInvariant(),
            NormalizedUserName = displayName.ToUpperInvariant(),
            DisplayName = displayName,
            PasswordHash = "hash",
            IsActive = true,
            CreatedAtUtc = ReportDay
        });
    }

    private static void SeedCashMovement(
        PlatformDbContext db,
        Guid shiftId,
        string movementType,
        long amountMinorUnits,
        DateTimeOffset? createdAtUtc = null,
        Guid? createdByStaffUserId = null)
    {
        db.CashMovements.Add(new CashMovementEntity
        {
            CashMovementId = Guid.NewGuid(),
            OrganizationId = TestIds.OrganizationId,
            BranchId = TestIds.BranchId,
            ShiftId = shiftId,
            CreatedByStaffUserId = createdByStaffUserId ?? ActorStaffUserId,
            MovementType = movementType,
            CurrencyCode = "TJS",
            AmountMinorUnits = amountMinorUnits,
            Reason = "report seed",
            CreatedAtUtc = createdAtUtc ?? ReportDay.AddHours(10)
        });
    }

    private static void SeedSession(
        PlatformDbContext db,
        Guid sessionId,
        string playerKind,
        DateTimeOffset startedAtUtc,
        DateTimeOffset? endedAtUtc,
        DateTimeOffset? endsAtUtc = null,
        Guid? branchId = null)
    {
        db.Sessions.Add(new SessionEntity
        {
            SessionId = sessionId,
            OrganizationId = TestIds.OrganizationId,
            BranchId = branchId ?? TestIds.BranchId,
            SeatId = Guid.NewGuid(),
            DeviceId = Guid.NewGuid(),
            CreatedByStaffUserId = ActorStaffUserId,
            PlayerKind = playerKind,
            PlayerAccountId = playerKind == "registered" ? Guid.NewGuid() : null,
            TariffRuleVersionId = "tariff-v1",
            State = endedAtUtc is null ? "active" : "ended",
            RequestedAtUtc = startedAtUtc.AddMinutes(-1),
            StartedAtUtc = startedAtUtc,
            EndsAtUtc = endsAtUtc ?? endedAtUtc,
            EndedAtUtc = endedAtUtc,
            CurrentLeaseId = null,
            UpdatedAtUtc = endedAtUtc ?? startedAtUtc
        });
    }

    private static void SeedSale(
        PlatformDbContext db,
        Guid saleId,
        Guid shiftId,
        string state,
        long totalMinorUnits,
        DateTimeOffset createdAtUtc,
        Guid? branchId = null,
        DateTimeOffset? refundedAtUtc = null,
        string currencyCode = "TJS")
    {
        db.PosSales.Add(new PosSaleEntity
        {
            PosSaleId = saleId,
            OrganizationId = TestIds.OrganizationId,
            BranchId = branchId ?? TestIds.BranchId,
            ShiftId = shiftId,
            CreatedByStaffUserId = ActorStaffUserId,
            State = state,
            CurrencyCode = currencyCode,
            TotalMinorUnits = totalMinorUnits,
            RefundReason = state == PosSaleStateNames.Refunded ? "returned" : string.Empty,
            VoidReason = string.Empty,
            CreatedAtUtc = createdAtUtc,
            PaidAtUtc = state is PosSaleStateNames.Paid or PosSaleStateNames.Refunded ? createdAtUtc.AddMinutes(1) : null,
            RefundedAtUtc = refundedAtUtc,
            VoidedAtUtc = null
        });
    }

    private static void SeedSaleLine(
        PlatformDbContext db,
        Guid saleId,
        int quantity,
        long lineTotal,
        long unitCostMinorUnits,
        string currencyCode = "TJS")
    {
        db.PosSaleLines.Add(new PosSaleLineEntity
        {
            PosSaleLineId = Guid.NewGuid(),
            PosSaleId = saleId,
            ProductId = Guid.NewGuid(),
            ProductName = "Energy drink",
            Quantity = quantity,
            CurrencyCode = currencyCode,
            UnitPriceMinorUnits = lineTotal / quantity,
            UnitCostMinorUnits = unitCostMinorUnits,
            LineTotalMinorUnits = lineTotal,
            TracksStock = true,
            AllowNegativeStock = false
        });
    }

    private static void SeedPayment(
        PlatformDbContext db,
        Guid shiftId,
        Guid saleId,
        string paymentMethod,
        string paymentKind,
        long amountMinorUnits,
        DateTimeOffset? createdAtUtc = null,
        string currencyCode = "TJS")
    {
        db.Payments.Add(new PaymentEntity
        {
            PaymentId = Guid.NewGuid(),
            OrganizationId = TestIds.OrganizationId,
            BranchId = TestIds.BranchId,
            PosSaleId = saleId,
            ShiftId = shiftId,
            CreatedByStaffUserId = ActorStaffUserId,
            PaymentKind = paymentKind,
            Provider = "manual",
            PaymentMethod = paymentMethod,
            CurrencyCode = currencyCode,
            AmountMinorUnits = amountMinorUnits,
            Note = "report seed",
            CreatedAtUtc = createdAtUtc ?? ReportDay.AddHours(12)
        });
    }

    // Пополнение из прошлой смены, которое возвращают: без него возврат не считается наличными.
    private static Guid SeedRefundedTopUp(PlatformDbContext db)
    {
        var id = Guid.NewGuid();
        db.LedgerEntries.Add(new LedgerEntryEntity
        {
            LedgerEntryId = id, OrganizationId = TestIds.OrganizationId, BranchId = TestIds.BranchId,
            EntryType = LedgerEntryTypeNames.TopUp, AccountType = LedgerAccountTypeNames.Wallet, CurrencyCode = "TJS",
            AmountMinorUnits = 100_000, Description = "top_up", Reason = "report seed", CreatedByStaffUserId = ActorStaffUserId,
            CreatedAtUtc = ReportDay.AddDays(-2)
        });
        return id;
    }

    private static void SeedShiftLedgerEntry(
        PlatformDbContext db,
        Guid shiftId,
        string entryType,
        long amountMinorUnits,
        int quantitySeconds = 0,
        DateTimeOffset? createdAtUtc = null,
        Guid? reverses = null)
    {
        db.LedgerEntries.Add(new LedgerEntryEntity
        {
            LedgerEntryId = Guid.NewGuid(),
            OrganizationId = TestIds.OrganizationId,
            BranchId = TestIds.BranchId,
            ShiftId = shiftId,
            PlayerAccountId = Guid.NewGuid(),
            SessionId = null,
            PlayerPackageId = null,
            EntryType = entryType,
            AccountType = LedgerAccountTypeNames.Wallet,
            AmountMinorUnits = amountMinorUnits,
            QuantitySeconds = quantitySeconds,
            CurrencyCode = "TJS",
            Description = entryType,
            Reason = "report seed",
            ReversesLedgerEntryId = reverses ?? (entryType == LedgerEntryTypeNames.Refund ? SeedRefundedTopUp(db) : null),
            CreatedByStaffUserId = ActorStaffUserId,
            CreatedAtUtc = createdAtUtc ?? ReportDay.AddHours(11)
        });
    }

    private static void SeedSessionLedgerEntry(
        PlatformDbContext db,
        Guid sessionId,
        string entryType,
        long amountMinorUnits,
        int quantitySeconds = 0)
    {
        db.LedgerEntries.Add(new LedgerEntryEntity
        {
            LedgerEntryId = Guid.NewGuid(),
            OrganizationId = TestIds.OrganizationId,
            BranchId = TestIds.BranchId,
            ShiftId = Guid.NewGuid(),
            PlayerAccountId = Guid.NewGuid(),
            SessionId = sessionId,
            PlayerPackageId = null,
            EntryType = entryType,
            AccountType = LedgerAccountTypeNames.Wallet,
            AmountMinorUnits = amountMinorUnits,
            QuantitySeconds = quantitySeconds,
            CurrencyCode = "TJS",
            Description = entryType,
            Reason = "report seed",
            ReversesLedgerEntryId = null,
            CreatedByStaffUserId = ActorStaffUserId,
            CreatedAtUtc = ReportDay.AddHours(11)
        });
    }

    private static void SeedAuditRecord(
        PlatformDbContext db,
        Guid? actorStaffUserId,
        string action,
        string outcome,
        DateTimeOffset createdAtUtc,
        Guid? branchId = null,
        long? amountMinorUnits = null)
    {
        db.AuditRecords.Add(new AuditRecordEntity
        {
            AuditRecordId = Guid.NewGuid(),
            OrganizationId = TestIds.OrganizationId,
            BranchId = branchId ?? TestIds.BranchId,
            ActorStaffUserId = actorStaffUserId,
            Action = action,
            TargetType = "ReportSeed",
            TargetId = null,
            Outcome = outcome,
            SourceApp = "test",
            DetailsJson = "{}",
            AmountMinorUnits = amountMinorUnits,
            CreatedAtUtc = createdAtUtc
        });
    }
}
