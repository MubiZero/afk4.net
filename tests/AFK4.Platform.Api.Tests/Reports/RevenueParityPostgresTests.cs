using AFK4.Platform.Api.Billing;
using AFK4.Platform.Api.Dashboard;
using AFK4.Platform.Api.Inventory;
using AFK4.Platform.Api.Pos;
using AFK4.Platform.Api.Receipts;
using AFK4.Platform.Api.Data;
using AFK4.Platform.Api.Diagnostics;
using AFK4.Platform.Api.Identity;
using AFK4.Platform.Api.Notifications;
using AFK4.Platform.Api.Notifications.Telegram;
using AFK4.Platform.Api.Platform.Billing;
using AFK4.Platform.Api.Tests.Billing;
using AFK4.Shared.Contracts.Notifications;
using AFK4.Platform.Api.Platform.Analytics;
using AFK4.Platform.Api.Reports;
using AFK4.Platform.Api.Tests.Platform;
using AFK4.Shared.Contracts.Billing;
using AFK4.Shared.Contracts.Payments;
using AFK4.Shared.Contracts.Pos;
using AFK4.Shared.Contracts.Shifts;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Options;
using ReportSchema = AFK4.Platform.Api.Tests.Reports.OrganizationAdminReportPostgresTests.ReportSchema;

namespace AFK4.Platform.Api.Tests.Reports;

/// <summary>
/// Одно правило выручки (<see cref="BranchRevenue"/>) на настоящей базе: «Сводка» Панели, сводка
/// владельца, отчёт смены и суточный снимок платформы называют одну цифру. Раньше возвраты, пакеты и
/// неявки каждый считал по-своему: смена знала неявку, Сводка нет; пакет не видел никто; возврат чека
/// выпадал из смены продажи задним числом, а смена возврата его не видела.
///
/// Смена — одни местные сутки (Asia/Dushanbe), поэтому «день» и «смена» обязаны совпасть.
/// </summary>
public sealed class RevenueParityPostgresTests
{
    private static readonly Guid OrgId = Guid.Parse("e1e1e1e1-e1e1-4e1e-8e1e-e1e1e1e1e1e1");
    private static readonly Guid BranchId = Guid.Parse("e2e2e2e2-e2e2-4e2e-8e2e-e2e2e2e2e2e2");
    private static readonly Guid CashierId = Guid.Parse("e3e3e3e3-e3e3-4e3e-8e3e-e3e3e3e3e3e3");
    private static readonly Guid FirstShift = Guid.Parse("e4e4e4e4-e4e4-4e4e-8e4e-e4e4e4e4e4e4");
    private static readonly Guid SecondShift = Guid.Parse("e5e5e5e5-e5e5-4e5e-8e5e-e5e5e5e5e5e5");
    private static readonly Guid PlayerId = Guid.Parse("e6e6e6e6-e6e6-4e6e-8e6e-e6e6e6e6e6e6");
    private static readonly DateOnly FirstDay = new(2026, 7, 29);
    private static readonly DateOnly SecondDay = FirstDay.AddDays(1);

    // Местная полночь 29 июля в Душанбе — 19:00 UTC накануне.
    private static readonly DateTimeOffset FirstMidnight = DateTimeOffset.Parse("2026-07-28T19:00:00Z");
    private static readonly DateTimeOffset SecondMidnight = FirstMidnight.AddDays(1);

