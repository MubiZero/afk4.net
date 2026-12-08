using AFK4.Platform.Api.Data;
using AFK4.Shared.Contracts.Billing;
using Microsoft.EntityFrameworkCore;

namespace AFK4.Platform.Api.Billing;

public enum LedgerCurrencyConflict
{
    None,

    /// <summary>В журнале игрока уже лежат записи в разных валютах.</summary>
    MultipleCurrencies,

    /// <summary>Запрошена не та валюта, в которой журнал уже ведётся.</summary>
    RequestedMismatch,
}

/// <param name="CurrencyCode">Валюта журнала (заглавными), а если записей нет, запрошенная.</param>
public sealed record LedgerCurrencyResolution(LedgerCurrencyConflict Conflict, string CurrencyCode)
{
    /// <summary>Фраза отказа для ответа клиенту; null, если писать можно.</summary>
    public string? Error => Conflict switch
    {
        LedgerCurrencyConflict.MultipleCurrencies => "Player ledger contains multiple currencies.",
        LedgerCurrencyConflict.RequestedMismatch => "Requested currency must match the player ledger currency.",
        _ => null,
    };
}

/// <summary>
/// Единственное место, где решается, в какой валюте ведётся журнал игрока: у игрока она одна, и
/// запись в другой валюте не пишут. Разные сервисы раньше разбирали это каждый по-своему.
/// </summary>
public static class PlayerLedgerCurrency
{
    /// <summary>
    /// Валюта, в которой журнал игрока уже ведётся; null, если проводок ещё нет. Разные валюты в
    /// одном журнале это испорченные данные: показывать по ним баланс нельзя, а выбирать нечем.
    /// </summary>
    public static async Task<string?> OfAsync(
        PlatformDbContext dbContext, Guid playerAccountId, CancellationToken cancellationToken)
    {
        var currencies = await DistinctAsync(
            dbContext.LedgerEntries.Where(entry => entry.PlayerAccountId == playerAccountId),
            cancellationToken);
        if (currencies.Count > 1)
        {
            throw new InvalidOperationException(
                $"Ledger entries of player account '{playerAccountId}' contain multiple currencies.");
        }

        return currencies.SingleOrDefault();
    }

    /// <summary>
    /// Можно ли писать в журнал в <paramref name="requestedCurrencyCode"/>. <paramref name="entries"/>
    /// это проводки, по которым сверяют: весь журнал игрока или его кошелёк в одном филиале.
    /// </summary>
    public static async Task<LedgerCurrencyResolution> ResolveForWriteAsync(
        IQueryable<LedgerEntryEntity> entries, string requestedCurrencyCode, CancellationToken cancellationToken)
    {
        var requested = CurrencyCodes.Normalize(requestedCurrencyCode);
        var currencies = await DistinctAsync(entries, cancellationToken);

        if (currencies.Count > 1)
        {
            return new LedgerCurrencyResolution(LedgerCurrencyConflict.MultipleCurrencies, requested);
        }

        var existing = currencies.SingleOrDefault();
        if (existing is not null && existing != requested)
        {
            return new LedgerCurrencyResolution(LedgerCurrencyConflict.RequestedMismatch, existing);
        }

        return new LedgerCurrencyResolution(LedgerCurrencyConflict.None, existing ?? requested);
    }

    private static async Task<List<string>> DistinctAsync(
        IQueryable<LedgerEntryEntity> entries, CancellationToken cancellationToken)
    {
        var raw = await entries.AsNoTracking().Select(entry => entry.CurrencyCode).ToListAsync(cancellationToken);
        return raw.Select(CurrencyCodes.Normalize).Distinct().ToList();
    }
}
