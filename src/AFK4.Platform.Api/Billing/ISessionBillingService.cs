namespace AFK4.Platform.Api.Billing;

public sealed record SessionBillingValidationResult(
    bool Succeeded,
    string? Error,
    string TariffRuleVersionId,
    Guid? TariffVersionId,
    int BillableSeconds,
    long AmountMinorUnits,
    string CurrencyCode,
    // Машинное имя отказа, когда причину нужно назвать человеку на его языке; у фразы в Error
    // языка нет. Пусто у отказов, которым имя ещё не дали.
    string? Code = null);

public interface ISessionBillingService
{
    Task<SessionBillingValidationResult> ValidateStartAsync(
        Guid organizationId,
        Guid branchId,
        Guid? playerAccountId,
        string billingMode,
        Guid? tariffVersionId,
        Guid? playerPackageId,
        int durationMinutes,
        CancellationToken cancellationToken);

    Task<SessionBillingValidationResult> ValidateExtendAsync(
        Guid organizationId,
        Guid branchId,
        Guid? playerAccountId,
        string billingMode,
        Guid? tariffVersionId,
        Guid? playerPackageId,
        int additionalMinutes,
        CancellationToken cancellationToken);

    /// <summary>
    /// Продление с нынешним концом сессии: добавленные минуты встают после него, и по этому отрезку
    /// проверяются часы пакета (<see cref="PackageHours"/>). Подделкам биллинга часы не нужны, поэтому
    /// по умолчанию — проверка без конца сессии.
    /// </summary>
    Task<SessionBillingValidationResult> ValidateExtendAsync(
        Guid organizationId,
        Guid branchId,
        Guid? playerAccountId,
        string billingMode,
        Guid? tariffVersionId,
        Guid? playerPackageId,
        int additionalMinutes,
        DateTimeOffset? currentEndUtc,
        CancellationToken cancellationToken) =>
        ValidateExtendAsync(
            organizationId,
            branchId,
            playerAccountId,
            billingMode,
            tariffVersionId,
            playerPackageId,
            additionalMinutes,
            cancellationToken);

    Task AppendStartLedgerEntriesAsync(
        Guid sessionId,
        Guid actorStaffUserId,
        SessionBillingValidationResult validation,
        Guid? playerAccountId,
        Guid? playerPackageId,
        string billingMode,
        DateTimeOffset now,
        CancellationToken cancellationToken);

    Task AppendExtendLedgerEntriesAsync(
        Guid sessionId,
        Guid actorStaffUserId,
        SessionBillingValidationResult validation,
        Guid? playerAccountId,
        Guid? playerPackageId,
        string billingMode,
        DateTimeOffset now,
        CancellationToken cancellationToken);

    /// <summary>
    /// Наличные гостя, взятые без интернета: те же строки, что при посадке онлайн, со временем и сменой
    /// из журнала кассы. По умолчанию не поддержано — тестовым подделкам биллинга оно не нужно.
    /// </summary>
    void AppendOfflineGuestCashCharge(
        Data.SessionEntity session, Guid actorStaffUserId, long amountMinorUnits, string currencyCode, Guid shiftId, DateTimeOffset occurredAtUtc) =>
        throw new NotSupportedException();

    /// <summary>
    /// Compute the time charge for an open-tab postpaid session at checkout from
    /// the elapsed time (<c>StartedAtUtc → now</c>) and the session's tariff. A
    /// guest/unbilled session yields a zero charge.
    /// </summary>
    Task<SessionBillingValidationResult> ComputeCheckoutChargeAsync(
        Guid sessionId,
        DateTimeOffset now,
        CancellationToken cancellationToken);

    /// <summary>
    /// Anti-fraud §5.4: the would-be charge for a comp (free) session at the standard
    /// tariff for a fixed duration. Pure valuation — no wallet/shift checks and no
    /// ledger effect; a comp never bills. Used to gate and surface the comp value.
    /// </summary>
    Task<SessionBillingValidationResult> ComputeCompValueAsync(
        Guid organizationId,
        Guid branchId,
        Guid tariffVersionId,
        int durationMinutes,
        CancellationToken cancellationToken);

    /// <summary>
    /// Write the deferred time-charge ledger entry for an open-tab postpaid
    /// session at checkout. A zero charge writes nothing. Без игрока (открытый счёт гостя) пишется
    /// одна запись выручки за игру: долга у гостя не бывает, деньги он отдаёт тут же на кассе.
    /// </summary>
    Task AppendCheckoutLedgerEntriesAsync(
        Guid sessionId,
        Guid actorStaffUserId,
        SessionBillingValidationResult validation,
        Guid? playerAccountId,
        DateTimeOffset now,
        CancellationToken cancellationToken);
}
