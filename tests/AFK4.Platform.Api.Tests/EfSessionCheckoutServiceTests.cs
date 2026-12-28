using AFK4.Platform.Api.Billing;
using AFK4.Platform.Api.Data;
using AFK4.Platform.Api.Devices;
using AFK4.Platform.Api.Outbox;
using AFK4.Platform.Api.Inventory;
using AFK4.Platform.Api.Pos;
using AFK4.Platform.Api.Receipts;
using AFK4.Platform.Api.Sessions;
using AFK4.Platform.Api.Shifts;
using AFK4.Shared.Contracts.Billing;
using AFK4.Shared.Contracts.Devices;
using AFK4.Shared.Contracts.Inventory;
using AFK4.Shared.Contracts.Payments;
using AFK4.Shared.Contracts.Pos;
using AFK4.Shared.Contracts.Sessions;
using AFK4.Shared.Contracts.Shifts;
using Microsoft.EntityFrameworkCore;

using AFK4.Platform.Api.Loyalty;

namespace AFK4.Platform.Api.Tests;

public sealed class EfSessionCheckoutServiceTests
{
    private static readonly Guid SeatId = Guid.Parse("11111111-1111-4111-8111-111111111111");
    private static readonly Guid ZoneId = Guid.Parse("44444444-4444-4444-8444-444444444444");
    private static readonly Guid ActorStaffUserId = Guid.Parse("55555555-5555-4555-8555-555555555555");
    private static readonly Guid PlayerAccountId = Guid.Parse("bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb");
    private static readonly Guid TariffVersionId = Guid.Parse("cccccccc-cccc-4ccc-8ccc-cccccccccccc");
    private static readonly Guid SessionId = Guid.Parse("dddddddd-dddd-4ddd-8ddd-dddddddddddd");
    private static readonly Guid ProductId = Guid.Parse("eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee");
    private static readonly DateTimeOffset Now = DateTimeOffset.Parse("2026-05-13T10:00:00Z");

    // 40 min elapsed at 50/min, min 30, increment 15 -> billable 45 -> 2250.
    private const long ExpectedTimeCharge = 2250;

    [Fact]
    public async Task CheckoutAsync_OpenTabPostpaid_TimeOnly_NetsDebtAndLocks()
    {
        await using var db = CreateDbContext();
        await SeedCoreAsync(db);
        await SeedOpenPostpaidSessionAsync(db);
        var dispatcher = new RecordingDispatch();
        var service = CreateService(db, dispatcher);

        var result = await service.CheckoutAsync(
            SessionId,
            ActorStaffUserId,
            new SessionCheckoutRequest(
                TestIds.OrganizationId,
                [new PaymentPartDto(PaymentMethodNames.Cash, new MoneyDto("TJS", ExpectedTimeCharge))],
                "checkout-001"),
            CancellationToken.None);

        Assert.True(result.Succeeded);
        Assert.NotNull(result.Response);
        Assert.Equal(ExpectedTimeCharge, result.Response.TimeCharge.MinorUnits);
        Assert.Equal(0, result.Response.PosTotal.MinorUnits);
        Assert.Equal(ExpectedTimeCharge, result.Response.GrandTotal.MinorUnits);

        var session = await db.Sessions.SingleAsync();
        Assert.Equal(SessionStateNames.Ending, session.State);

        Assert.Equal(0, await DebtBalanceAsync(db)); // PostpaidDebt(+) then DebtPayment(-) net to zero.
        Assert.Single(db.LedgerEntries.Where(entry => entry.EntryType == LedgerEntryTypeNames.PostpaidDebt));
        Assert.Single(db.LedgerEntries.Where(entry => entry.EntryType == LedgerEntryTypeNames.DebtPayment));

        var payment = Assert.Single(db.Payments);
        Assert.Equal(SessionId, payment.SessionId);
        Assert.Null(payment.PosSaleId);
        Assert.Equal(PaymentMethodNames.Cash, payment.PaymentMethod);
        Assert.Equal(ExpectedTimeCharge, payment.AmountMinorUnits);

        var receipt = Assert.Single(db.Receipts);
        Assert.Equal(SessionId, receipt.SessionId);
        Assert.Null(receipt.PosSaleId);
        Assert.Equal(ExpectedTimeCharge, receipt.TotalMinorUnits);

        var lockCommand = Assert.Single(dispatcher.Enqueued);
        Assert.Equal(DeviceCommandTypeNames.Lock, lockCommand.Type);

        // The realtime wake-up now rides the billing outbox (committed in the same TX as the charge),
        // not a post-commit fire-and-forget call.
        Assert.Empty(dispatcher.Notified);
        var outboxRow = Assert.Single(db.OutboxMessages);
        Assert.Equal(OutboxMessageTypes.SessionCheckout, outboxRow.Type);
        Assert.Equal(OutboxMessageStatus.Pending, outboxRow.Status);
    }

    // Ради этого пауза и делается: за время, что человек не играл, он не платит. Без вычитания
    // паузы «пауза» была бы просто запертым ПК с работающим счётчиком.
    [Fact]
    public async Task CheckoutAsync_OpenTabPostpaid_DoesNotChargeThePausedMinutes()
    {
        await using var db = CreateDbContext();
        await SeedCoreAsync(db);
        await SeedOpenPostpaidSessionAsync(db);
        var session = await db.Sessions.SingleAsync();
        // Сорок минут за ПК, из них пятнадцать — на паузе.
        session.TotalPausedSeconds = 900;
        await db.SaveChangesAsync();
        var service = CreateService(db, new RecordingDispatch());

        var result = await service.QuoteAsync(SessionId, TestIds.OrganizationId, CancellationToken.None);

        Assert.True(result.Succeeded);
        // Двадцать пять минут вместо сорока: округление вверх до 30 (шаг 15, минимум 30) по 50 —
        // 1500 вместо 2250, которые насчитались бы за все сорок.
        Assert.Equal(1500, result.Response!.TimeCharge.MinorUnits);
    }

