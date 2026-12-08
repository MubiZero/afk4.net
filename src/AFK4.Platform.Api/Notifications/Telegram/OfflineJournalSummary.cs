using AFK4.Shared.Contracts.Billing;
using AFK4.Shared.Contracts.Sessions;

namespace AFK4.Platform.Api.Notifications.Telegram;

/// <summary>
/// Итог одной отправки офлайн-журнала для сообщения владельцу. Считается только по записям, на которые сервер ответил
/// «принято» или «отклонено»: дубли уже были в прошлой отправке.
/// </summary>
public sealed record OfflineJournalSummary(
    string FirstRecordId,
    DateTimeOffset FromUtc,
    DateTimeOffset ToUtc,
    int Sessions,
    int Extensions,
    int Sales,
    long CashMinorUnits,
    int Rejected,
    long RejectedMinorUnits,
    string CurrencyCode)
{
    /// <returns>null, если все записи оказались дублями: сообщать не о чем.</returns>
    public static OfflineJournalSummary? From(IReadOnlyList<OfflineJournalRecordDto> records, IReadOnlyList<OfflineJournalRecordResultDto> results)
    {
        var fresh = records
            .Join(results.Where(result => result.Status != OfflineJournalStatusNames.Duplicate), record => record.Id, result => result.Id,
                (record, result) => (record, rejected: result.Status == OfflineJournalStatusNames.Rejected))
            .ToList();
        if (fresh.Count == 0)
        {
            return null;
        }

        // Деньги несут посадка, продление и продажа; у остальных видов записей сумма — ящик или размен смены.
        bool Takes(OfflineJournalRecordDto record) =>
            record.Kind is OfflineJournalKindNames.SessionStarted or OfflineJournalKindNames.SessionExtended or OfflineJournalKindNames.Sale;
        var applied = fresh.Where(item => !item.rejected).Select(item => item.record).ToList();
        var currency = fresh.Select(item => item.record.CurrencyCode).FirstOrDefault(code => !string.IsNullOrWhiteSpace(code));
        return new OfflineJournalSummary(
            fresh[0].record.Id,
            fresh.Min(item => item.record.OccurredAtUtc),
            fresh.Max(item => item.record.OccurredAtUtc),
            applied.Count(record => record.Kind == OfflineJournalKindNames.SessionStarted),
            applied.Count(record => record.Kind == OfflineJournalKindNames.SessionExtended),
            applied.Count(record => record.Kind == OfflineJournalKindNames.Sale),
            applied.Where(Takes).Sum(record => record.ChargeMinorUnits),
            fresh.Count(item => item.rejected),
            fresh.Where(item => item.rejected && Takes(item.record)).Sum(item => item.record.ChargeMinorUnits),
            currency is null ? CurrencyCodes.Default : CurrencyCodes.Normalize(currency));
    }
}
