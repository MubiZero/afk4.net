using System.Globalization;
using System.Text;
using AFK4.Shared.Contracts.Billing;
using AFK4.Shared.Contracts.Reports;
using AFK4.Shared.Contracts.Shifts;

namespace AFK4.Platform.Api.Reports;

/// <summary>
/// CSV отчётов для владельца: заголовки на его языке, суммы в сомони, время филиала, имена вместо
/// идентификаторов — так же, как выгрузка «Склад → Журнал» в Панели.
/// </summary>
public static class ReportCsvExporter
{
    private const string NewLine = "\r\n";

    public static string ExportShiftReport(ShiftReportResultDto report, ReportCsvContext text)
    {
        var builder = Header(text,
            "op.cash.report.opened", "op.cash.report.closed", "op.reports.csv.openedBy", "op.reports.csv.closedBy", "common.status",
            "op.cash.shift.starting", "op.reports.csv.cashMovements", "op.cash.report.cashSales", "op.cash.report.gameCash", "op.reports.revenue.refunds",
            "op.reports.csv.balanceCash", "op.reports.col.expectedCash", "op.reports.col.countedCash", "common.difference",
            "op.cash.report.signedBy", "op.cash.close.signOffReasonLabel", "common.currency");

        foreach (var row in report.Rows)
        {
            AppendLine(builder,
                text.Time(row.OpenedAtUtc),
                text.Time(row.ClosedAtUtc),
                text.Staff(row.OpenedByStaffUserId),
                text.Staff(row.ClosedByStaffUserId),
                ShiftState(row.State, text),
                text.Money(row.StartingCash.MinorUnits),
                text.Money(row.CashMovementsTotal.MinorUnits),
                text.Money(row.PosCashPaymentsTotal.MinorUnits - (row.GameCashTotal?.MinorUnits ?? 0)),
                text.Money(row.GameCashTotal?.MinorUnits ?? 0),
                text.Money(row.PosRefundsTotal.MinorUnits),
                text.Money(row.BillingCashImpactTotal.MinorUnits),
                text.Money(row.ExpectedCash.MinorUnits),
                text.Money(row.CountedCash?.MinorUnits),
                text.Money(row.Difference?.MinorUnits),
                Signer(row, text),
                text.SignOffReason(row.SignOffReason),
                row.ExpectedCash.CurrencyCode);
        }

        return builder.ToString();
    }

    public static string ExportSalesReport(SalesReportResultDto report, ReportCsvContext text)
    {
        var builder = Header(text,
            "op.reports.csv.createdAt", "op.reports.csv.paidAt", "op.reports.csv.refundedAt", "common.staff", "common.status",
            "op.stock.journal.csv.sum", "op.reports.csv.paid", "op.reports.csv.refunded", "op.reports.csv.lines",
            "op.stock.journal.csv.qty", "op.reports.csv.cost", "common.currency");

        foreach (var row in report.Rows)
        {
            AppendLine(builder,
                text.Time(row.CreatedAtUtc),
                text.Time(row.PaidAtUtc),
                text.Time(row.RefundedAtUtc),
                text.Staff(row.CreatedByStaffUserId),
                text.T($"op.reports.csv.saleState.{row.State}"),
                text.Money(row.Total.MinorUnits),
                text.Money(row.PaidAmount.MinorUnits),
                text.Money(row.RefundAmount.MinorUnits),
                row.LineCount,
                row.ItemQuantity,
                text.Money(row.NetCostOfGoods.MinorUnits),
                row.Total.CurrencyCode);
        }

        return builder.ToString();
    }

