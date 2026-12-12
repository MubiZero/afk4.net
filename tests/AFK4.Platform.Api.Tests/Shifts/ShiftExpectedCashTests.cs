using AFK4.Platform.Api.Data;
using AFK4.Platform.Api.Shifts;
using AFK4.Shared.Contracts.Billing;
using AFK4.Shared.Contracts.Payments;
using AFK4.Shared.Contracts.Shifts;

namespace AFK4.Platform.Api.Tests.Shifts;

/// <summary>
/// Ожидаемую наличность раньше считали три копии: закрытие смены и два отчёта. Кассир видел одно
/// расхождение при закрытии, отчёт мог показать другое. Теперь правило одно — и здесь записано,
/// из чего оно складывается.
/// </summary>
public sealed class ShiftExpectedCashTests
{
    private static readonly Guid ShiftId = Guid.NewGuid();

    [Fact]
    public void Drawer_HoldsStartingCash_PlusEverythingThatWentThroughItInTheShiftCurrency()
    {
        var shift = new ShiftEntity { ShiftId = ShiftId, CurrencyCode = "TJS", StartingCashMinorUnits = 10_000 };

        var cash = ShiftExpectedCash.Compute(
            shift,
            [
                Movement(CashMovementTypeNames.CashIn, 500),
                Movement(CashMovementTypeNames.CashOut, 2_000),
            ],
            [
                Payment(PaymentMethodNames.Cash, "payment", 3_000),
                // Возврат хранится со знаком минус — ящик отдаёт деньги.
                Payment(PaymentMethodNames.Cash, "refund", -1_000),
                // Карта в ящик не попадает.
                Payment(PaymentMethodNames.CardManual, "payment", 9_999),
                // Другая смена — не наш ящик.
                Payment(PaymentMethodNames.Cash, "payment", 7_777, shiftId: Guid.NewGuid()),
            ],
            [
                Ledger(LedgerEntryTypeNames.TopUp, 4_000),
                // Погашение долга записано как списание с игрока, но наличные в ящик пришли.
                Ledger(LedgerEntryTypeNames.DebtPayment, -1_500),
                Ledger(LedgerEntryTypeNames.ManualCorrection, 200),
                // Игра со счёта — не наличные.
                Ledger(LedgerEntryTypeNames.GameplayCharge, -600),
                // Чужая валюта в ящик смены в сомони не кладётся.
                Ledger(LedgerEntryTypeNames.TopUp, 5_000, currencyCode: "USD"),
            ]);

        Assert.Equal(-1_500, cash.CashMovements);
        Assert.Equal(3_000, cash.PosCashPayments);
        Assert.Equal(-1_000, cash.PosCashRefunds);
        Assert.Equal(5_700, cash.BillingCash);
        Assert.Equal(10_000 - 1_500 + 3_000 - 1_000 + 5_700, cash.Expected);
    }

    // Приёмка 30.09.2026: расчёт сессии пишет и оплату наличными, и погашение долга сессии. Ящик ждал
    // за один расчёт вдвое больше денег, чем получил, — и кассир при закрытии видел недостачу.
    [Fact]
    public void DebtSettledAtASessionCheckout_IsNotCountedAgain_ItsCashIsAlreadyInTheCheckoutPayment()
    {
        var shift = new ShiftEntity { ShiftId = ShiftId, CurrencyCode = "TJS", StartingCashMinorUnits = 1_000 };

        var cash = ShiftExpectedCash.Compute(
            shift,
            [],
            [Payment(PaymentMethodNames.Cash, "payment", 2_250)],
            [
                new LedgerEntryEntity
                {
                    ShiftId = ShiftId, SessionId = Guid.NewGuid(), EntryType = LedgerEntryTypeNames.DebtPayment,
                    CurrencyCode = "TJS", AmountMinorUnits = -2_250
                },
                // Погашение долга на кассе без сессии — настоящий приход наличных, как и раньше.
                Ledger(LedgerEntryTypeNames.DebtPayment, -400),
            ]);

        Assert.Equal(1_000 + 2_250 + 400, cash.Expected);
    }

    // Аудит 12.2026: закрытие смены и отчёт кассовых операций считали наличные по-разному. Возврат
    // пополнения отчёт видел, закрытие нет; правку долга оба засчитывали как движение наличных.
    [Fact]
    public void RefundOfATopUp_TakesCashOutOfTheDrawer_ButADebtCorrectionAndASessionRefundDoNot()
    {
        var shift = new ShiftEntity { ShiftId = ShiftId, CurrencyCode = "TJS", StartingCashMinorUnits = 10_000 };

        var cash = ShiftExpectedCash.Compute(
            shift,
            [],
            [],
            [
                Ledger(LedgerEntryTypeNames.TopUp, 5_000),
                // Возврат наличного пополнения: ящик отдал деньги.
                Ledger(LedgerEntryTypeNames.Refund, -2_000),
                // Возврат за игру сессии уходит на баланс игрока, ящик не трогает.
                new LedgerEntryEntity
                {
                    ShiftId = ShiftId, SessionId = Guid.NewGuid(), EntryType = LedgerEntryTypeNames.Refund,
                    AccountType = LedgerAccountTypeNames.Wallet, CurrencyCode = "TJS", AmountMinorUnits = 700
                },
                // Правка долга меняет долг, а не наличные.
                Ledger(LedgerEntryTypeNames.ManualCorrection, 900, accountType: LedgerAccountTypeNames.Debt),
                Ledger(LedgerEntryTypeNames.ManualCorrection, 300, accountType: LedgerAccountTypeNames.Wallet),
            ]);

        Assert.Equal(5_000 - 2_000 + 300, cash.BillingCash);
        Assert.Equal(10_000 + 3_300, cash.Expected);
    }

    private static CashMovementEntity Movement(string type, long amount) =>
        new() { ShiftId = ShiftId, MovementType = type, CurrencyCode = "TJS", AmountMinorUnits = amount };

    private static PaymentEntity Payment(string method, string kind, long amount, Guid? shiftId = null) =>
        new()
        {
            ShiftId = shiftId ?? ShiftId,
            PaymentMethod = method,
            PaymentKind = kind,
            CurrencyCode = "tjs",
            AmountMinorUnits = amount
        };

    private static LedgerEntryEntity Ledger(
        string type, long amount, string currencyCode = "TJS", string? accountType = null) =>
        new()
        {
            ShiftId = ShiftId, EntryType = type, CurrencyCode = currencyCode, AmountMinorUnits = amount,
            AccountType = accountType ?? LedgerAccountTypeNames.Wallet
        };
}
