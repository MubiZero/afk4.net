using AFK4.Platform.Api.Data;
using AFK4.Shared.Contracts.Billing;
using AFK4.Shared.Contracts.Payments;
using AFK4.Shared.Contracts.Shifts;

namespace AFK4.Platform.Api.Shifts;

/// <summary>
/// Сколько наличных должно лежать в ящике смены. Одно правило на закрытие смены и на оба отчёта:
/// раньше оно было написано трижды, и расхождение, которое кассир видел при закрытии, отчёт мог
/// посчитать по-своему.
/// </summary>
public static class ShiftExpectedCash
{
    /// <summary>
    /// Запись журнала, которая двигает наличные в ящике. Пополнение и ручная правка кошелька кладут деньги,
    /// возврат пополнения (без сессии) их отдаёт, погашение долга кладёт, но записано со знаком списания
    /// с игрока. Погашение на расчёте сессии — закрытие счёта: деньги за него лежат в оплатах расчёта, и
    /// считать их ещё и здесь значило бы ждать в ящике вдвое больше (приёмка 30.09.2026). Возврат за игру
    /// уходит на баланс игрока, касса не двигается. Правка долга наличных не двигает вовсе.
    /// </summary>
    public static readonly System.Linq.Expressions.Expression<Func<LedgerEntryEntity, bool>> CashLedgerEntry =
        entry => entry.EntryType == LedgerEntryTypeNames.TopUp ||
                 (entry.EntryType == LedgerEntryTypeNames.DebtPayment && entry.SessionId == null) ||
                 (entry.EntryType == LedgerEntryTypeNames.ManualCorrection &&
                  entry.AccountType == LedgerAccountTypeNames.Wallet) ||
                 (entry.EntryType == LedgerEntryTypeNames.Refund && entry.SessionId == null &&
                  entry.AccountType == LedgerAccountTypeNames.Wallet);

    private static readonly Func<LedgerEntryEntity, bool> IsCashLedgerEntry = CashLedgerEntry.Compile();

    public static ShiftCashBreakdown Compute(
        ShiftEntity shift,
        IEnumerable<CashMovementEntity> cashMovements,
        IEnumerable<PaymentEntity> payments,
        IEnumerable<LedgerEntryEntity> ledgerEntries)
    {
        bool InShift(Guid shiftId, string currencyCode) =>
            shiftId == shift.ShiftId &&
            string.Equals(currencyCode.Trim(), shift.CurrencyCode.Trim(), StringComparison.OrdinalIgnoreCase);

        var shiftMovements = cashMovements
            .Where(movement => InShift(movement.ShiftId, movement.CurrencyCode))
            .ToList();
        var cashIn = shiftMovements
            .Where(movement => movement.MovementType == CashMovementTypeNames.CashIn)
            .Sum(movement => movement.AmountMinorUnits);
        var cashOut = shiftMovements.Sum(movement => movement.AmountMinorUnits) - cashIn;
        var cashMovementTotal = cashIn - cashOut;
        // Возврат хранится с отрицательной суммой, поэтому оплаты и возвраты складываются как есть.
        var posCash = payments
            .Where(payment => InShift(payment.ShiftId, payment.CurrencyCode) &&
                              payment.PaymentMethod == PaymentMethodNames.Cash)
            .ToList();
        var posCashRefunds = posCash
            .Where(payment => payment.PaymentKind == PaymentKindNames.Refund)
            .Sum(payment => payment.AmountMinorUnits);
        var posCashPayments = posCash.Sum(payment => payment.AmountMinorUnits) - posCashRefunds;
        // Какие записи журнала двигают ящик — одно правило на закрытие и на отчёт кассовых операций
        // (см. CashLedgerEntry). Погашение долга записано со знаком списания с игрока, поэтому для ящика
        // оно меняет знак.
        var billingEntries = ledgerEntries
            .Where(entry => entry.ShiftId is { } shiftId &&
                            InShift(shiftId, entry.CurrencyCode) &&
                            IsCashLedgerEntry(entry))
            .ToList();
        var debtCash = -billingEntries
            .Where(entry => entry.EntryType == LedgerEntryTypeNames.DebtPayment)
            .Sum(entry => entry.AmountMinorUnits);
        var billingCashTotal = debtCash + billingEntries
            .Where(entry => entry.EntryType != LedgerEntryTypeNames.DebtPayment)
            .Sum(entry => entry.AmountMinorUnits);

        return new ShiftCashBreakdown(
            cashIn,
            cashOut,
            debtCash,
            cashMovementTotal,
            posCashPayments,
            posCashRefunds,
            billingCashTotal,
            shift.StartingCashMinorUnits + cashMovementTotal + posCashPayments + posCashRefunds + billingCashTotal);
    }
}

/// <summary>Из чего сложилась ожидаемая наличность смены, в копейках валюты смены.</summary>
public sealed record ShiftCashBreakdown(
    long CashIn,
    long CashOut,
    long DebtCash,
    long CashMovements,
    long PosCashPayments,
    long PosCashRefunds,
    long BillingCash,
    long Expected);