    public static string ExportGameplayTimeReport(GameplayTimeReportResultDto report, ReportCsvContext text)
    {
        var builder = Header(text,
            "common.seat", "op.reports.gameplay.col.player", "op.reports.gameplay.col.started", "op.reports.csv.endedAt",
            "op.reports.gameplay.col.duration", "op.reports.gameplay.fromPackages", "op.reports.gameplay.bonus",
            "op.reports.gameplay.col.revenue", "common.staff", "common.currency");

        foreach (var row in report.Rows)
        {
            AppendLine(builder,
                text.Seat(row.SeatId),
                row.PlayerName ?? text.T("op.reports.gameplay.player.guest"),
                text.Time(row.StartedAtUtc),
                row.EndedAtUtc is null ? text.T("op.reports.gameplay.ongoing") : text.Time(row.EndedAtUtc),
                text.Hours(row.DurationSeconds),
                text.Hours(row.PackageSeconds),
                text.Hours(row.BonusSeconds),
                text.Money(row.GameplayRevenue.MinorUnits),
                text.Staff(row.CreatedByStaffUserId),
                row.GameplayRevenue.CurrencyCode);
        }

        // Итог отчёта шире строк сессий: пакеты и удержания за неявку к сессии не привязаны. Без этой
        // строки сумма колонки не сходилась с «Выручкой за игру» на экране.
        var outsideSessions = report.GameplayRevenueTotal.MinorUnits - report.Rows.Sum(row => row.GameplayRevenue.MinorUnits);
        if (outsideSessions != 0 && report.Rows.Count == report.TotalRows)
        {
            AppendLine(builder,
                text.T("op.reports.gameplay.outsideSessions"), "", "", "", "", "", "",
                text.Money(outsideSessions), "", report.GameplayRevenueTotal.CurrencyCode);
        }

        return builder.ToString();
    }

    public static string ExportCashOperationReport(CashOperationReportResultDto report, ReportCsvContext text)
    {
        var builder = Header(text,
            "op.stock.journal.csv.dateTime", "common.staff", "common.action", "common.reason", "op.stock.journal.csv.sum", "common.currency");

        foreach (var row in report.Rows)
        {
            AppendLine(builder,
                text.Time(row.CreatedAtUtc),
                text.Staff(row.CreatedByStaffUserId),
                text.CashOperation(row.SourceType, row.OperationType),
                text.CashReason(row.Reason),
                text.Money(row.CashImpact.MinorUnits),
                row.CashImpact.CurrencyCode);
        }

        return builder.ToString();
    }

    public static string ExportOperatorActionReport(OperatorActionReportResultDto report, ReportCsvContext text)
    {
        var builder = Header(text,
            "op.reports.actions.col.staff", "common.action", "op.reports.actions.col.outcome", "op.reports.actions.col.count",
            "op.reports.csv.firstAt", "op.reports.actions.col.last");

        foreach (var row in report.Rows)
        {
            AppendLine(builder,
                row.ActorStaffUserId is null ? text.T("common.system") : text.Staff(row.ActorStaffUserId),
                text.AuditAction(row.Action),
                text.T($"op.reports.actions.outcome.{row.Outcome.ToLowerInvariant()}"),
                row.Count,
                text.Time(row.FirstAtUtc),
                text.Time(row.LastAtUtc));
        }

        return builder.ToString();
    }

    /// <summary>«Смены и касса» рабочего места: смены периода и все их кассовые операции.</summary>
    public static string Export(OrganizationAdminShiftCashReportDto report, ReportCsvContext text)
    {
        var builder = Header(text,
            "op.reports.csv.section", "op.stock.journal.csv.dateTime", "op.cash.report.closed", "common.staff", "common.action",
            "common.reason", "op.stock.journal.csv.sum", "op.reports.col.expectedCash", "op.reports.col.countedCash",
            "common.difference", "op.reports.csv.closedBy", "op.cash.report.signedBy", "op.cash.close.signOffReasonLabel", "common.currency");

        foreach (var shift in report.Shifts)
        {
            AppendLine(builder,
                text.T("op.reports.csv.shift"),
                text.Time(shift.OpenedAtUtc),
                text.Time(shift.ClosedAtUtc),
                text.Staff(shift.OpenedByStaffUserId),
                ShiftState(shift.State, text),
                string.Empty,
                string.Empty,
                text.Money(shift.ExpectedCash.MinorUnits),
                text.Money(shift.CountedCash?.MinorUnits),
                text.Money(shift.Difference?.MinorUnits),
                text.Staff(shift.ClosedByStaffUserId),
                Signer(shift, text),
                text.SignOffReason(shift.SignOffReason),
                shift.ExpectedCash.CurrencyCode);
        }

        foreach (var operation in report.CashOperations)
        {
            AppendLine(builder,
                text.T("op.reports.csv.cashOperation"),
                text.Time(operation.CreatedAtUtc),
                string.Empty,
                text.Staff(operation.CreatedByStaffUserId),
                text.CashOperation(operation.SourceType, operation.OperationType),
                text.CashReason(operation.Reason),
                text.Money(operation.CashImpact.MinorUnits),
                string.Empty,
                string.Empty,
                string.Empty,
                string.Empty,
                string.Empty,
                string.Empty,
                operation.CashImpact.CurrencyCode);
        }

        return builder.ToString();
    }

