using System.Globalization;
using System.Text.RegularExpressions;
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
public sealed partial class ReportCsvContext(
    string locale,
    TimeZoneInfo timeZone,
    IReadOnlyDictionary<Guid, string> staffNames,
    IReadOnlyDictionary<Guid, string> seatNames)
{
    private static readonly IReadOnlyDictionary<string, IReadOnlyDictionary<string, string>> Catalogs =
        LocalizationService.ReadEmbeddedCatalogs();

    // Подписи действий — тот же словарь, что читает Панель (packages/i18n/src/auditActionLabels.ts).
    private static readonly IReadOnlyDictionary<string, string> AuditActionKeys = ReadAuditActionKeys();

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

    // Незнакомый код — хотя бы его группа, как auditActionLabel в Панели.
    public string AuditAction(string action)
    {
        if (AuditActionKeys.TryGetValue(action, out var key))
        {
            return T(key);
        }

        bool Has(string part) => action.Contains(part, StringComparison.OrdinalIgnoreCase);
        return T(Has("pos") ? "op.helper.audit.opPos"
            : Has("session") ? "op.helper.audit.opSession"
            : Has("reservation") ? "op.helper.audit.opReservation"
            : Has("device") ? "op.helper.audit.opDevice"
            : Has("shift") ? "op.helper.audit.opShift"
            : Has("identity") || Has("staff") ? "op.helper.audit.opStaff"
            : Has("update") ? "op.helper.audit.opUpdate"
            : "op.helper.audit.opPlatform");
    }

    private static IReadOnlyDictionary<string, string> ReadAuditActionKeys()
    {
        using var stream = typeof(ReportCsvContext).Assembly.GetManifestResourceStream("AFK4.Platform.Api.auditActionLabels.ts")
            ?? throw new InvalidOperationException("Embedded audit action labels were not found.");
        using var reader = new StreamReader(stream);
        return AuditActionLine().Matches(reader.ReadToEnd())
            .ToDictionary(match => match.Groups[1].Value, match => match.Groups[2].Value, StringComparer.OrdinalIgnoreCase);
    }

    [GeneratedRegex(@"^\s*'([^']+)':\s*'([^']+)',", RegexOptions.Multiline)]
    private static partial Regex AuditActionLine();
}