    [PlatformAdminPostgresFact]
    public async Task PackageSales_AreRevenueWhenSold_AndTheirRefundIsSubtracted()
    {
        await using var schema = await SeedAsync(db =>
        {
            Entry(db, FirstShift, LedgerEntryTypeNames.PackagePurchase, -10_000, FirstMidnight.AddHours(10));
            // Строка минут пакета денег не несёт, и списание минут во время игры — тоже.
            Entry(db, FirstShift, LedgerEntryTypeNames.PackagePurchase, 0, FirstMidnight.AddHours(10), account: LedgerAccountTypeNames.PackageTime);
            Entry(db, FirstShift, LedgerEntryTypeNames.PackageConsumption, 0, FirstMidnight.AddHours(11), account: LedgerAccountTypeNames.PackageTime);
            var returned = Entry(db, FirstShift, LedgerEntryTypeNames.PackagePurchase, -15_000, FirstMidnight.AddHours(12));
            Entry(db, FirstShift, LedgerEntryTypeNames.Refund, 15_000, FirstMidnight.AddHours(13), reverses: returned);
        });

        var figures = await FiguresAsync(schema, FirstDay, FirstShift);

        figures.AssertAgree(10_000);
        Assert.Equal(10_000, figures.ShiftTime);
        Assert.Equal(0, figures.ShiftNoShow);
    }

    [PlatformAdminPostgresFact]
    public async Task NoShowFees_EnterTheSummaryAsTheyEnterTheShift_AndAHoldReversalDoesNot()
    {
        await using var schema = await SeedAsync(db =>
        {
            var hold = Entry(db, FirstShift, LedgerEntryTypeNames.ReservationHold, -3_000, FirstMidnight.AddHours(9));
            Entry(db, FirstShift, LedgerEntryTypeNames.Reversal, 3_000, FirstMidnight.AddHours(14), reverses: hold);
            Entry(db, FirstShift, LedgerEntryTypeNames.ReservationNoShowFee, -3_000, FirstMidnight.AddHours(14));
            var refunded = Entry(db, FirstShift, LedgerEntryTypeNames.ReservationNoShowFee, -2_000, FirstMidnight.AddHours(15));
            Entry(db, FirstShift, LedgerEntryTypeNames.Refund, 2_000, FirstMidnight.AddHours(16), reverses: refunded);
        });

        var figures = await FiguresAsync(schema, FirstDay, FirstShift);

        figures.AssertAgree(3_000);
        Assert.Equal(3_000, figures.ShiftNoShow);
        Assert.Equal(0, figures.ShiftTime);
    }

    [PlatformAdminPostgresFact]
    public async Task GameRefunds_AreSubtracted_ButATopUpRefundIsNot()
    {
        await using var schema = await SeedAsync(db =>
        {
            var session = Guid.NewGuid();
            var charge = Entry(db, FirstShift, LedgerEntryTypeNames.GameplayCharge, -6_000, FirstMidnight.AddHours(15), session);
            Entry(db, FirstShift, LedgerEntryTypeNames.Refund, 5_900, FirstMidnight.AddHours(15).AddMinutes(1), session, reverses: charge);
            var topUp = Entry(db, FirstShift, LedgerEntryTypeNames.TopUp, 20_000, FirstMidnight.AddHours(16));
            Entry(db, FirstShift, LedgerEntryTypeNames.Refund, -20_000, FirstMidnight.AddHours(17), reverses: topUp);
        });

        var figures = await FiguresAsync(schema, FirstDay, FirstShift);

        figures.AssertAgree(100);
        Assert.Equal(100, figures.ShiftTime);
    }

