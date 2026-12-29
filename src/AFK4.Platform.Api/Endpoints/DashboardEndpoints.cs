using AFK4.Platform.Api.Audit;
using AFK4.Platform.Api.Dashboard;
using AFK4.Platform.Api.Data;
using AFK4.Platform.Api.Identity;
using AFK4.Shared.Contracts.Identity;
using static AFK4.Platform.Api.Endpoints.EndpointHelpers;

namespace AFK4.Platform.Api.Endpoints;

internal static class DashboardEndpoints
{
    public static void MapDashboardEndpoints(this IEndpointRouteBuilder app)
    {
        app.MapGet("branches/{branchId:guid}/dashboard/summary", async (
            Guid branchId,
            DateTimeOffset? fromUtc,
            DateTimeOffset? toUtc,
            int? limit,
            DateOnly? fromDate,
            DateOnly? toDate,
            PlatformDbContext dbContext,
            StaffAuthorizationService authorizationService,
            IAuditRecordWriter auditRecordWriter,
            EfOperatorDashboardService dashboardService,
            CancellationToken cancellationToken) =>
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
                        AuditActionNames.ViewDashboardSummary,
                        "Dashboard",
                        "summary",
                        AuditOutcome.Denied,
                        new { authorization.DenialReason },
                        cancellationToken);
                }

                return denial;
            }

            // Даты считаются сутками филиала: по UTC ночь с 00:00 до 05:00 по Душанбе уезжала во вчера.
            var days = await ResolveBranchDaysAsync(dbContext, authorizationService, branchId, fromDate, toDate, cancellationToken);
            var query = new DashboardSummaryQuery(days?.FromUtc ?? fromUtc, days?.ToUtc ?? toUtc, limit);
            var result = await dashboardService.GetSummaryAsync(
                authorization.StaffContext!.OrganizationId,
                branchId,
                query,
                cancellationToken);

            await WriteAuditAsync(
                auditRecordWriter,
                authorization.StaffContext.OrganizationId,
                branchId,
                authorization.StaffContext.StaffUserId,
                AuditActionNames.ViewDashboardSummary,
                "Dashboard",
                "summary",
                AuditOutcome.Succeeded,
                new
                {
                    FocusQueueCount = result.FocusQueue.Count,
                    RecentPaymentCount = result.RecentPayments.Count,
                    result.AlertPressure.TotalAlerts,
                    fromUtc,
                    toUtc,
                    limit
                },
                cancellationToken);

            return Results.Ok(result);
        });

    }
}
