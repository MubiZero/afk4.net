using AFK4.Platform.Api.Data;
using AFK4.Platform.Api.Receipts;
using AFK4.Shared.Contracts.Billing;
using AFK4.Shared.Contracts.Pos;
using Microsoft.EntityFrameworkCore;

namespace AFK4.Platform.Api.Sessions;

/// <summary>
/// Чек визита игрока. Расчёт у стойки выбивает его сам; сессия из кошелька, которую закрыли кнопкой
/// «Закончить» (игрок, стойка, автозащита), раньше оставалась без чека: игра оплачена вперёд, а в истории
/// визитов стоял ноль и строка выписки никуда не вела.
/// </summary>
public static class SessionVisitReceipt
{
    public const string ReceiptType = "session_checkout";

    /// <summary>
    /// Выбивает чек на сумму, которую игрок заплатил за игру этой сессии: списания минус возвраты за них.
    /// Ничего не делает, если чек уже есть (расчёт) или платить было нечего (пакет, постоплата без расчёта,
    /// гость без аккаунта). Записи сессии к этому моменту должны быть сохранены, транзакция — открыта.
    /// </summary>
    public static async Task AddIfPaidAsync(
        PlatformDbContext dbContext,
        SessionEntity session,
        DateTimeOffset nowUtc,
        CancellationToken cancellationToken)
    {
        if (session.PlayerAccountId is null
            || await dbContext.Receipts.AnyAsync(receipt => receipt.SessionId == session.SessionId, cancellationToken))
        {
            return;
        }

        var entries = await dbContext.LedgerEntries
            .AsNoTracking()
            .Where(entry => entry.SessionId == session.SessionId
                && (entry.EntryType == LedgerEntryTypeNames.GameplayCharge || entry.EntryType == LedgerEntryTypeNames.Refund))
            .Select(entry => new { entry.LedgerEntryId, entry.EntryType, entry.ReversesLedgerEntryId, entry.AmountMinorUnits, entry.CurrencyCode })
            .ToListAsync(cancellationToken);
        var charges = entries.Where(entry => entry.EntryType == LedgerEntryTypeNames.GameplayCharge).ToList();
        var chargeIds = charges.Select(entry => entry.LedgerEntryId).ToHashSet();
        var paid = charges.Sum(entry => Math.Abs(entry.AmountMinorUnits))
            - entries
                .Where(entry => entry.EntryType == LedgerEntryTypeNames.Refund
                    && entry.ReversesLedgerEntryId is { } reversed && chargeIds.Contains(reversed))
                .Sum(entry => Math.Abs(entry.AmountMinorUnits));
        if (paid <= 0)
        {
            return;
        }

        // Чек визита показывает игру и бар вместе, как у расчёта: бар, оплаченный отдельно, входит в итог,
        // иначе история визита вычтет его из игры.
        var paidBar = await dbContext.PosSales
            .Where(sale => sale.SessionId == session.SessionId && sale.State == PosSaleStateNames.Paid)
            .SumAsync(sale => (long?)sale.TotalMinorUnits, cancellationToken) ?? 0;

        dbContext.Receipts.Add(new ReceiptEntity
        {
            ReceiptId = Guid.NewGuid(),
            OrganizationId = session.OrganizationId,
            BranchId = session.BranchId,
            SessionId = session.SessionId,
            ReceiptNumber = await new ReceiptNumberGenerator(dbContext).GenerateAsync(
                session.OrganizationId, session.BranchId, ReceiptType, nowUtc, cancellationToken),
            ReceiptType = ReceiptType,
            CurrencyCode = charges[0].CurrencyCode,
            TotalMinorUnits = paid + paidBar,
            Locale = await dbContext.Branches
                .Where(branch => branch.BranchId == session.BranchId)
                .Select(branch => branch.PreferredLocale)
                .FirstOrDefaultAsync(cancellationToken) ?? "ru",
            CreatedAtUtc = nowUtc
        });
    }
}