    /// <summary>
    /// Чек продан в первую смену, возвращён во вторую, на следующий день. Первая смена и первый день
    /// сохраняют продажу (Z-отчёт закрытой смены не меняется задним числом), вторая смена и второй
    /// день несут возврат.
    /// </summary>
    [PlatformAdminPostgresFact]
    public async Task AGoodsRefundInALaterShift_LeavesTheSaleShiftAlone_AndLandsInTheRefundShift()
    {
        await using var schema = await SeedAsync(db =>
        {
            var saleId = Guid.NewGuid();
            var paidAt = FirstMidnight.AddHours(12);
            var refundedAt = SecondMidnight.AddHours(12);
            db.PosSales.Add(new PosSaleEntity
            {
                PosSaleId = saleId, OrganizationId = OrgId, BranchId = BranchId, ShiftId = FirstShift,
                CreatedByStaffUserId = CashierId, State = PosSaleStateNames.Refunded, CurrencyCode = "TJS",
                TotalMinorUnits = 3_000, CreatedAtUtc = paidAt, PaidAtUtc = paidAt, RefundedAtUtc = refundedAt
            });
            Payment(db, saleId, FirstShift, PaymentKindNames.Payment, 3_000, paidAt);
            Payment(db, saleId, SecondShift, PaymentKindNames.Refund, -3_000, refundedAt);
        });

        var first = await FiguresAsync(schema, FirstDay, FirstShift);
        var second = await FiguresAsync(schema, SecondDay, SecondShift);

        first.AssertAgree(3_000);
        second.AssertAgree(-3_000);
    }

    /// <summary>
    /// Взносы турнира — своя строка «Турниры» в смене и «Сводке»: взнос плюс, возврат при отмене и приз деньгами
    /// минус. Итог дня, смены, снимка и сводки владельца сходится, а строка в смене и в «Сводке» одна и та же.
    /// </summary>
    [PlatformAdminPostgresFact]
    public async Task Tournaments_AreTheirOwnLine_AndTheirRefundsAndPrizesAreSubtracted()
    {
        await using var schema = await SeedAsync(db =>
        {
            Entry(db, FirstShift, LedgerEntryTypeNames.GameplayCharge, -4_000, FirstMidnight.AddHours(10), Guid.NewGuid());
            Entry(db, FirstShift, LedgerEntryTypeNames.TournamentEntryFee, -5_000, FirstMidnight.AddHours(11));
            Entry(db, FirstShift, LedgerEntryTypeNames.TournamentEntryFee, -5_000, FirstMidnight.AddHours(11));
            // Игрок снялся: возврат взноса своим типом, без ссылки на запись взноса.
            Entry(db, FirstShift, LedgerEntryTypeNames.TournamentEntryRefund, 5_000, FirstMidnight.AddHours(12));
            Entry(db, FirstShift, LedgerEntryTypeNames.TournamentPrize, 2_000, FirstMidnight.AddHours(20));
        });

        var figures = await FiguresAsync(schema, FirstDay, FirstShift);

        figures.AssertAgree(7_000);
        Assert.Equal(4_000, figures.ShiftTime);
        Assert.Equal(3_000, figures.ShiftTournaments);
        Assert.Equal(3_000, figures.OwnerTournaments);
        Assert.Equal(3_000, figures.DashboardTournaments);
    }

