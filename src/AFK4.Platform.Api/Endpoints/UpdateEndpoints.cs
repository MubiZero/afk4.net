using AFK4.Platform.Api.Audit;
using AFK4.Platform.Api.Data;
using AFK4.Platform.Api.Devices;
using AFK4.Platform.Api.Identity;
using AFK4.Platform.Api.Platform.Tenancy;
using AFK4.Platform.Api.Updates;
using AFK4.Shared.Contracts.Devices;
using AFK4.Shared.Contracts.Identity;
using AFK4.Shared.Contracts.Updates;
using Microsoft.EntityFrameworkCore;
using static AFK4.Platform.Api.Endpoints.EndpointHelpers;

namespace AFK4.Platform.Api.Endpoints;

internal static class UpdateEndpoints
{
    public static void MapUpdateEndpoints(this WebApplication app, IEndpointRouteBuilder organizations)
    {
        organizations.MapGet("branches/{branchId:guid}/updates/preferences", async (
            Guid branchId,
            StaffAuthorizationService authorizationService,
            PlatformDbContext dbContext,
            CancellationToken cancellationToken) =>
        {
            var authorization = await authorizationService.RequireBranchPermissionAsync(
                branchId, OrganizationPermissionNames.ViewUpdateStatus, cancellationToken);
            if (authorization.TryDeny(out var denial)) return denial;
            var branch = await dbContext.Branches.AsNoTracking().SingleAsync(
                candidate => candidate.BranchId == branchId && candidate.OrganizationId == authorization.StaffContext!.OrganizationId,
                cancellationToken);
            return Results.Ok(ToPreference(branch));
        })
            .AllowPlatformSupportAccess(OrganizationPermissionNames.ViewUpdateStatus);

        organizations.MapPut("branches/{branchId:guid}/updates/preferences", async (
            Guid branchId,
            UpdateOrganizationAdminUpdatePreferenceRequest request,
            StaffAuthorizationService authorizationService,
            PlatformDbContext dbContext,
            CancellationToken cancellationToken) =>
        {
            var authorization = await authorizationService.RequireBranchPermissionAsync(
                branchId, OrganizationPermissionNames.ManageBranchSettings, cancellationToken);
            if (authorization.TryDeny(out var denial)) return denial;
            if (authorization.TryRejectOrganization(request.OrganizationId, out var rejection))
            {
                return rejection;
            }
            if (request.MaintenanceWindowStart == request.MaintenanceWindowEnd)
                return Results.BadRequest(new { Error = "Maintenance window start and end must be different." });
            var branch = await dbContext.Branches.SingleAsync(
                candidate => candidate.BranchId == branchId && candidate.OrganizationId == request.OrganizationId,
                cancellationToken);
            branch.OrganizationAdminMaintenanceWindowStart = request.MaintenanceWindowStart;
            branch.OrganizationAdminMaintenanceWindowEnd = request.MaintenanceWindowEnd;
            await dbContext.SaveChangesAsync(cancellationToken);
            return Results.Ok(ToPreference(branch));
        });

        organizations.MapGet("branches/{branchId:guid}/updates/rollouts", async (
            Guid branchId,
            StaffAuthorizationService authorizationService,
            IAuditRecordWriter auditRecordWriter,
            EfUpdateService updateService,
            CancellationToken cancellationToken) =>
        {
            var authorization = await authorizationService.RequireBranchPermissionAsync(
                branchId, OrganizationPermissionNames.ViewUpdateStatus, cancellationToken);
            if (authorization.TryDeny(out var denial))
            {
                if (authorization.IsAuthenticated)
                {
                    await WriteAuditAsync(auditRecordWriter, authorization.StaffContext!.OrganizationId, branchId,
                        authorization.StaffContext.StaffUserId, AuditActionNames.ViewUpdateRollout, "UpdateRollout",
                        null, AuditOutcome.Denied, new { authorization.DenialReason }, cancellationToken);
                }

                return denial;
            }

            var result = await updateService.ListRolloutStatusesAsync(
                authorization.StaffContext!.OrganizationId, branchId, cancellationToken);
            if (!result.Succeeded) return ToUpdateHttpResult(result);
            await WriteAuditAsync(auditRecordWriter, authorization.StaffContext.OrganizationId, branchId,
                authorization.StaffContext.StaffUserId, AuditActionNames.ViewUpdateRollout, "UpdateRollout",
                null, AuditOutcome.Succeeded, new { Count = result.Response!.Count }, cancellationToken);
            return Results.Ok(result.Response);
        })
            .AllowPlatformSupportAccess(OrganizationPermissionNames.ViewUpdateStatus);

        app.MapPost(DeviceRoutes.UpdatesCheckTemplate, async (
            Guid deviceId,
            DeviceUpdateCheckRequest request,
            HttpContext httpContext,
            IDeviceCredentialValidator credentialValidator,
            EfUpdateService updateService,
            EfOrganizationStatusGuard organizationStatusGuard,
            CancellationToken cancellationToken) =>
        {
            if (deviceId != request.DeviceId)
                return Results.BadRequest(new { Error = "Route deviceId must match request DeviceId." });
            var secret = httpContext.Request.Headers[DeviceCredentialHeaders.CredentialSecret].SingleOrDefault();
            if (!credentialValidator.ValidateApproved(request.OrganizationId, request.BranchId, deviceId, secret))
                return Results.Unauthorized();
            var suspended = await organizationStatusGuard.RequireActiveAsync(request.OrganizationId, cancellationToken);
            if (suspended is not null) return suspended;
            return ToUpdateHttpResult(await updateService.CheckForUpdatesAsync(request, cancellationToken));
        });

        app.MapPost(DeviceRoutes.UpdatesStatusTemplate, async (
            Guid deviceId,
            DeviceUpdateStatusReportRequest request,
            HttpContext httpContext,
            IDeviceCredentialValidator credentialValidator,
            EfUpdateService updateService,
            EfOrganizationStatusGuard organizationStatusGuard,
            CancellationToken cancellationToken) =>
        {
            if (deviceId != request.DeviceId)
                return Results.BadRequest(new { Error = "Route deviceId must match request DeviceId." });
            var secret = httpContext.Request.Headers[DeviceCredentialHeaders.CredentialSecret].SingleOrDefault();
            if (!credentialValidator.ValidateApproved(request.OrganizationId, request.BranchId, deviceId, secret))
                return Results.Unauthorized();
            var suspended = await organizationStatusGuard.RequireActiveAsync(request.OrganizationId, cancellationToken);
            if (suspended is not null) return suspended;
            return ToUpdateHttpResult(await updateService.ReportStatusAsync(request, cancellationToken));
        });

        // Короткий обрыв не теряет сообщений: соединение держит буфер (100 КБ по умолчанию) и досылает
        // пропущенное, если клиент вернулся с тем же соединением (агент и Панель включают это у себя).
        // Подключение Панели к живой карте ничего не меняет в клубе, а приостановленному клубу нужно
        // видеть, как заканчиваются идущие сеансы: без него ПК не получил бы и команду закрыться.
        app.MapHub<DeviceHub>("/hubs/devices", options => options.AllowStatefulReconnects = true)
            .WorksWhenClubSuspended();
    }

    private static OrganizationAdminUpdatePreferenceDto ToPreference(BranchEntity branch) => new(
        branch.OrganizationId,
        branch.BranchId,
        branch.OrganizationAdminMaintenanceWindowStart,
        branch.OrganizationAdminMaintenanceWindowEnd,
        branch.PreferredTimeZone);
}