    [Fact]
    public async Task CheckoutAsync_FixedDurationPostpaid_DoesNotChargeThePaidTimeTwice()
    {
        await using var db = CreateDbContext();
        await SeedCoreAsync(db);
        await SeedFixedPostpaidSessionAsync(db);
        var service = CreateService(db, new RecordingDispatch());

        var result = await service.CheckoutAsync(
            SessionId,
            ActorStaffUserId,
            new SessionCheckoutRequest(
                TestIds.OrganizationId,
                [new PaymentPartDto(PaymentMethodNames.Cash, new MoneyDto("TJS", ExpectedTimeCharge))],
                "checkout-fixed-postpaid"),
            CancellationToken.None);

        Assert.True(result.Succeeded);
        Assert.NotNull(result.Response);

        // Гость отыграл ровно оплаченные 40 минут; долг за них записан стартом сессии. На кассе он
        // платит эти 2250 один раз, и они гасят записанный долг. Пока закрытие писало долг заново,
        // гость расплачивался и уходил должником ровно на уплаченную сумму.
        Assert.Equal(ExpectedTimeCharge, result.Response.TimeCharge.MinorUnits);
        Assert.Equal(0, await DebtBalanceAsync(db));
        Assert.Single(db.LedgerEntries.Where(entry => entry.EntryType == LedgerEntryTypeNames.PostpaidDebt));
    }

    [Fact]
    public async Task CheckoutAsync_FixedDurationPostpaid_PricesOnlyTheOverstayAtTheCurrentTariff()
    {
        await using var db = CreateDbContext();
        await SeedCoreAsync(db);
        // Сессия начата на 40 минут по дешёвому утреннему тарифу (800 вместо 2250), а к закрытию
        // висит на вечернем — так выглядит продление, переключившее сессию на другой тариф.
        // Утренние минуты уже начислены и переоценке не подлежат; вечерним тарифом считается
        // только пересиженное время.
        await SeedFixedPostpaidSessionAsync(db, billedAmountMinorUnits: 800, startedMinutesAgo: 70);
        var service = CreateService(db, new RecordingDispatch());

        // 70 минут прошло, 40 начислено -> 30 минут сверх, по 50/мин с минимумом 30 -> 1500.
        // Без разделения касса взяла бы 70 минут по вечернему тарифу: 75 * 50 = 3750.
        const long expectedTotal = 800 + 1500;
        var result = await service.CheckoutAsync(
            SessionId,
            ActorStaffUserId,
            new SessionCheckoutRequest(
                TestIds.OrganizationId,
                [new PaymentPartDto(PaymentMethodNames.Cash, new MoneyDto("TJS", expectedTotal))],
                "checkout-fixed-postpaid-overstay"),
            CancellationToken.None);

        Assert.True(result.Succeeded);
        Assert.NotNull(result.Response);
        Assert.Equal(expectedTotal, result.Response.TimeCharge.MinorUnits);
        Assert.Equal(0, await DebtBalanceAsync(db));
    }

    [Fact]
    public async Task CheckoutAsync_AccruesSessionCashbackWhenEnabled()
    {
        await using var db = CreateDbContext();
        await SeedCoreAsync(db);
        await SeedOpenPostpaidSessionAsync(db);
        db.OrganizationLoyaltySettings.Add(new OrganizationLoyaltySettingsEntity
        {
            OrganizationId = TestIds.OrganizationId,
            SessionEnabled = true,
            SessionPercentBasisPoints = 1000, // 10%
            UpdatedAtUtc = Now
        });
        await db.SaveChangesAsync();
        var service = CreateService(db, new RecordingDispatch());

        var result = await service.CheckoutAsync(
            SessionId,
            ActorStaffUserId,
            new SessionCheckoutRequest(
                TestIds.OrganizationId,
                [new PaymentPartDto(PaymentMethodNames.Cash, new MoneyDto("TJS", ExpectedTimeCharge))],
                "checkout-cashback"),
            CancellationToken.None);

        Assert.True(result.Succeeded);
        var cashback = Assert.Single(db.LedgerEntries.Where(entry => entry.EntryType == LedgerEntryTypeNames.Cashback));
        Assert.Equal(ExpectedTimeCharge * 1000 / 10000, cashback.AmountMinorUnits); // floor(2250 * 10%) = 225
        Assert.Equal(LedgerAccountTypeNames.Wallet, cashback.AccountType);
    }

    [Fact]
    public async Task CheckoutAsync_AfterPosSaleReceipt_UsesNextSharedPosReceiptNumber()
    {
        await using var db = CreateDbContext();
        await SeedCoreAsync(db);
        await SeedOpenPostpaidSessionAsync(db);
        db.Receipts.Add(new ReceiptEntity
        {
            ReceiptId = Guid.NewGuid(),
            OrganizationId = TestIds.OrganizationId,
            BranchId = TestIds.BranchId,
            PosSaleId = Guid.NewGuid(),
            ReceiptNumber = "POS-20260513-0001",
            ReceiptType = "sale",
            CurrencyCode = "TJS",
            TotalMinorUnits = 1200,
            CreatedAtUtc = Now.AddMinutes(-1)
        });
        await db.SaveChangesAsync();
        var service = CreateService(db, new RecordingDispatch());

        var result = await service.CheckoutAsync(
            SessionId,
            ActorStaffUserId,
            new SessionCheckoutRequest(
                TestIds.OrganizationId,
                [new PaymentPartDto(PaymentMethodNames.Cash, new MoneyDto("TJS", ExpectedTimeCharge))],
                "checkout-after-pos-receipt"),
            CancellationToken.None);

        Assert.True(result.Succeeded);
        Assert.Equal(
            "POS-20260513-0002",
            Assert.Single(db.Receipts, receipt => receipt.SessionId == SessionId).ReceiptNumber);
    }