    /// <summary>
    /// Заказ из магазина игрока оплачен с кошелька в первую смену и возвращён на следующий день, когда открыта
    /// вторая смена. Возврат считается днём возврата и лежит в смене, открытой сейчас: «Сводка» и смена
    /// согласны в оба дня, смена продажи не меняется задним числом.
    /// </summary>
    [PlatformAdminPostgresFact]
    public async Task AShopRefundOnAnotherDay_LandsInTheOpenShift_AndTheSummaryAgrees()
    {
        await using var schema = await SeedAsync(
            db =>
            {
                var paidAt = FirstMidnight.AddHours(12);
                db.PosSales.Add(new PosSaleEntity
                {
                    PosSaleId = ShopSaleId, OrganizationId = OrgId, BranchId = BranchId, ShiftId = FirstShift,
                    CreatedByStaffUserId = CashierId, PlayerAccountId = PlayerId, State = PosSaleStateNames.Paid,
                    CurrencyCode = "TJS", TotalMinorUnits = 3_000, CreatedAtUtc = paidAt, PaidAtUtc = paidAt
                });
                db.PosSaleLines.Add(new PosSaleLineEntity
                {
                    PosSaleLineId = Guid.NewGuid(), PosSaleId = ShopSaleId, ProductId = Guid.NewGuid(), ProductName = "Cola",
                    Quantity = 1, CurrencyCode = "TJS", UnitPriceMinorUnits = 3_000, LineTotalMinorUnits = 3_000
                });
                var debit = Entry(db, FirstShift, LedgerEntryTypeNames.WalletPayment, -3_000, paidAt);
                ShopDebitId = debit;
                db.Payments.Add(new PaymentEntity
                {
                    PaymentId = Guid.NewGuid(), OrganizationId = OrgId, BranchId = BranchId, PosSaleId = ShopSaleId,
                    ShiftId = FirstShift, CreatedByStaffUserId = CashierId, PaymentKind = PaymentKindNames.Payment,
                    Provider = "wallet", PaymentMethod = PaymentMethodNames.Wallet, LedgerEntryId = debit,
                    CurrencyCode = "TJS", AmountMinorUnits = 3_000, CreatedAtUtc = paidAt
                });
            },
            async db =>
            {
                var result = await new EfShopPosSettlementService(
                        db, new EfWalletSettlementService(db), new EfInventoryCostService(db), new ReceiptNumberGenerator(db))
                    .RefundPaidWalletSaleAsync(
                        new ShopPosRefundRequest(ShopSaleId, Guid.NewGuid(), ShopDebitId, CashierId, "changed mind", SecondMidnight.AddHours(12)),
                        CancellationToken.None);
                Assert.True(result.Succeeded, result.ErrorCode);
            });

        var first = await FiguresAsync(schema, FirstDay, FirstShift);
        var second = await FiguresAsync(schema, SecondDay, SecondShift);

        first.AssertAgree(3_000);
        second.AssertAgree(-3_000);
    }

    /// <summary>
    /// Сообщения «за вчера» — письмо владельцу и Telegram — называют ту же цифру, что «Сводка» за этот день.
    /// Письмо раньше складывало только чеки бара: игра, пакет и неявка в нём не появлялись.
    /// </summary>
    [PlatformAdminPostgresFact]
    public async Task YesterdayMessages_NameTheSameRevenueAsTheSummary()
    {
        await using var schema = await SeedAsync(db =>
        {
            Entry(db, FirstShift, LedgerEntryTypeNames.GameplayCharge, -6_000, FirstMidnight.AddHours(15), Guid.NewGuid());
            Entry(db, FirstShift, LedgerEntryTypeNames.PackagePurchase, -10_000, FirstMidnight.AddHours(11));
            Entry(db, FirstShift, LedgerEntryTypeNames.ReservationNoShowFee, -1_000, FirstMidnight.AddHours(14));
            db.PosSales.Add(new PosSaleEntity
            {
                PosSaleId = Guid.NewGuid(), OrganizationId = OrgId, BranchId = BranchId, ShiftId = FirstShift,
                CreatedByStaffUserId = CashierId, State = PosSaleStateNames.Paid, CurrencyCode = "TJS",
                TotalMinorUnits = 2_000, CreatedAtUtc = FirstMidnight.AddHours(12), PaidAtUtc = FirstMidnight.AddHours(12)
            });
        });

        await using var db = schema.CreateDbContext();
        var ownerId = Guid.NewGuid();
        db.StaffUsers.Add(new StaffUserEntity
        {
            StaffUserId = ownerId, OrganizationId = OrgId, UserName = "owner", NormalizedUserName = "OWNER",
            DisplayName = "Owner", Email = "owner@parity.example", PasswordHash = "x", IsActive = true,
            TelegramChatId = 777, CreatedAtUtc = FirstMidnight.AddDays(-3)
        });
        db.StaffRoleAssignments.Add(new StaffRoleAssignmentEntity
        {
            StaffRoleAssignmentId = Guid.NewGuid(), StaffUserId = ownerId, OrganizationId = OrgId,
            BranchId = BranchId, RoleName = OrganizationRoleNames.OrganizationOwner
        });
        await db.SaveChangesAsync();

        var reports = new EfReportService(db);
        var summaries = new OrganizationAdminReportService(db, reports);
        var summary = (await summaries.GetSummaryAsync(OrgId, BranchId, FirstDay, FirstDay, CancellationToken.None)).Figures.NetRevenue;
        Assert.Equal(19_000, summary.MinorUnits);

        // Утро после FirstDay по часам Душанбе: «вчера» для обоих сообщений — FirstDay.
        var now = SecondMidnight.AddHours(10);
        var recorder = new RecordingNotificationService();
        await new EfDailySummaryRunner(db, new EfOrganizationOwnerResolver(db), recorder, summaries)
            .RunAsync(now, CancellationToken.None);
        await new TelegramReports(db, recorder, reports, summaries).DailyDigestAsync(now, CancellationToken.None);

        var email = Assert.Single(recorder.Requests, request => request.TemplateKey == NotificationTemplateKeys.OwnerDailySummary);
        var telegram = Assert.Single(recorder.Requests, request => request.TemplateKey == NotificationTemplateKeys.BranchDailySummary);
        var locale = (await db.Branches.SingleAsync(row => row.BranchId == BranchId)).PreferredLocale;
        Assert.Equal(ReportMoney.Format(summary.MinorUnits, summary.CurrencyCode, "ru"), email.Tokens["revenue"]);
        Assert.Equal(ReportMoney.Format(summary.MinorUnits, summary.CurrencyCode, locale), telegram.Tokens["revenue"]);
    }

