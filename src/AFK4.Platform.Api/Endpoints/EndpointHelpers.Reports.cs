using System.Text;
using AFK4.Platform.Api.Audit;
using AFK4.Platform.Api.Data;
using AFK4.Platform.Api.Identity;
using AFK4.Platform.Api.Reports;
using AFK4.Shared.Contracts.Identity;
using AFK4.Shared.Contracts.Reports;
using Microsoft.EntityFrameworkCore;

namespace AFK4.Platform.Api.Endpoints;

internal static partial class EndpointHelpers
{
    /// <summary>
    /// Отчёт филиала в JSON: право на отчёты в филиале, отказ и просмотр — в журнал. Пять отчётов
    /// делали это пятью одинаковыми копиями; выгрузка в CSV уже жила так — через соседний помощник.
    /// </summary>
    public static async Task<IResult> GetReportAsync<TReport>(
        Guid branchId,
        StaffAuthorizationService authorizationService,
        IAuditRecordWriter auditRecordWriter,
        IReportService reportService,
        string auditAction,
        string targetId,
        ReportSearchQuery query,
        Func<IReportService, Guid, Guid, ReportSearchQuery, CancellationToken, Task<TReport>> loadReportAsync,
        Func<TReport, object> succeededDetails,
        CancellationToken cancellationToken)
    {
        var authorization = await authorizationService.RequireBranchPermissionAsync(
            branchId,
            OrganizationPermissionNames.ViewReports,
            cancellationToken);

        if (authorization.TryDeny(out var denial))
        {
            if (authorization.IsAuthenticated)
            {
                await WriteAuditAsync(
                    auditRecordWriter,
                    authorization.StaffContext!.OrganizationId,
                    branchId,
                    authorization.StaffContext.StaffUserId,
                    auditAction,
                    "Report",
                    targetId,
                    AuditOutcome.Denied,
                    new { authorization.DenialReason },
                    cancellationToken);
            }

            return denial;
        }

        var result = await loadReportAsync(
            reportService,
            authorization.StaffContext!.OrganizationId,
            branchId,
            query,
            cancellationToken);

        await WriteAuditAsync(
            auditRecordWriter,
            authorization.StaffContext.OrganizationId,
            branchId,
            authorization.StaffContext.StaffUserId,
            auditAction,
            "Report",
            targetId,
            AuditOutcome.Succeeded,
            succeededDetails(result),
            cancellationToken);

        return Results.Ok(result);
    }

    public static async Task<IResult> ExportReportCsvAsync<TReport>(
        Guid branchId,
        DateTimeOffset? fromUtc,
        DateTimeOffset? toUtc,
        int? limit,
        StaffAuthorizationService authorizationService,
        IAuditRecordWriter auditRecordWriter,
        IReportService reportService,
        string auditAction,
        string targetId,
        string fileName,
        Func<IReportService, Guid, Guid, ReportSearchQuery, CancellationToken, Task<TReport>> loadReportAsync,
        Func<TReport, ReportCsvContext, string> exportCsv,
        PlatformDbContext dbContext,
        string? locale,
        CancellationToken cancellationToken,
        Guid? actorStaffUserId = null,
        long? minAmountMinorUnits = null,
        long? maxAmountMinorUnits = null)
    {
        var authorization = await authorizationService.RequireBranchPermissionAsync(
            branchId,
            OrganizationPermissionNames.ViewReports,
            cancellationToken);

        if (authorization.TryDeny(out var denial))
        {
            if (authorization.IsAuthenticated)
            {
                await WriteAuditAsync(
                    auditRecordWriter,
                    authorization.StaffContext!.OrganizationId,
                    branchId,
                    authorization.StaffContext.StaffUserId,
                    auditAction,
                    "Report",
                    targetId,
                    AuditOutcome.Denied,
                    new { Format = "csv", authorization.DenialReason },
                    cancellationToken);
            }

            return denial;
        }

        // Выгрузка — весь период целиком: страничный предел экрана к файлу не относится.
        var query = new ReportSearchQuery(fromUtc, toUtc, limit, actorStaffUserId, minAmountMinorUnits, maxAmountMinorUnits, All: true);
        var result = await loadReportAsync(
            reportService,
            authorization.StaffContext!.OrganizationId,
            branchId,
            query,
            cancellationToken);
        var csv = exportCsv(result, await ReportCsvContext.LoadAsync(
            dbContext, authorization.StaffContext.OrganizationId, branchId, locale, cancellationToken));

        await WriteAuditAsync(
            auditRecordWriter,
            authorization.StaffContext.OrganizationId,
            branchId,
            authorization.StaffContext.StaffUserId,
            auditAction,
            "Report",
            targetId,
            AuditOutcome.Succeeded,
            new
            {
                Format = "csv",
                Count = GetReportRowCount(result),
                fromUtc,
                toUtc
            },
            cancellationToken);

        return Results.File(
            Encoding.UTF8.GetBytes(csv),
            "text/csv; charset=utf-8",
            fileDownloadName: fileName);
    }

    /// <summary>
    /// Период датами → границы суток по поясу филиала. Без дат — null: вызывающий берёт мгновения.
    /// Пояс берётся только в своей организации; чужой филиал отсеет проверка прав дальше.
    /// </summary>
    public static async Task<(DateTimeOffset FromUtc, DateTimeOffset ToUtc)?> ResolveBranchDaysAsync(
        PlatformDbContext dbContext,
        StaffAuthorizationService authorizationService,
        Guid branchId,
        DateOnly? fromDate,
        DateOnly? toDate,
        CancellationToken cancellationToken)
    {
        if (fromDate is null && toDate is null)
        {
            return null;
        }

        var authorization = await authorizationService.RequireBranchPermissionAsync(
            branchId, OrganizationPermissionNames.ViewReports, cancellationToken);
        if (authorization.TryDeny(out _))
        {
            return null;
        }

        var organizationId = authorization.StaffContext!.OrganizationId;
        var timeZone = await dbContext.Branches.AsNoTracking()
            .Where(branch => branch.OrganizationId == organizationId && branch.BranchId == branchId)
            .Select(branch => branch.PreferredTimeZone)
            .SingleOrDefaultAsync(cancellationToken);
        var from = fromDate ?? toDate!.Value;
        var to = toDate ?? from;
        var zone = timeZone ?? "Asia/Dushanbe";
        return (
            OrganizationAdminReportPeriod.Resolve(from, from, zone).FromUtc,
            OrganizationAdminReportPeriod.Resolve(to, to, zone).ToUtc.AddTicks(-1));
    }

    public static int GetReportRowCount<TReport>(TReport report)
    {
        return report switch
        {
            ShiftReportResultDto shiftReport => shiftReport.Rows.Count,
            SalesReportResultDto salesReport => salesReport.Rows.Count,
            GameplayTimeReportResultDto gameplayTimeReport => gameplayTimeReport.Rows.Count,
            CashOperationReportResultDto cashOperationReport => cashOperationReport.Rows.Count,
            OperatorActionReportResultDto operatorActionReport => operatorActionReport.Rows.Count,
            _ => 0
        };
    }
}