    [Fact]
    public async Task CheckoutAsync_PrepaidWalletSession_DoesNotChargePaidTimeAgain()
    {
        await using var db = CreateDbContext();
        await SeedCoreAsync(db);
        await SeedOpenPostpaidSessionAsync(db);
        var session = await db.Sessions.SingleAsync();
        session.BillingMode = BillingModeNames.PrepaidWallet;
        db.LedgerEntries.Add(BillingEntryFactory.Create(
            TestIds.OrganizationId,
            TestIds.BranchId,
            PlayerAccountId,
            SessionId,
            playerPackageId: null,
            LedgerEntryTypeNames.GameplayCharge,
            LedgerAccountTypeNames.Wallet,
            -ExpectedTimeCharge,
            quantitySeconds: 0,
            "TJS",
            LedgerEntryTypeNames.GameplayCharge,
            "prepaid wallet gameplay charge",
            reversesLedgerEntryId: null,
            ActorStaffUserId,
            Now.AddMinutes(-40)));
        await db.SaveChangesAsync();
        var service = CreateService(db, new RecordingDispatch());

        var result = await service.CheckoutAsync(
            SessionId,
            ActorStaffUserId,
            new SessionCheckoutRequest(TestIds.OrganizationId, [], "checkout-prepaid"),
            CancellationToken.None);

        Assert.True(result.Succeeded);
        Assert.Equal(0, result.Response!.TimeCharge.MinorUnits);
        Assert.Equal(0, result.Response.GrandTotal.MinorUnits);
        Assert.Single(db.LedgerEntries);
        Assert.DoesNotContain(db.LedgerEntries, entry => entry.EntryType == LedgerEntryTypeNames.PostpaidDebt);
        Assert.DoesNotContain(db.LedgerEntries, entry => entry.EntryType == LedgerEntryTypeNames.DebtPayment);
        Assert.DoesNotContain(db.LedgerEntries, entry => entry.EntryType == LedgerEntryTypeNames.WalletPayment);
    }

    // Окно расчёта обязано сказать правду про предоплаченную сессию (приёмка 30.09.2026: «Время · 0м,
    // 0 с.» у всех): сколько сыграно, сколько списано вперёд и что вернётся.
    [Fact]
    public async Task QuoteAsync_PrepaidWalletSession_SaysWhatWasPlayedPaidUpFrontAndWhatComesBack()
    {
        await using var db = CreateDbContext();
        await SeedCoreAsync(db);
        await SeedPrepaidWalletSessionAsync(db, chargedMinorUnits: 6_000);
        var service = CreateService(db, new RecordingDispatch());

        var result = await service.QuoteAsync(SessionId, TestIds.OrganizationId, CancellationToken.None);

        Assert.True(result.Succeeded);
        Assert.Equal(40 * 60, result.Response!.PlayedSeconds);
        Assert.Equal(6_000, result.Response.PrepaidCharged!.MinorUnits);
        // Сыграно 40 минут по тарифу (минимум 30, шаг 15 → 45 минут) = 2250; остальное вернётся.
        Assert.Equal(6_000 - ExpectedTimeCharge, result.Response.PrepaidRefund!.MinorUnits);
        Assert.Equal(0, result.Response.GrandTotal.MinorUnits);
    }

    [Fact]
    public async Task QuoteAsync_OpenTabPostpaid_ReportsPlayedTimeAndNothingPaidUpFront()
    {
        await using var db = CreateDbContext();
        await SeedCoreAsync(db);
        await SeedOpenPostpaidSessionAsync(db);
        var service = CreateService(db, new RecordingDispatch());

        var result = await service.QuoteAsync(SessionId, TestIds.OrganizationId, CancellationToken.None);

        Assert.True(result.Succeeded);
        Assert.Equal(40 * 60, result.Response!.PlayedSeconds);
        Assert.Null(result.Response.PrepaidCharged);
        Assert.Null(result.Response.PrepaidRefund);
    }

    // Расчёт — тоже конец сессии. Раньше игрок, у которого на чеке был стакан сока, терял деньги за
    // неотыгранные часы, а тот, у кого чек был пуст (и окно вызывало «Закончить»), получал их назад.
    [Fact]
    public async Task CheckoutAsync_PrepaidWalletSession_ReturnsTheUnplayedTimeLikeEndingItDoes()
    {
        await using var db = CreateDbContext();
        await SeedCoreAsync(db);
        await SeedPrepaidWalletSessionAsync(db, chargedMinorUnits: 6_000);
        await SeedAttachedPosSaleAsync(db, totalMinorUnits: 400, quantity: 1);
        var service = CreateService(db, new RecordingDispatch());

        var result = await service.CheckoutAsync(
            SessionId,
            ActorStaffUserId,
            new SessionCheckoutRequest(
                TestIds.OrganizationId,
                [new PaymentPartDto(PaymentMethodNames.Cash, new MoneyDto("TJS", 400))],
                "checkout-prepaid-refund"),
            CancellationToken.None);

        Assert.True(result.Succeeded);
        var refund = Assert.Single(db.LedgerEntries, entry => entry.EntryType == LedgerEntryTypeNames.Refund);
        Assert.Equal(6_000 - ExpectedTimeCharge, refund.AmountMinorUnits);
        Assert.Equal(LedgerAccountTypeNames.Wallet, refund.AccountType);
        Assert.Equal(PlayerAccountId, refund.PlayerAccountId);
        Assert.Equal(-6_000 + (6_000 - ExpectedTimeCharge), await WalletBalanceAsync(db));

        // Повтор расчёта с тем же ключом возврат второй раз не пишет.
        var replay = await service.CheckoutAsync(
            SessionId,
            ActorStaffUserId,
            new SessionCheckoutRequest(
                TestIds.OrganizationId,
                [new PaymentPartDto(PaymentMethodNames.Cash, new MoneyDto("TJS", 400))],
                "checkout-prepaid-refund"),
            CancellationToken.None);
        Assert.True(replay.Succeeded);
        Assert.Single(db.LedgerEntries, entry => entry.EntryType == LedgerEntryTypeNames.Refund);
    }

    [Fact]
    public async Task CheckoutAsync_WithStaleExpectedVersion_ReturnsStaleVersionConflictAndDoesNotSettle()
    {
        await using var db = CreateDbContext();
        await SeedCoreAsync(db);
        await SeedOpenPostpaidSessionAsync(db);
        var dispatcher = new RecordingDispatch();
        var service = CreateService(db, dispatcher);

        var result = await service.CheckoutAsync(
            SessionId,
            ActorStaffUserId,
            new SessionCheckoutRequest(
                TestIds.OrganizationId,
                [new PaymentPartDto(PaymentMethodNames.Cash, new MoneyDto("TJS", ExpectedTimeCharge))],
                "checkout-stale",
                ExpectedVersion: 99),
            CancellationToken.None);

        Assert.True(result.Conflict);
        Assert.Equal("stale_version", result.Code);
        Assert.Equal(0, result.CurrentVersion);
        Assert.Null(result.Response);
        var session = await db.Sessions.SingleAsync();
        Assert.Equal(SessionStateNames.Active, session.State);
        Assert.Empty(db.Payments);
        Assert.Empty(db.Receipts);
    }