    private sealed record Figures(long Dashboard, long Owner, long Shift, long Snapshot, long ShiftTime, long ShiftNoShow,
        long ShiftTournaments, long OwnerTournaments, long DashboardTournaments)
    {
        public void AssertAgree(long expected) => Assert.Equal(
            (expected, expected, expected, expected),
            (Dashboard, Owner, Shift, Snapshot));
    }

    private static async Task<Figures> FiguresAsync(ReportSchema schema, DateOnly day, Guid shiftId)
    {
        await using var db = schema.CreateDbContext();
        var from = day == FirstDay ? FirstMidnight : SecondMidnight;
        var dashboard = await new EfOperatorDashboardService(db, TimeProvider.System, Options.Create(new BranchDiagnosticsOptions()))
            .GetSummaryAsync(OrgId, BranchId, new DashboardSummaryQuery(from, from.AddDays(1).AddTicks(-10), null), CancellationToken.None);
        var reports = new EfReportService(db);
        var owner = await new OrganizationAdminReportService(db, reports)
            .GetSummaryAsync(OrgId, BranchId, day, day, CancellationToken.None);
        var shift = await reports.GetShiftRevenueAsync(OrgId, BranchId, shiftId, CancellationToken.None);
        var snapshot = await db.BranchDailySnapshots.SingleAsync(row => row.BranchId == BranchId && row.SnapshotDate == day);
        return new Figures(
            dashboard.Revenue.TotalRevenue.MinorUnits,
            owner.Figures.NetRevenue.MinorUnits,
            shift!.Earned.Total.MinorUnits,
            snapshot.RevenueMinorUnits,
            shift.Earned.Time.MinorUnits,
            shift.Earned.NoShow.MinorUnits,
            shift.Earned.Tournaments.MinorUnits,
            owner.Figures.TournamentRevenue.MinorUnits,
            dashboard.Revenue.TournamentRevenue.MinorUnits);
    }

    private static readonly Guid ShopSaleId = Guid.Parse("e7e7e7e7-e7e7-4e7e-8e7e-e7e7e7e7e7e7");
    private static Guid ShopDebitId;

