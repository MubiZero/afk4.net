using AFK4.Platform.Api.Data;
using AFK4.Shared.Contracts.Billing;
using Microsoft.EntityFrameworkCore;

namespace AFK4.Platform.Api.Platform.Analytics;

/// <summary>
/// Что считается выручкой филиала. Правило одно на «Сводку» Панели, отчёт смены, отчёт владельца и
/// суточные снимки платформы; деньги считаются тогда, когда они прошли (решение владельца 2026-09-23):
/// в «Сводке» и снимках по дню, в отчёте смены по смене, в которую записаны.
///
/// <list type="bullet">
/// <item><b>Игра</b> — журнал: списание за игру (+), возникший постоплатный долг (+), покупка пакета (+).
/// Пакет — проданное вперёд время: деньги клуб получил в момент покупки, поэтому списание минут пакета
/// денег не несёт и второй раз не считается.</item>
/// <item><b>Неявка</b> — удержанная за неявку предоплата брони (+). Деньги клуба, но не проданное время:
/// отчёт смены показывает её отдельной строкой, «Сводка» — внутри игры.</item>
/// <item><b>Возврат</b> (возврат и сторно) вычитается, если отменяет запись, которая была выручкой, и
/// попадает туда же, куда она. Возврат пополнения, кешбэка, заморозки брони выручкой не был и не
/// вычитается. Раньше правило смотрело на «есть ли у возврата сессия»: возврат пакета или неявки
/// (сессии у них нет) из выручки не вычитался вовсе.</item>
/// <item><b>Турниры</b> — взносы за участие (+), возврат взноса при отмене (−) и призы, выплаченные деньгами
/// (−): отдельная строка «Турниры» в смене и «Сводке» (решение владельца 2026-12-08). Возврат взноса пишется
/// своим типом без ссылки на запись взноса, поэтому вычитается напрямую, а не через общее правило возвратов.</item>
/// <item><b>Товары</b> — чеки бара: сумма чека при оплате (+), при возврате (−). Неоплаченный чек
/// (черновик, аннулирован) в выручку не входит.</item>
/// </list>
///
/// Платежи (<c>payments</c>) в правиле не участвуют. Раньше «Сводка» складывала все платежи и списания за
/// игру: наличная оплата гостевой сессии пишется и тем и другим, и игра считалась дважды. Платёж — это
/// способ, которым пришли деньги, а не то, за что. Пополнение кошелька — тоже не выручка: выручкой
/// становится то, на что кошелёк потрачен.
/// </summary>
public static class BranchRevenue
{
    /// <summary>Записи журнала, из которых складывается выручка: для отбора в SQL.</summary>
    public static readonly string[] LedgerEntryTypes =
    [
        LedgerEntryTypeNames.GameplayCharge,
        LedgerEntryTypeNames.PostpaidDebt,
        LedgerEntryTypeNames.PackagePurchase,
        LedgerEntryTypeNames.ReservationNoShowFee,
        LedgerEntryTypeNames.TournamentEntryFee,
        LedgerEntryTypeNames.TournamentEntryRefund,
        LedgerEntryTypeNames.TournamentPrize,
        LedgerEntryTypeNames.Refund,
        LedgerEntryTypeNames.Reversal
    ];

    /// <summary>
    /// Вклад одной записи журнала в выручку. <paramref name="reversedEntryType"/> — тип записи, которую
    /// отменяет возврат или сторно (<c>ReversesLedgerEntryId</c>); у остальных записей не нужен.
    /// </summary>
    public static long LedgerImpact(string entryType, long amountMinorUnits, string? reversedEntryType) => entryType switch
    {
        LedgerEntryTypeNames.GameplayCharge
            or LedgerEntryTypeNames.PackagePurchase
            or LedgerEntryTypeNames.ReservationNoShowFee
            or LedgerEntryTypeNames.TournamentEntryFee => Math.Abs(amountMinorUnits),
        LedgerEntryTypeNames.TournamentEntryRefund or LedgerEntryTypeNames.TournamentPrize => -Math.Abs(amountMinorUnits),
        // Погашение долга приходит той же записью с отрицательной суммой — выручка была зачтена,
        // когда долг возник.
        LedgerEntryTypeNames.PostpaidDebt => Math.Max(0, amountMinorUnits),
        LedgerEntryTypeNames.Refund or LedgerEntryTypeNames.Reversal
            when reversedEntryType is not null && IsEarning(reversedEntryType) => -Math.Abs(amountMinorUnits),
        _ => 0
    };

    /// <summary>Входит ли запись (или запись, которую она отменяет) в строку «неявка».</summary>
    public static bool IsNoShow(string entryType, string? reversedEntryType) =>
        (reversedEntryType ?? entryType) == LedgerEntryTypeNames.ReservationNoShowFee;