    // Расчёт прошёл, ПК ещё не подтвердил блокировку: второй расчёт брал бы деньги второй раз.
    [Fact]
    public async Task CheckoutAsync_OfASessionThatIsAlreadyEnding_IsRefused()
    {
        await using var db = CreateDbContext();
        await SeedCoreAsync(db);
        await SeedOpenPostpaidSessionAsync(db);
        var service = CreateService(db, new RecordingDispatch());
        SessionCheckoutRequest Pay(string key) => new(
            TestIds.OrganizationId,
            [new PaymentPartDto(PaymentMethodNames.Cash, new MoneyDto("TJS", ExpectedTimeCharge))],
            key);

        Assert.True((await service.CheckoutAsync(SessionId, ActorStaffUserId, Pay("checkout-first"), CancellationToken.None)).Succeeded);
        var second = await service.CheckoutAsync(SessionId, ActorStaffUserId, Pay("checkout-second"), CancellationToken.None);

        Assert.False(second.Succeeded);
        Assert.Equal(SessionErrorCodeNames.NotCheckoutable, second.Code);
        Assert.Single(db.Payments);
    }

    [Fact]
    public async Task CheckoutAsync_WithCurrentExpectedVersion_SettlesAndBumpsVersion()
    {
        await using var db = CreateDbContext();
        await SeedCoreAsync(db);
        await SeedOpenPostpaidSessionAsync(db);
        var dispatcher = new RecordingDispatch();
        var service = CreateService(db, dispatcher);

        var result = await service.CheckoutAsync(
            SessionId,
            ActorStaffUserId,
            new SessionCheckoutRequest(
                TestIds.OrganizationId,
                [new PaymentPartDto(PaymentMethodNames.Cash, new MoneyDto("TJS", ExpectedTimeCharge))],
                "checkout-current",
                ExpectedVersion: 0),
            CancellationToken.None);

        Assert.True(result.Succeeded);
        var session = await db.Sessions.SingleAsync();
        Assert.Equal(SessionStateNames.Ending, session.State);
        Assert.Equal(1, session.Version);
    }

    [Fact]
    public async Task CheckoutAsync_BroadcastsCheckoutLifecycleEventWithGrandTotal()
    {
        await using var db = CreateDbContext();
        await SeedCoreAsync(db);
        await SeedOpenPostpaidSessionAsync(db);
        var notifier = new RecordingSessionLifecycleNotifier();
        var service = CreateService(db, new RecordingDispatch(), notifier);

        var result = await service.CheckoutAsync(
            SessionId,
            ActorStaffUserId,
            new SessionCheckoutRequest(
                TestIds.OrganizationId,
                [new PaymentPartDto(PaymentMethodNames.Cash, new MoneyDto("TJS", ExpectedTimeCharge))],
                "checkout-lifecycle"),
            CancellationToken.None);

        Assert.True(result.Succeeded);
        var lifecycle = Assert.Single(notifier.Events);
        Assert.Equal(SessionLifecycleKinds.Checkout, lifecycle.Kind);
        Assert.Equal(SessionId, lifecycle.SessionId);
        Assert.Equal(SeatId, lifecycle.SeatId);
        Assert.Equal(SessionStateNames.Ending, lifecycle.State);
        Assert.Equal(1, lifecycle.Version);
        Assert.Equal(ExpectedTimeCharge, lifecycle.AccruedCostMinorUnits);
        Assert.Equal("TJS", lifecycle.CurrencyCode);
    }

    [Fact]
    public async Task Checkout_OutboxRow_WhenDispatched_NotifiesDeviceAndMarksDispatched()
    {
        await using var db = CreateDbContext();
        await SeedCoreAsync(db);
        await SeedOpenPostpaidSessionAsync(db);
        var dispatcher = new RecordingDispatch();
        var service = CreateService(db, dispatcher);

        await service.CheckoutAsync(
            SessionId,
            ActorStaffUserId,
            new SessionCheckoutRequest(
                TestIds.OrganizationId,
                [new PaymentPartDto(PaymentMethodNames.Cash, new MoneyDto("TJS", ExpectedTimeCharge))],
                "checkout-e2e"),
            CancellationToken.None);

        var runner = new OutboxDispatchRunner(
            new EfBillingOutbox(db),
            [new SessionCheckoutOutboxHandler(dispatcher)],
            new FixedTimeProvider(Now),
            Microsoft.Extensions.Options.Options.Create(new OutboxOptions()));

        var processed = await runner.RunAsync(50, CancellationToken.None);

        Assert.Equal(1, processed);
        var notified = Assert.Single(dispatcher.Notified);
        Assert.Equal(DeviceCommandTypeNames.Lock, notified.Type);
        Assert.Equal(OutboxMessageStatus.Dispatched, (await db.OutboxMessages.SingleAsync()).Status);
    }

    [Fact]
    public async Task CheckoutAsync_WithAttachedPosSale_UnifiesBillAndDecrementsStock()
    {
        await using var db = CreateDbContext();
        await SeedCoreAsync(db);
        await SeedOpenPostpaidSessionAsync(db);
        await SeedAttachedPosSaleAsync(db, totalMinorUnits: 1000, quantity: 2, unitCostMinorUnits: 175);
        var dispatcher = new RecordingDispatch();
        var service = CreateService(db, dispatcher);

        var result = await service.CheckoutAsync(
            SessionId,
            ActorStaffUserId,
            new SessionCheckoutRequest(
                TestIds.OrganizationId,
                [new PaymentPartDto(PaymentMethodNames.Cash, new MoneyDto("TJS", ExpectedTimeCharge + 1000))],
                "checkout-pos-001"),
            CancellationToken.None);

        Assert.True(result.Succeeded);
        Assert.NotNull(result.Response);
        Assert.Equal(1000, result.Response.PosTotal.MinorUnits);
        Assert.Equal(ExpectedTimeCharge + 1000, result.Response.GrandTotal.MinorUnits);

        var sale = await db.PosSales.SingleAsync();
        Assert.Equal(PosSaleStateNames.Paid, sale.State);
        Assert.Equal(Now, sale.PaidAtUtc);

        var stockOnHand = db.StockMovements
            .Where(movement => movement.ProductId == ProductId)
            .Sum(movement => movement.QuantityDelta);
        Assert.Equal(8, stockOnHand); // seeded 10, sold 2.
        var saleMovement = await db.StockMovements.SingleAsync(movement =>
            movement.ProductId == ProductId && movement.MovementType == StockMovementTypeNames.Sale);
        Assert.Equal(175, saleMovement.UnitCostMinorUnits);

        var receipt = Assert.Single(db.Receipts);
        Assert.Equal(ExpectedTimeCharge + 1000, receipt.TotalMinorUnits);

        var refund = await new EfPosService(
                db,
                new EfPosSettlementService(
                    db,
                    new EfWalletSettlementService(db),
                    new EfInventoryCostService(db),
                    new ReceiptNumberGenerator(db),
                    new FixedTimeProvider(Now.AddMinutes(1))),
                new FixedTimeProvider(Now.AddMinutes(1)))
            .RefundSaleAsync(
                sale.PosSaleId,
                ActorStaffUserId,
                new RefundPosSaleRequest(TestIds.OrganizationId, "checkout return", "checkout-pos-refund-001"),
                CancellationToken.None);
        Assert.True(refund.Succeeded, refund.Error);
        var refundMovement = await db.StockMovements.SingleAsync(movement =>
            movement.ProductId == ProductId && movement.MovementType == StockMovementTypeNames.Refund);
        Assert.Equal(saleMovement.UnitCostMinorUnits, refundMovement.UnitCostMinorUnits);
    }

