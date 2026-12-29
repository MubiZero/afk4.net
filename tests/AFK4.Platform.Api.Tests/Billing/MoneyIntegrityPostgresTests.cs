using AFK4.Platform.Api.AntiFraud;
using AFK4.Platform.Api.Audit;
using AFK4.Platform.Api.Billing;
using AFK4.Platform.Api.Data;
using AFK4.Platform.Api.Identity;
using AFK4.Platform.Api.Loyalty;
using AFK4.Platform.Api.Shifts;
using AFK4.Platform.Api.Tests.Identity;
using AFK4.Platform.Api.Tests.Sessions;
using AFK4.Shared.Contracts.Billing;
using AFK4.Shared.Contracts.Packages;
using AFK4.Shared.Contracts.Shifts;
using Microsoft.EntityFrameworkCore;

namespace AFK4.Platform.Api.Tests.Billing;

/// <summary>Деньги и касса на настоящем Postgres: возврат пакета, что считается наличными, изъятие.</summary>
public sealed class MoneyIntegrityPostgresTests
{
    private static string Connection => Environment.GetEnvironmentVariable(PostgresSessionFactAttribute.EnvironmentVariable)!;

    [PostgresSessionFact]
    public async Task PackageRefund_Untouched_ReturnsMoneyAndRemovesTheHours_AndTheDrawerDoesNotMove()
    {
        await using var database = await SessionStartPostgresFixture.CreateAsync(Connection);
        await database.SeedAsync();
        var shiftId = await OpenShiftAsync(database);
        await TopUpAsync(database, 50_000);
        var (package, purchase) = await BuyPackageAsync(database);
        var drawerBefore = await ExpectedCashAsync(database, shiftId);

        await using var db = database.CreateDbContext();
        var partial = await Billing(database, db).RefundLedgerEntryAsync(
            database.BranchId, database.StaffUserId, Refund(database, purchase, 5_000, "partial"), CancellationToken.None);
        Assert.Equal(BillingErrorCodeNames.PackageRefundWholeOnly, partial.Code);

        var full = await Billing(database, db).RefundLedgerEntryAsync(
            database.BranchId, database.StaffUserId, Refund(database, purchase, 20_000, "full"), CancellationToken.None);
        Assert.True(full.Succeeded, full.Error);
        // Повторный возврат того же пакета отвечает «уже возвращено», а не «им пользовались».
        var again = await Billing(database, db).RefundLedgerEntryAsync(
            database.BranchId, database.StaffUserId, Refund(database, purchase, 20_000, "again"), CancellationToken.None);
        Assert.Equal(BillingErrorCodeNames.RefundExceedsRemaining, again.Code);

        await using var verify = database.CreateDbContext();
        // В карточке клиента такой пакет «возвращён», а не «истёк».
        Assert.Contains(package, await LedgerBalanceProjector.GetRefundedPackageIdsAsync(verify, [package], CancellationToken.None));
        var remaining = await LedgerBalanceProjector.GetPackageRemainingSecondsAsync(verify, package, CancellationToken.None);
        Assert.Equal(new PackageRemainingSeconds(0, 0), remaining);
        Assert.True((await verify.PlayerPackages.SingleAsync()).ExpiresAtUtc <= database.Now);
        var wallet = await LedgerBalanceProjector.GetWalletSummaryAsync(verify, database.PlayerAccountId, CancellationToken.None);
        Assert.Equal(50_000, wallet!.WalletBalance.MinorUnits);
        Assert.Equal(drawerBefore, await ExpectedCashAsync(database, shiftId));
    }