    /// <summary>Входит ли запись (или запись, которую она отменяет) в строку «турниры».</summary>
    public static bool IsTournament(string entryType, string? reversedEntryType) =>
        (reversedEntryType ?? entryType) is LedgerEntryTypeNames.TournamentEntryFee
            or LedgerEntryTypeNames.TournamentEntryRefund
            or LedgerEntryTypeNames.TournamentPrize;

    private static bool IsEarning(string entryType) =>
        entryType is LedgerEntryTypeNames.GameplayCharge
            or LedgerEntryTypeNames.PostpaidDebt
            or LedgerEntryTypeNames.PackagePurchase
            or LedgerEntryTypeNames.ReservationNoShowFee
            or LedgerEntryTypeNames.TournamentEntryFee;

    /// <summary>
    /// Записи журнала из <paramref name="scope"/>, которые могут двигать выручку, вместе с типом
    /// отменяемой записи — одним запросом. <paramref name="ledger"/> — весь журнал: отменённая запись
    /// может лежать за пределами окна (возврат сегодня за пакет, купленный на прошлой неделе).
    /// </summary>
    public static IQueryable<RevenueLedgerEntry> RevenueEntries(
        this IQueryable<LedgerEntryEntity> scope,
        IQueryable<LedgerEntryEntity> ledger) =>
        scope
            .Where(entry => LedgerEntryTypes.Contains(entry.EntryType))
            .Select(entry => new RevenueLedgerEntry(
                entry.BranchId,
                entry.ShiftId,
                entry.CreatedByStaffUserId,
                entry.CreatedAtUtc,
                entry.EntryType,
                entry.AmountMinorUnits,
                entry.CurrencyCode,
                entry.ReversesLedgerEntryId == null
                    ? null
                    : ledger
                        .Where(reversed => reversed.LedgerEntryId == entry.ReversesLedgerEntryId)
                        .Select(reversed => reversed.EntryType)
                        .FirstOrDefault()));

    /// <summary>
    /// То же, но сложенное в базе: одна строка на сотрудника, тип записи, тип отменённой и знак суммы.
    /// Внутри такой группы вклад в выручку складывается так же, как по записям, поэтому правило одно
    /// (<see cref="LedgerImpact"/>). Для итогов за период: время записи в строках не заполнено.
    /// </summary>
    public static async Task<List<RevenueLedgerEntry>> RevenueTotalsAsync(
        this IQueryable<LedgerEntryEntity> scope,
        IQueryable<LedgerEntryEntity> ledger,
        CancellationToken cancellationToken)
    {
        var groups = await (
                from entry in scope.Where(entry => LedgerEntryTypes.Contains(entry.EntryType))
                join original in ledger on entry.ReversesLedgerEntryId equals (Guid?)original.LedgerEntryId into originals
                from original in originals.DefaultIfEmpty()
                group entry by new
                {
                    entry.BranchId,
                    entry.CreatedByStaffUserId,
                    entry.EntryType,
                    Reversed = original == null ? null : original.EntryType,
                    Positive = entry.AmountMinorUnits > 0,
                    entry.CurrencyCode
                }
                into grouped
                select new { grouped.Key, Amount = grouped.Sum(entry => entry.AmountMinorUnits) })
            .ToListAsync(cancellationToken);
        return groups
            .Select(row => new RevenueLedgerEntry(
                row.Key.BranchId, null, row.Key.CreatedByStaffUserId, default, row.Key.EntryType, row.Amount,
                row.Key.CurrencyCode, row.Key.Reversed))
            .ToList();
    }

    /// <summary>Движения денег по одному чеку: оплата в свой момент, возврат в свой.</summary>
    public static IEnumerable<(DateTimeOffset AtUtc, long AmountMinorUnits)> GoodsMovements(
        DateTimeOffset? paidAtUtc,
        DateTimeOffset? refundedAtUtc,
        long totalMinorUnits)
    {
        if (paidAtUtc is not { } paid)
        {
            yield break;
        }

        yield return (paid, totalMinorUnits);
        if (refundedAtUtc is { } refunded)
        {
            yield return (refunded, -totalMinorUnits);
        }
    }
}

/// <summary>Запись журнала в том объёме, в каком её видит правило выручки.</summary>
public sealed record RevenueLedgerEntry(
    Guid BranchId,
    Guid? ShiftId,
    Guid CreatedByStaffUserId,
    DateTimeOffset CreatedAtUtc,
    string EntryType,
    long AmountMinorUnits,
    string CurrencyCode,
    string? ReversedEntryType)
{
    public long Impact => BranchRevenue.LedgerImpact(EntryType, AmountMinorUnits, ReversedEntryType);

    public bool IsNoShow => BranchRevenue.IsNoShow(EntryType, ReversedEntryType);

    public bool IsTournament => BranchRevenue.IsTournament(EntryType, ReversedEntryType);
}