    // A bar order attached to a session settles at checkout, not at the register — the same
    // low-stock alert must fire here too (was previously wired only into EfPosSettlementService).
    [Fact]
    public async Task CheckoutAsync_WithAttachedPosSale_NotifiesLowStockAfterCommit()
    {
        await using var db = CreateDbContext();
        await SeedCoreAsync(db);
        await SeedOpenPostpaidSessionAsync(db);
        await SeedAttachedPosSaleAsync(db, totalMinorUnits: 1000, quantity: 2, unitCostMinorUnits: 175);
        var lowStockNotifier = new RecordingLowStockNotifier();
        var service = CreateService(db, new RecordingDispatch(), lowStockNotifier: lowStockNotifier);

        var result = await service.CheckoutAsync(
            SessionId,
            ActorStaffUserId,
            new SessionCheckoutRequest(
                TestIds.OrganizationId,
                [new PaymentPartDto(PaymentMethodNames.Cash, new MoneyDto("TJS", ExpectedTimeCharge + 1000))],
                "checkout-low-stock-001"),
            CancellationToken.None);

        Assert.True(result.Succeeded, result.Error);
        var call = Assert.Single(lowStockNotifier.Calls);
        Assert.Equal(TestIds.OrganizationId, call.OrganizationId);
        Assert.Equal(TestIds.BranchId, call.BranchId);
        Assert.Equal([ProductId], call.ProductIds);
    }

    [Fact]
    public async Task CheckoutAsync_SplitWalletAndCash_ConsumesWalletAndNetsDebt()
    {
        await using var db = CreateDbContext();
        await SeedCoreAsync(db);
        await SeedWalletTopUpAsync(db, 5000);
        await SeedOpenPostpaidSessionAsync(db);
        var dispatcher = new RecordingDispatch();
        var service = CreateService(db, dispatcher);

        var result = await service.CheckoutAsync(
            SessionId,
            ActorStaffUserId,
            new SessionCheckoutRequest(
                TestIds.OrganizationId,
                [
                    new PaymentPartDto(PaymentMethodNames.Wallet, new MoneyDto("TJS", 2000)),
                    new PaymentPartDto(PaymentMethodNames.Cash, new MoneyDto("TJS", 250))
                ],
                "checkout-split-001"),
            CancellationToken.None);

        Assert.True(result.Succeeded);
        Assert.Equal(0, await DebtBalanceAsync(db));
        // Wallet: 5000 top-up - 2000 applied = 3000.
        Assert.Equal(3000, await WalletBalanceAsync(db));
        var walletPayment = Assert.Single(db.LedgerEntries.Where(entry => entry.EntryType == LedgerEntryTypeNames.WalletPayment));
        Assert.Equal(-2000, walletPayment.AmountMinorUnits);
        Assert.Equal(2, db.Payments.Count());
    }

    // Приёмка 30.09.2026: касса считала наличные за расчёт игрока дважды — оплатой и погашением долга.
    [Fact]
    public async Task CheckoutAsync_CashForAPlayersTimeCharge_LandsInTheDrawerOnce()
    {
        await using var db = CreateDbContext();
        await SeedCoreAsync(db);
        await SeedOpenPostpaidSessionAsync(db);
        var service = CreateService(db, new RecordingDispatch());

        var result = await service.CheckoutAsync(
            SessionId,
            ActorStaffUserId,
            new SessionCheckoutRequest(
                TestIds.OrganizationId,
                [new PaymentPartDto(PaymentMethodNames.Cash, new MoneyDto("TJS", ExpectedTimeCharge))],
                "checkout-drawer-once"),
            CancellationToken.None);

        Assert.True(result.Succeeded);
        var shift = await db.Shifts.SingleAsync();
        var drawer = ShiftExpectedCash.Compute(
            shift,
            await db.CashMovements.ToListAsync(),
            await db.Payments.ToListAsync(),
            await db.LedgerEntries.ToListAsync());
        Assert.Equal(shift.StartingCashMinorUnits + ExpectedTimeCharge, drawer.Expected);
    }

    [Fact]
    public async Task CheckoutAsync_WalletExceedsBalance_IsRejected()
    {
        await using var db = CreateDbContext();
        await SeedCoreAsync(db);
        await SeedWalletTopUpAsync(db, 1000);
        await SeedOpenPostpaidSessionAsync(db);
        var dispatcher = new RecordingDispatch();
        var service = CreateService(db, dispatcher);

        var result = await service.CheckoutAsync(
            SessionId,
            ActorStaffUserId,
            new SessionCheckoutRequest(
                TestIds.OrganizationId,
                [new PaymentPartDto(PaymentMethodNames.Wallet, new MoneyDto("TJS", ExpectedTimeCharge))],
                "checkout-wallet-over-001"),
            CancellationToken.None);

        Assert.False(result.Succeeded);
        // Кассир видел баланс кошелька до того, как игрок потратил его в другом окне, — код
        // должен назвать причину, а не только «данные не приняты».
        Assert.Equal("insufficient_funds", result.Code);
        Assert.Empty(dispatcher.Enqueued);
        var session = await db.Sessions.SingleAsync();
        Assert.Equal(SessionStateNames.Active, session.State);
    }