    [PostgresSessionFact]
    public async Task PackageRefund_AfterTheHoursWereUsed_IsRefused()
    {
        await using var database = await SessionStartPostgresFixture.CreateAsync(Connection);
        await database.SeedAsync();
        await OpenShiftAsync(database);
        await TopUpAsync(database, 50_000);
        var (package, purchase) = await BuyPackageAsync(database);
        await using (var use = database.CreateDbContext())
        {
            use.LedgerEntries.Add(BillingEntryFactory.Create(
                database.OrganizationId, database.BranchId, database.PlayerAccountId, null, package,
                LedgerEntryTypeNames.PackageConsumption, LedgerAccountTypeNames.PackageTime, 0, -60, "TJS",
                LedgerEntryTypeNames.PackageConsumption, "used", null, database.StaffUserId, database.Now));
            await use.SaveChangesAsync();
        }

        await using var db = database.CreateDbContext();
        var refused = await Billing(database, db).RefundLedgerEntryAsync(
            database.BranchId, database.StaffUserId, Refund(database, purchase, 20_000, "used"), CancellationToken.None);

        Assert.Equal(BillingErrorCodeNames.PackageAlreadyUsed, refused.Code);
    }

    [PostgresSessionFact]
    public async Task RefundOfCash_LeavesTheDrawer_RefundOfAWalletChargeDoesNot()
    {
        await using var database = await SessionStartPostgresFixture.CreateAsync(Connection);
        await database.SeedAsync();
        var shiftId = await OpenShiftAsync(database);
        var topUp = await TopUpAsync(database, 50_000);
        await using var db = database.CreateDbContext();
        db.LedgerEntries.Add(BillingEntryFactory.Create(
            database.OrganizationId, database.BranchId, database.PlayerAccountId, null, null,
            LedgerEntryTypeNames.PostpaidDebt, LedgerAccountTypeNames.Debt, 3_000, 0, "TJS",
            "debt", "seed", null, database.StaffUserId, database.Now));
        await db.SaveChangesAsync();
        var paid = await Billing(database, db).PayDebtAsync(
            database.PlayerAccountId, database.BranchId, database.StaffUserId,
            new PayDebtRequest(database.OrganizationId, new MoneyDto("TJS", 3_000), "cash", "pay"), CancellationToken.None);
        var debtPayment = paid.Response!.RecentEntries.First(entry => entry.EntryType == LedgerEntryTypeNames.DebtPayment);
        Assert.Equal(53_000, await ExpectedCashAsync(database, shiftId));

        foreach (var (entry, key) in new[] { (topUp, "r-topup"), (debtPayment.LedgerEntryId, "r-debt") })
        {
            var refunded = await Billing(database, db).RefundLedgerEntryAsync(
                database.BranchId, database.StaffUserId, Refund(database, entry, key == "r-topup" ? 10_000 : 3_000, key),
                CancellationToken.None);
            Assert.True(refunded.Succeeded, refunded.Error);
        }

        Assert.Equal(53_000 - 10_000 - 3_000, await ExpectedCashAsync(database, shiftId));
        await using var verify = database.CreateDbContext();
        var operations = await new AFK4.Platform.Api.Reports.EfReportService(verify)
            .GetCashOperationReportAsync(database.OrganizationId, database.BranchId, new(null, null, null), CancellationToken.None);
        Assert.Equal(40_000, operations.NetCashTotal.MinorUnits);
    }

    [PostgresSessionFact]
    public async Task CashOut_CannotTakeMoreThanTheDrawerHolds_EvenInParallel()
    {
        await using var database = await SessionStartPostgresFixture.CreateAsync(Connection);
        await database.SeedAsync();
        var shiftId = await OpenShiftAsync(database);
        await TopUpAsync(database, 10_000);

        var results = await Task.WhenAll(Enumerable.Range(0, 4).Select(async index =>
        {
            await using var db = database.CreateDbContext();
            return await new EfShiftService(db, new MovableTimeProvider(database.Now)).RecordCashMovementAsync(
                shiftId, database.StaffUserId,
                new RecordCashMovementRequest(database.OrganizationId, CashMovementTypeNames.CashOut,
                    new MoneyDto("TJS", 8_000), "out", $"out-{index}"),
                CancellationToken.None);
        }));

        Assert.Single(results, result => result.Succeeded);
        Assert.All(results.Where(result => !result.Succeeded),
            result => Assert.Equal(ShiftErrorCodeNames.CashOutExceedsDrawer, result.Code));
        Assert.Equal(2_000, await ExpectedCashAsync(database, shiftId));
    }

