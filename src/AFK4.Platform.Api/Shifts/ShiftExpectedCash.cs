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
    /// Записи журнала, которые двигают наличные в ящике. Пополнение и ручная правка кошелька кладут деньги,
    /// погашение долга кладёт, но записано со знаком списания с игрока. Погашение на расчёте сессии —
    /// закрытие счёта: деньги за него лежат в оплатах расчёта, и считать их ещё и здесь значило бы ждать в
    /// ящике вдвое больше (приёмка 30.09.2026).
    ///
    /// Возврат двигает ящик, только если деньгами была отменяемая запись: пополнение, правка кошелька или
    /// наличное погашение долга. Возврат пакета, брони или игры возвращает деньги на баланс, касса не
    /// двигается. Отменяемая запись может лежать в другой смене, поэтому ищется по всему
    /// <paramref name="ledger"/>. Правка долга наличных не двигает вовсе.
    /// </summary>
    public static IQueryable<LedgerEntryEntity> CashEntries(
        this IQueryable<LedgerEntryEntity> scope,
        IQueryable<LedgerEntryEntity> ledger) =>
        scope.Where(entry =>
            entry.EntryType == LedgerEntryTypeNames.TopUp ||
            (entry.EntryType == LedgerEntryTypeNames.DebtPayment && entry.SessionId == null) ||
            (entry.EntryType == LedgerEntryTypeNames.ManualCorrection &&
             entry.AccountType == LedgerAccountTypeNames.Wallet) ||
            (entry.EntryType == LedgerEntryTypeNames.Refund && entry.SessionId == null &&
             ledger.Any(original =>
                 original.LedgerEntryId == entry.ReversesLedgerEntryId &&
                 (original.EntryType == LedgerEntryTypeNames.TopUp ||
                  (original.EntryType == LedgerEntryTypeNames.ManualCorrection &&
                   original.AccountType == LedgerAccountTypeNames.Wallet) ||
                  // Без смены долг погашали с баланса, а не наличными.
                  (original.EntryType == LedgerEntryTypeNames.DebtPayment &&
                   original.SessionId == null && original.ShiftId != null)))));

    /// <summary>
    /// Что запись из <see cref="CashEntries"/> делает с ящиком. Долг считается с обратным знаком: и
    /// погашение (списание долга), и его возврат (долг вернулся, деньги отданы).
    /// </summary>
    public static long CashImpact(LedgerEntryEntity entry) =>
        MovesDebt(entry) ? -entry.AmountMinorUnits : entry.AmountMinorUnits;

    private static bool MovesDebt(LedgerEntryEntity entry) =>
        entry.EntryType == LedgerEntryTypeNames.DebtPayment ||
        (entry.EntryType == LedgerEntryTypeNames.Refund && entry.AccountType == LedgerAccountTypeNames.Debt);

    private static bool CanMoveCash(LedgerEntryEntity entry) => entry.EntryType switch
    {
        LedgerEntryTypeNames.TopUp => true,
        LedgerEntryTypeNames.DebtPayment => entry.SessionId == null,
        LedgerEntryTypeNames.ManualCorrection => entry.AccountType == LedgerAccountTypeNames.Wallet,
        LedgerEntryTypeNames.Refund => entry.SessionId == null,
        _ => false
    };

    /// <summary>
    /// Сколько из наличных оплат смены пришло за игру; остальное — бар. Оплата без чека товара — это игра
    /// гостя или расчёт сессии. Расчёт берёт деньги одной суммой вместе с товарами гостя
    /// (<paramref name="settledGoods"/>: сколько товаров закрыл расчёт каждой сессии), и наличные расчёта
    /// идут сначала на товары. Взятое за игру вперёд товары не трогают: их могли оплатить картой. На
    /// ожидаемое в ящике разбивка не влияет.
    /// </summary>
    public static long GameCash(IEnumerable<PaymentEntity> payments, IReadOnlyDictionary<Guid, long> settledGoods)
    {
        var withoutSale = payments
            .Where(payment => payment.PosSaleId is null && payment.PaymentMethod == PaymentMethodNames.Cash)
            .ToList();
        return withoutSale.Sum(payment => payment.AmountMinorUnits)
            - withoutSale
                .Where(payment => payment.SessionId is not null && payment.Note == CashMovementReasonNames.SessionCheckout)
                .GroupBy(payment => payment.SessionId!.Value)
                .Sum(session => Math.Clamp(settledGoods.GetValueOrDefault(session.Key), 0, Math.Max(0, session.Sum(payment => payment.AmountMinorUnits))));
    }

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
        // Возврат чего был деньгами, по одной смене не узнать: это отбирает CashEntries, и вызывающий грузит
        // журнал только через него. Здесь — то, что видно по самой записи.
        var billingEntries = ledgerEntries
            .Where(entry => entry.ShiftId is { } shiftId && InShift(shiftId, entry.CurrencyCode) && CanMoveCash(entry))
            .ToList();
        var billingCashTotal = billingEntries.Sum(CashImpact);
        // Долги отдельной строкой сверки: погашения и их возвраты.
        var debtCash = billingEntries.Where(MovesDebt).Sum(CashImpact);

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