    [Fact]
    public async Task CheckoutAsync_PaymentsDoNotSumToGrandTotal_IsRejected()
    {
        await using var db = CreateDbContext();
        await SeedCoreAsync(db);
        await SeedOpenPostpaidSessionAsync(db);
        var dispatcher = new RecordingDispatch();
        var service = CreateService(db, dispatcher);

        var result = await service.CheckoutAsync(
            SessionId,
            ActorStaffUserId,
            new SessionCheckoutRequest(
                TestIds.OrganizationId,
                [new PaymentPartDto(PaymentMethodNames.Cash, new MoneyDto("TJS", 1000))],
                "checkout-underpay-001"),
            CancellationToken.None);

        Assert.False(result.Succeeded);
        Assert.Equal(SessionErrorCodeNames.CheckoutSplitMismatch, result.Code);
        Assert.Empty(db.Payments);
        Assert.Empty(db.Receipts);
    }

    // Кто-то другой продал последние бутылки с той же полки между тем, как счёт открыли и
    // подтвердили, — товар с отслеживанием остатка не продаётся в минус.
    [Fact]
    public async Task CheckoutAsync_AttachedPosSaleExceedsStockOnHand_ReturnsOutOfStockCode()
    {
        await using var db = CreateDbContext();
        await SeedCoreAsync(db);
        await SeedOpenPostpaidSessionAsync(db);
        await SeedAttachedPosSaleAsync(db, totalMinorUnits: 5500, quantity: 11, unitCostMinorUnits: 175);
        var dispatcher = new RecordingDispatch();
        var service = CreateService(db, dispatcher);

        var result = await service.CheckoutAsync(
            SessionId,
            ActorStaffUserId,
            new SessionCheckoutRequest(
                TestIds.OrganizationId,
                [new PaymentPartDto(PaymentMethodNames.Cash, new MoneyDto("TJS", ExpectedTimeCharge + 5500))],
                "checkout-pos-stock-001"),
            CancellationToken.None);

        Assert.False(result.Succeeded);
        Assert.Equal("out_of_stock", result.Code);
    }

    [Fact]
    public async Task CheckoutAsync_RepeatedWithSameKey_ReturnsOriginalWithoutDuplicates()
    {
        await using var db = CreateDbContext();
        await SeedCoreAsync(db);
        await SeedOpenPostpaidSessionAsync(db);
        var dispatcher = new RecordingDispatch();
        var service = CreateService(db, dispatcher);
        var request = new SessionCheckoutRequest(
            TestIds.OrganizationId,
            [new PaymentPartDto(PaymentMethodNames.Cash, new MoneyDto("TJS", ExpectedTimeCharge))],
            "checkout-idem-001");

        var first = await service.CheckoutAsync(SessionId, ActorStaffUserId, request, CancellationToken.None);
        var second = await service.CheckoutAsync(SessionId, ActorStaffUserId, request, CancellationToken.None);

        Assert.True(first.Succeeded);
        Assert.True(second.Succeeded);
        Assert.NotNull(first.Response);
        Assert.NotNull(second.Response);
        Assert.Equal(first.Response.SessionId, second.Response.SessionId);
        Assert.Single(db.Receipts);
        Assert.Single(db.Payments);
        Assert.Single(db.LedgerEntries.Where(entry => entry.EntryType == LedgerEntryTypeNames.DebtPayment));
    }

    [Fact]
    public async Task QuoteAsync_OpenTabWithPosAndWallet_ReportsBreakdownWithoutSettling()
    {
        await using var db = CreateDbContext();
        await SeedCoreAsync(db);
        await SeedWalletTopUpAsync(db, 5000);
        await SeedOpenPostpaidSessionAsync(db);
        await SeedAttachedPosSaleAsync(db, totalMinorUnits: 1000, quantity: 2);
        var service = CreateService(db, new RecordingDispatch());

        var result = await service.QuoteAsync(SessionId, TestIds.OrganizationId, CancellationToken.None);

        Assert.True(result.Succeeded);
        Assert.NotNull(result.Response);
        Assert.Equal(ExpectedTimeCharge, result.Response.TimeCharge.MinorUnits);
        Assert.Equal(1000, result.Response.PosTotal.MinorUnits);
        Assert.Equal(ExpectedTimeCharge + 1000, result.Response.GrandTotal.MinorUnits);
        Assert.Equal(PlayerAccountId, result.Response.PlayerAccountId);
        Assert.NotNull(result.Response.WalletBalance);
        Assert.Equal(5000, result.Response.WalletBalance!.MinorUnits);
        Assert.True(result.Response.BillableSeconds > 0);

        // A quote settles nothing.
        Assert.Empty(db.Payments);
        Assert.Empty(db.Receipts);
        var session = await db.Sessions.SingleAsync();
        Assert.Equal(SessionStateNames.Active, session.State);
        var sale = await db.PosSales.SingleAsync();
        Assert.Equal(PosSaleStateNames.Draft, sale.State);
    }

    [Fact]
    public async Task QuoteAsync_WrongOrganization_IsRejected()
    {
        await using var db = CreateDbContext();
        await SeedCoreAsync(db);
        await SeedOpenPostpaidSessionAsync(db);
        var service = CreateService(db, new RecordingDispatch());

        var result = await service.QuoteAsync(SessionId, Guid.NewGuid(), CancellationToken.None);

        Assert.False(result.Succeeded);
    }

    private static async Task SeedFixedPostpaidSessionAsync(
        PlatformDbContext db,
        long billedAmountMinorUnits = ExpectedTimeCharge,
        int billedMinutes = 40,
        int startedMinutesAgo = 40)
    {
        db.Sessions.Add(new SessionEntity
        {
            SessionId = SessionId,
            OrganizationId = TestIds.OrganizationId,
            BranchId = TestIds.BranchId,
            SeatId = SeatId,
            DeviceId = TestIds.DeviceId,
            CreatedByStaffUserId = ActorStaffUserId,
            PlayerKind = "guest",
            PlayerAccountId = PlayerAccountId,
            TariffRuleVersionId = TariffVersionId.ToString("D"),
            BillingMode = BillingModeNames.PostpaidDebt,
            State = SessionStateNames.Active,
            RequestedAtUtc = Now.AddMinutes(-startedMinutesAgo),
            StartedAtUtc = Now.AddMinutes(-startedMinutesAgo),
            EndsAtUtc = Now.AddMinutes(billedMinutes - startedMinutesAgo),
            UpdatedAtUtc = Now.AddMinutes(-startedMinutesAgo)
        });

        // Именно это пишет старт сессии с фиксированной длительностью: долг за оплаченные минуты.
        db.LedgerEntries.Add(BillingEntryFactory.Create(
            TestIds.OrganizationId,
            TestIds.BranchId,
            PlayerAccountId,
            SessionId,
            playerPackageId: null,
            LedgerEntryTypeNames.PostpaidDebt,
            LedgerAccountTypeNames.Debt,
            billedAmountMinorUnits,
            quantitySeconds: billedMinutes * 60,
            "TJS",
            LedgerEntryTypeNames.PostpaidDebt,
            "postpaid gameplay debt",
            reversesLedgerEntryId: null,
            ActorStaffUserId,
            Now.AddMinutes(-startedMinutesAgo)));
        await db.SaveChangesAsync();
    }