    private static RefundLedgerEntryRequest Refund(SessionStartPostgresFixture database, Guid entry, long amount, string key) =>
        new(database.OrganizationId, entry, new MoneyDto("TJS", amount), "client asked", key);

    private static async Task<long> ExpectedCashAsync(SessionStartPostgresFixture database, Guid shiftId)
    {
        await using var db = database.CreateDbContext();
        return ShiftExpectedCash.Compute(
            await db.Shifts.SingleAsync(shift => shift.ShiftId == shiftId),
            await db.CashMovements.ToListAsync(),
            await db.Payments.ToListAsync(),
            await db.LedgerEntries.CashEntries(db.LedgerEntries).ToListAsync()).Expected;
    }

    private static async Task<Guid> OpenShiftAsync(SessionStartPostgresFixture database)
    {
        await using var db = database.CreateDbContext();
        var opened = await new EfShiftService(db, new MovableTimeProvider(database.Now)).OpenShiftAsync(
            database.BranchId, database.StaffUserId,
            new OpenShiftRequest(database.OrganizationId, new MoneyDto("TJS", 0), "test", "open-shift"),
            CancellationToken.None);
        Assert.True(opened.Succeeded, opened.Error);
        return opened.Response!.ShiftId;
    }

    private static async Task<Guid> TopUpAsync(SessionStartPostgresFixture database, long amount)
    {
        await using var db = database.CreateDbContext();
        var result = await Billing(database, db).TopUpWalletAsync(
            database.PlayerAccountId, database.BranchId, database.StaffUserId,
            new TopUpWalletRequest(database.OrganizationId, new MoneyDto("TJS", amount), "cash", "top-up"),
            CancellationToken.None);
        Assert.True(result.Succeeded, result.Error);
        return result.Response!.RecentEntries.Single(entry => entry.EntryType == LedgerEntryTypeNames.TopUp).LedgerEntryId;
    }

    private static async Task<(Guid Package, Guid Purchase)> BuyPackageAsync(SessionStartPostgresFixture database)
    {
        await using var db = database.CreateDbContext();
        var time = new MovableTimeProvider(database.Now);
        var packages = new EfPackageService(db, new EfShiftService(db, time), time, new AuditRecordStager(db, time, new StaffContextAccessor()));
        var definition = await packages.CreatePackageDefinitionAsync(
            database.BranchId, database.StaffUserId,
            new CreatePackageDefinitionRequest(database.OrganizationId, "Ночь 22-08", new MoneyDto("TJS", 20_000), 28_800, 3_600, 30, "create"),
            CancellationToken.None);
        Assert.Equal("Ночь 22-08", definition.Response!.Name);
        var bought = await packages.PurchasePackageAsync(
            database.PlayerAccountId, database.BranchId, database.StaffUserId,
            new PurchasePackageRequest(database.OrganizationId, definition.Response.PackageDefinitionId, "buy"),
            CancellationToken.None);
        Assert.True(bought.Succeeded, bought.Error);
        var purchase = await db.LedgerEntries.AsNoTracking().SingleAsync(entry =>
            entry.EntryType == LedgerEntryTypeNames.PackagePurchase && entry.AccountType == LedgerAccountTypeNames.Wallet);
        return (bought.Response!.PlayerPackageId, purchase.LedgerEntryId);
    }

    private static EfBillingCommandService Billing(SessionStartPostgresFixture database, PlatformDbContext db)
    {
        var time = new MovableTimeProvider(database.Now);
        return new EfBillingCommandService(
            db,
            new EfShiftService(db, time),
            time,
            new LoyaltyAccrualService(db, AlwaysEnabledOrganizationEntitlements.Instance),
            new ReferralService(db, AlwaysEnabledOrganizationEntitlements.Instance, time),
            new AuditRecordStager(db, time, new StaffContextAccessor()));
    }
}