    /// <summary>«Выручка» рабочего места: всё, что видно на экране.</summary>
    public static string Export(OrganizationAdminRevenueReportDto report, ReportCsvContext text)
    {
        var builder = Header(text,
            "op.reports.csv.section", "op.reports.csv.item", "op.stock.journal.csv.sum", "common.currency",
            "op.reports.csv.from", "op.reports.csv.to");
        var (from, to) = (report.Period.FromDate, report.Period.ToDate);
        var (previousFrom, previousTo) = OrganizationAdminReportPeriod.PreviousOf(from, to);

        void Line(string section, string item, MoneyDto money, DateOnly start, DateOnly end) => AppendLine(builder,
            section, item, text.Money(money.MinorUnits), money.CurrencyCode, Day(start), Day(end));

        var total = text.T("common.total");
        Line(total, text.T("op.reports.csv.gross"), report.GrossRevenue, from, to);
        Line(total, text.T("op.reports.revenue.refunds"), report.Refunds, from, to);
        Line(total, text.T("op.reports.revenue.total"), report.NetRevenue, from, to);
        foreach (var source in report.Sources)
        {
            var name = source.Source switch
            {
                "gameplay" => text.T("op.reports.gameplay.revenue"),
                "tournaments" => text.T("op.reports.revenue.tournaments"),
                _ => text.T("op.reports.revenue.pos")
            };
            Line(text.T("op.reports.csv.source"), name, source.Revenue, from, to);
        }

        var comparison = text.T("op.reports.revenue.comparison");
        Line(comparison, text.T("op.reports.revenue.total"), report.Comparison.PreviousNetRevenue, previousFrom, previousTo);
        Line(comparison, text.T("common.difference"), report.NetRevenue with { MinorUnits = report.Comparison.DifferenceMinorUnits }, from, to);
        foreach (var method in report.PaymentMethods)
        {
            Line(text.T("op.reports.revenue.paymentMethods"), text.PaymentMethod(method.Key), method.Revenue, from, to);
        }

        foreach (var staff in report.Operators)
        {
            var name = Guid.TryParse(staff.Key, out var id) && text.Staff(id) is { Length: > 0 } known ? known : staff.Label;
            Line(text.T("op.reports.revenue.operators"), name, staff.Revenue, from, to);
        }

        return builder.ToString();
    }

    private static string Signer(ShiftReportRowDto row, ReportCsvContext text) =>
        row.SignOffStaffUserId is not { } signer
            ? string.Empty
            : signer == row.ClosedByStaffUserId
                ? $"{text.Staff(signer)} ({text.T("op.cash.report.signedSelf")})"
                : text.Staff(signer);

    private static string ShiftState(string state, ReportCsvContext text) =>
        text.T(state == ShiftStateNames.Open ? "op.reports.shifts.open" : "op.cash.report.closed");

    private static string Day(DateOnly day) => day.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture);

    private static StringBuilder Header(ReportCsvContext text, params string[] keys)
    {
        var builder = new StringBuilder();
        AppendLine(builder, keys.Select(key => (object?)text.T(key)).ToArray());
        return builder;
    }

    private static void AppendLine(StringBuilder builder, params object?[] values)
    {
        for (var index = 0; index < values.Length; index++)
        {
            if (index > 0)
            {
                builder.Append(',');
            }

            builder.Append(Escape(Convert.ToString(values[index], CultureInfo.InvariantCulture) ?? string.Empty));
        }

        builder.Append(NewLine);
    }

    private static string Escape(string value)
    {
        // Имя или комментарий, начатые с =, @ или похожие на формулу, Excel выполнил бы.
        if (value.Length > 1 && value[0] is '=' or '@' or '+' or '-' && !decimal.TryParse(value, NumberStyles.Number, CultureInfo.InvariantCulture, out _))
        {
            value = "'" + value;
        }

        if (!value.Contains(',') &&
            !value.Contains('"') &&
            !value.Contains('\r') &&
            !value.Contains('\n'))
        {
            return value;
        }

        return $"\"{value.Replace("\"", "\"\"", StringComparison.Ordinal)}\"";
    }
}