    // Сессия, оплаченная с кошелька на шесть тысяч вперёд; играют уже сорок минут.
    private static async Task SeedPrepaidWalletSessionAsync(PlatformDbContext db, long chargedMinorUnits)
    {
        await SeedOpenPostpaidSessionAsync(db);
        var session = await db.Sessions.SingleAsync();
        session.BillingMode = BillingModeNames.PrepaidWallet;
        db.LedgerEntries.Add(BillingEntryFactory.Create(
            TestIds.OrganizationId,
            TestIds.BranchId,
            PlayerAccountId,
            SessionId,
            playerPackageId: null,
            LedgerEntryTypeNames.GameplayCharge,
            LedgerAccountTypeNames.Wallet,
            -chargedMinorUnits,
            quantitySeconds: 0,
            "TJS",
            LedgerEntryTypeNames.GameplayCharge,
            "prepaid wallet gameplay charge",
            reversesLedgerEntryId: null,
            ActorStaffUserId,
            Now.AddMinutes(-40)));
        await db.SaveChangesAsync();
    }

    private static async Task<long> DebtBalanceAsync(PlatformDbContext db) =>
        await db.LedgerEntries
            .Where(entry => entry.PlayerAccountId == PlayerAccountId && entry.AccountType == LedgerAccountTypeNames.Debt)
            .SumAsync(entry => (long?)entry.AmountMinorUnits) ?? 0;

    private static async Task<long> WalletBalanceAsync(PlatformDbContext db) =>
        await db.LedgerEntries
            .Where(entry => entry.PlayerAccountId == PlayerAccountId && entry.AccountType == LedgerAccountTypeNames.Wallet)
            .SumAsync(entry => (long?)entry.AmountMinorUnits) ?? 0;

    private static PlatformDbContext CreateDbContext()
    {
        var options = new DbContextOptionsBuilder<PlatformDbContext>()
            .UseInMemoryDatabase(Guid.NewGuid().ToString("N"))
            .Options;
        return new PlatformDbContext(options);
    }

    private static EfSessionCheckoutService CreateService(
        PlatformDbContext db,
        RecordingDispatch dispatcher,
        RecordingSessionLifecycleNotifier? lifecycleNotifier = null,
        ILowStockNotifier? lowStockNotifier = null)
    {
        var timeProvider = new FixedTimeProvider(Now);
        var shiftService = new EfShiftService(db, timeProvider);
        return new EfSessionCheckoutService(
            db,
            new SessionBillingService(db, new EfTariffService(db, timeProvider), shiftService, new LoyaltyAccrualService(db, AlwaysEnabledOrganizationEntitlements.Instance), timeProvider),
            new LoyaltyAccrualService(db, AlwaysEnabledOrganizationEntitlements.Instance),
            new ReceiptNumberGenerator(db),
            dispatcher,
            shiftService,
            new EfBillingOutbox(db),
            lifecycleNotifier ?? new RecordingSessionLifecycleNotifier(),
            timeProvider,
            lowStockNotifier);
    }

    private static async Task SeedCoreAsync(PlatformDbContext db)
    {
        db.Organizations.Add(new OrganizationEntity
        {
            OrganizationId = TestIds.OrganizationId,
            Name = "Demo Org",
            CreatedAtUtc = Now
        });
        db.Branches.Add(new BranchEntity
        {
            BranchId = TestIds.BranchId,
            OrganizationId = TestIds.OrganizationId,
            Name = "Demo Branch",
            CreatedAtUtc = Now
        });
        db.Zones.Add(new ZoneEntity
        {
            ZoneId = ZoneId,
            OrganizationId = TestIds.OrganizationId,
            BranchId = TestIds.BranchId,
            Name = "Main Hall",
            SortOrder = 1,
            CreatedAtUtc = Now
        });
        db.Seats.Add(new SeatEntity
        {
            SeatId = SeatId,
            OrganizationId = TestIds.OrganizationId,
            BranchId = TestIds.BranchId,
            ZoneId = ZoneId,
            Name = "PC-001",
            SortOrder = 1,
            CreatedAtUtc = Now
        });
        db.PlayerAccounts.Add(new PlayerAccountEntity
        {
            PlayerAccountId = PlayerAccountId,
            OrganizationId = TestIds.OrganizationId,
            HomeBranchId = TestIds.BranchId,
            DisplayName = "Player One",
            PhoneNumber = "+992000000001",
            IsActive = true,
            CreatedAtUtc = Now
        });
        var tariff = new TariffEntity
        {
            TariffId = Guid.NewGuid(),
            OrganizationId = TestIds.OrganizationId,
            BranchId = TestIds.BranchId,
            Name = "Standard",
            IsActive = true,
            CreatedAtUtc = Now
        };
        db.Tariffs.Add(tariff);
        db.TariffVersions.Add(new TariffVersionEntity
        {
            TariffVersionId = TariffVersionId,
            TariffId = tariff.TariffId,
            OrganizationId = TestIds.OrganizationId,
            BranchId = TestIds.BranchId,
            VersionNumber = 1,
            CurrencyCode = "TJS",
            PricePerHourMinorUnits = 3000,
            MinimumBillableMinutes = 30,
            RoundingIncrementMinutes = 15,
            EffectiveFromUtc = Now.AddDays(-1),
            CreatedAtUtc = Now
        });
        db.Shifts.Add(new ShiftEntity
        {
            ShiftId = Guid.NewGuid(),
            OrganizationId = TestIds.OrganizationId,
            BranchId = TestIds.BranchId,
            OpenedByStaffUserId = ActorStaffUserId,
            State = ShiftStateNames.Open,
            CurrencyCode = "TJS",
            StartingCashMinorUnits = 50000,
            OpeningNote = "test shift",
            ClosingNote = string.Empty,
            OpenedAtUtc = Now
        });
        await db.SaveChangesAsync();
    }

