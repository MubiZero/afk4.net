using System.Globalization;
using AFK4.Localization;
using AFK4.Platform.Api.Data;
using AFK4.Platform.Api.Platform.Analytics;
using AFK4.Shared.Contracts.Payments;
using AFK4.Shared.Contracts.Shifts;
using Microsoft.EntityFrameworkCore;

namespace AFK4.Platform.Api.Reports;

/// <summary>
/// Всё, чтобы файл отчёта читал человек: язык из общего каталога, время филиала, имена вместо
/// идентификаторов.
/// </summary>
public sealed class ReportCsvContext(
    string locale,
    TimeZoneInfo timeZone,
    IReadOnlyDictionary<Guid, string> staffNames,
    IReadOnlyDictionary<Guid, string> seatNames)
{
    private static readonly IReadOnlyDictionary<string, IReadOnlyDictionary<string, string>> Catalogs =
        LocalizationService.ReadEmbeddedCatalogs();

    private const string AuditActionPrefix = "audit.action.";

    // Подписи действий лежат в общем словаре под audit.action.<код>, оттуда же их берёт Панель.
    private static readonly IReadOnlyDictionary<string, string> AuditActionKeys = Catalogs[Locales.Default].Keys
        .Where(key => key.StartsWith(AuditActionPrefix, StringComparison.Ordinal))
        .ToDictionary(key => key[AuditActionPrefix.Length..], key => key, StringComparer.OrdinalIgnoreCase);

    // Прежние написания тех же действий: они остались в старых записях журнала
    // (LEGACY_ACTION_CODES в packages/i18n/src/auditActionLabels.ts).
    private static readonly IReadOnlyDictionary<string, string> LegacyAuditActions =
        new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase)
        {
            ["pos.sale.create"] = "pos.sales.create",
            ["pos.sale.refund"] = "pos.sales.refund",
            ["pos.sale.void"] = "pos.sales.void",
            ["session.start"] = "sessions.start",
            ["session.extend"] = "sessions.extend",
            ["session.end"] = "sessions.end",
            ["identity.staff.create"] = "identity.staff.invite.create"
        };

    public static async Task<ReportCsvContext> LoadAsync(
        PlatformDbContext dbContext, Guid organizationId, Guid branchId, string? locale, CancellationToken cancellationToken)
    {
        var branch = await dbContext.Branches.AsNoTracking()
            .Where(row => row.OrganizationId == organizationId && row.BranchId == branchId)
            .Select(row => new { row.PreferredTimeZone, row.PreferredLocale })
            .SingleOrDefaultAsync(cancellationToken);
        var staff = await dbContext.StaffUsers.AsNoTracking()
            .Where(row => row.OrganizationId == organizationId)
            .ToDictionaryAsync(row => row.StaffUserId, row => row.DisplayName, cancellationToken);
        var seats = await dbContext.Seats.AsNoTracking()
            .Where(row => row.OrganizationId == organizationId && row.BranchId == branchId)
            .ToDictionaryAsync(row => row.SeatId, row => row.Name, cancellationToken);
        return new ReportCsvContext(
            Locales.Clamp(locale ?? branch?.PreferredLocale),
            BranchLocalTime.ResolveZone(branch?.PreferredTimeZone ?? "Asia/Dushanbe"),
            staff,
            seats);
    }

    public string T(string key) =>
        Catalogs[locale].TryGetValue(key, out var text) ? text
        : Catalogs[Locales.Default].TryGetValue(key, out var fallback) ? fallback
        : key;

    public string Money(long? minorUnits) =>
        minorUnits is { } value ? (value / 100m).ToString("0.00", CultureInfo.InvariantCulture) : string.Empty;

    public string Time(DateTimeOffset? at) =>
        at is { } value
            ? TimeZoneInfo.ConvertTime(value, timeZone).ToString("yyyy-MM-dd HH:mm", CultureInfo.InvariantCulture)
            : string.Empty;

    public string Hours(long seconds) => (seconds / 3600m).ToString("0.##", CultureInfo.InvariantCulture);

    public string Staff(Guid? staffUserId)
    {
        if (staffUserId is not { } id)
        {
            return string.Empty;
        }

        if (id == SystemActorIds.PlayerShop) return T("op.reports.actor.playerShop");
        if (id == SystemActorIds.PlayerSelfService) return T("op.reports.actor.playerApp");
        if (id == SystemActorIds.AutoProtection) return T("op.reports.actor.autoProtection");
        return staffNames.TryGetValue(id, out var name) ? name : string.Empty;
    }

    public string Seat(Guid seatId) => seatNames.TryGetValue(seatId, out var name) ? name : string.Empty;

    public string PaymentMethod(string method) => method switch
    {
        PaymentMethodNames.Cash => T("op.checkout.method.cash"),
        PaymentMethodNames.CardManual => T("op.checkout.method.card"),
        PaymentMethodNames.Wallet => T("op.checkout.method.wallet"),
        "mixed" => T("op.reports.revenue.mixedPayment"),
        _ => method
    };

    public string CashOperation(string sourceType, string operationType) => (sourceType, operationType) switch
    {
        (_, CashMovementTypeNames.CashIn) => T("op.helper.billing.cashOp.cashIn"),
        (_, CashMovementTypeNames.CashOut) => T("op.helper.billing.cashOp.cashOut"),
        ("pos_payment", "payment") => T("op.reports.cashOp.payment"),
        ("pos_payment", "refund") => T("op.helper.billing.cashOp.refund"),
        _ => T($"ledger.type.{operationType}")
    };

    // Служебная причина смены, сданной без связи, читается словами.
    public string SignOffReason(string? reason) =>
        reason == ShiftSignOffReasonNames.OfflineUnsigned ? T("op.cash.report.offlineUnsigned") : reason ?? string.Empty;

    // То же правило, что cashReasonLabel в Панели: служебные записи читаются словами.
    public string CashReason(string reason)
    {
        var tipPayout = CashMovementReasonNames.TipPayout + ":";
        return reason switch
        {
            _ when reason.StartsWith(tipPayout, StringComparison.Ordinal) =>
                T("op.cash.reason.tipPayout").Replace("{name}", reason[tipPayout.Length..], StringComparison.Ordinal),
            CashMovementReasonNames.GuestGameplayCash => T("op.cash.reason.guestGameplayCash"),
            CashMovementReasonNames.SessionCheckout => T("op.cash.reason.sessionCheckout"),
            _ => reason
        };
    }

    // Незнакомый код пишется как есть, как и в Панели: выдуманная подпись выглядела бы ответом.
    public string AuditAction(string action) =>
        AuditActionKeys.TryGetValue(LegacyAuditActions.GetValueOrDefault(action, action), out var key) ? T(key) : action;
}