    private static async Task<ReportSchema> SeedAsync(Action<PlatformDbContext> money, Func<PlatformDbContext, Task>? afterSave = null)
    {
        var schema = await ReportSchema.CreateAsync();
        await using (var db = schema.CreateDbContext())
        {
            db.Organizations.Add(new OrganizationEntity
            {
                OrganizationId = OrgId, Slug = "parity-club", Name = "Parity Club", Status = "active",
                PlanCode = "starter", SubscriptionStatus = "active", LimitsJson = "{}",
                CreatedAtUtc = FirstMidnight.AddDays(-3), UpdatedAtUtc = FirstMidnight.AddDays(-3)
            });
            db.Branches.Add(new BranchEntity
            {
                BranchId = BranchId, OrganizationId = OrgId, Slug = "central", Name = "Central",
                PreferredTimeZone = "Asia/Dushanbe", CreatedAtUtc = FirstMidnight.AddDays(-3)
            });
            db.StaffUsers.Add(new StaffUserEntity
            {
                StaffUserId = CashierId, OrganizationId = OrgId, UserName = "nigora", NormalizedUserName = "NIGORA",
                DisplayName = "Cashier Nigora", PasswordHash = "x", IsActive = true, CreatedAtUtc = FirstMidnight.AddDays(-3)
            });
            db.Shifts.Add(new ShiftEntity
            {
                ShiftId = FirstShift, OrganizationId = OrgId, BranchId = BranchId, OpenedByStaffUserId = CashierId,
                ClosedByStaffUserId = CashierId, State = ShiftStateNames.Closed, CurrencyCode = "TJS",
                OpenedAtUtc = FirstMidnight, ClosedAtUtc = SecondMidnight.AddSeconds(-1)
            });
            db.Shifts.Add(new ShiftEntity
            {
                ShiftId = SecondShift, OrganizationId = OrgId, BranchId = BranchId, OpenedByStaffUserId = CashierId,
                State = ShiftStateNames.Open, CurrencyCode = "TJS", OpenedAtUtc = SecondMidnight
            });
            money(db);
            await db.SaveChangesAsync();
            if (afterSave is not null)
            {
                await afterSave(db);
                await db.SaveChangesAsync();
            }

            // Снимки за оба дня, как их снимает ночной раннер: каждую ночь за прошедшие сутки.
            var runner = new EfBranchSnapshotRunner(db, TimeProvider.System);
            await runner.RunAsync(SecondMidnight.AddHours(3), CancellationToken.None);
            await runner.RunAsync(SecondMidnight.AddDays(1).AddHours(3), CancellationToken.None);
        }

        return schema;
    }

    private static Guid Entry(
        PlatformDbContext db,
        Guid shiftId,
        string entryType,
        long amountMinorUnits,
        DateTimeOffset at,
        Guid? sessionId = null,
        Guid? reverses = null,
        string account = LedgerAccountTypeNames.Wallet)
    {
        var id = Guid.NewGuid();
        db.LedgerEntries.Add(new LedgerEntryEntity
        {
            LedgerEntryId = id, OrganizationId = OrgId, BranchId = BranchId, ShiftId = shiftId,
            PlayerAccountId = PlayerId, SessionId = sessionId, EntryType = entryType, AccountType = account,
            AmountMinorUnits = amountMinorUnits, CurrencyCode = "TJS", Description = entryType, Reason = entryType,
            ReversesLedgerEntryId = reverses, CreatedByStaffUserId = CashierId, CreatedAtUtc = at
        });
        return id;
    }

    private static void Payment(PlatformDbContext db, Guid saleId, Guid shiftId, string kind, long amountMinorUnits, DateTimeOffset at) =>
        db.Payments.Add(new PaymentEntity
        {
            PaymentId = Guid.NewGuid(), OrganizationId = OrgId, BranchId = BranchId, PosSaleId = saleId,
            ShiftId = shiftId, CreatedByStaffUserId = CashierId, PaymentKind = kind, Provider = "manual",
            PaymentMethod = PaymentMethodNames.Cash, CurrencyCode = "TJS", AmountMinorUnits = amountMinorUnits, CreatedAtUtc = at
        });
}