    private static async Task SeedOpenPostpaidSessionAsync(PlatformDbContext db)
    {
        db.Sessions.Add(new SessionEntity
        {
            SessionId = SessionId,
            OrganizationId = TestIds.OrganizationId,
            BranchId = TestIds.BranchId,
            SeatId = SeatId,
            DeviceId = TestIds.DeviceId,
            CreatedByStaffUserId = ActorStaffUserId,
            PlayerKind = "guest",
            PlayerAccountId = PlayerAccountId,
            TariffRuleVersionId = TariffVersionId.ToString("D"),
            BillingMode = BillingModeNames.PostpaidDebt,
            State = SessionStateNames.Active,
            RequestedAtUtc = Now.AddMinutes(-40),
            StartedAtUtc = Now.AddMinutes(-40),
            EndsAtUtc = null,
            UpdatedAtUtc = Now.AddMinutes(-40)
        });
        await db.SaveChangesAsync();
    }

    private static async Task SeedWalletTopUpAsync(PlatformDbContext db, long amountMinorUnits)
    {
        db.LedgerEntries.Add(BillingEntryFactory.Create(
            TestIds.OrganizationId,
            TestIds.BranchId,
            PlayerAccountId,
            sessionId: null,
            playerPackageId: null,
            LedgerEntryTypeNames.TopUp,
            LedgerAccountTypeNames.Wallet,
            amountMinorUnits,
            quantitySeconds: 0,
            "TJS",
            LedgerEntryTypeNames.TopUp,
            "test wallet top-up",
            reversesLedgerEntryId: null,
            ActorStaffUserId,
            Now.AddMinutes(-50)));
        await db.SaveChangesAsync();
    }

    private static async Task SeedAttachedPosSaleAsync(
        PlatformDbContext db,
        long totalMinorUnits,
        int quantity,
        long unitCostMinorUnits = 0)
    {
        var saleId = Guid.NewGuid();
        db.PosProducts.Add(new PosProductEntity
        {
            ProductId = ProductId,
            OrganizationId = TestIds.OrganizationId,
            BranchId = TestIds.BranchId,
            CategoryId = Guid.NewGuid(),
            Name = "Cola",
            Sku = "CHECKOUT-COLA",
            CurrencyCode = "TJS",
            PriceMinorUnits = totalMinorUnits / quantity,
            AvgCostMinorUnits = unitCostMinorUnits,
            TrackStock = true,
            IsActive = true,
            CreatedAtUtc = Now.AddMinutes(-60)
        });
        db.PosSales.Add(new PosSaleEntity
        {
            PosSaleId = saleId,
            OrganizationId = TestIds.OrganizationId,
            BranchId = TestIds.BranchId,
            ShiftId = await db.Shifts.Select(shift => shift.ShiftId).FirstAsync(),
            CreatedByStaffUserId = ActorStaffUserId,
            PlayerAccountId = PlayerAccountId,
            SessionId = SessionId,
            State = PosSaleStateNames.Draft,
            CurrencyCode = "TJS",
            TotalMinorUnits = totalMinorUnits,
            CreatedAtUtc = Now.AddMinutes(-10)
        });
        db.PosSaleLines.Add(new PosSaleLineEntity
        {
            PosSaleLineId = Guid.NewGuid(),
            PosSaleId = saleId,
            ProductId = ProductId,
            ProductName = "Cola",
            Quantity = quantity,
            CurrencyCode = "TJS",
            UnitPriceMinorUnits = totalMinorUnits / quantity,
            UnitCostMinorUnits = unitCostMinorUnits,
            LineTotalMinorUnits = totalMinorUnits,
            TracksStock = true,
            AllowNegativeStock = false
        });
        db.StockMovements.Add(new StockMovementEntity
        {
            StockMovementId = Guid.NewGuid(),
            OrganizationId = TestIds.OrganizationId,
            BranchId = TestIds.BranchId,
            ProductId = ProductId,
            MovementType = StockMovementTypeNames.Purchase,
            QuantityDelta = 10,
            CurrencyCode = "TJS",
            UnitCostMinorUnits = 0,
            Reason = "seed stock",
            CreatedByStaffUserId = ActorStaffUserId,
            CreatedAtUtc = Now.AddMinutes(-60)
        });
        await db.SaveChangesAsync();
    }

    private sealed class RecordingLowStockNotifier : ILowStockNotifier
    {
        public List<Call> Calls { get; } = [];

        public Task EvaluateProductsAsync(
            Guid organizationId,
            Guid branchId,
            IReadOnlyCollection<Guid> productIds,
            CancellationToken cancellationToken)
        {
            Calls.Add(new Call(organizationId, branchId, productIds.ToArray()));
            return Task.CompletedTask;
        }

        public sealed record Call(Guid OrganizationId, Guid BranchId, IReadOnlyList<Guid> ProductIds);
    }

    private sealed class RecordingDispatch : IDeviceCommandDispatchService
    {
        public List<DeviceCommandDto> Enqueued { get; } = [];

        public List<DeviceCommandDto> Notified { get; } = [];

        public Task<DeviceCommandDto> EnqueueAsync(Guid deviceId, CreateDeviceCommandRequest request, CancellationToken cancellationToken)
        {
            var command = new DeviceCommandDto(Guid.NewGuid(), request.Type, DateTimeOffset.UnixEpoch, request.Payload);
            Enqueued.Add(command);
            return Task.FromResult(command);
        }

        public Task NotifyAsync(Guid deviceId, DeviceCommandDto command, CancellationToken cancellationToken)
        {
            Notified.Add(command);
            return Task.CompletedTask;
        }

        public Task<DeviceCommandDto> DispatchAsync(Guid deviceId, CreateDeviceCommandRequest request, CancellationToken cancellationToken)
        {
            return EnqueueAsync(deviceId, request, cancellationToken);
        }
    }

    private sealed class FixedTimeProvider(DateTimeOffset now) : TimeProvider
    {
        public override DateTimeOffset GetUtcNow() => now;
    }
}
