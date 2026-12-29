using AFK4.Platform.Api.Audit;
using AFK4.Platform.Api.Billing;
using AFK4.Platform.Api.Data;
using AFK4.Platform.Api.Identity;
using AFK4.Shared.Contracts.Billing;
using AFK4.Shared.Contracts.Identity;
using AFK4.Shared.Contracts.Packages;
using Microsoft.EntityFrameworkCore;
using static AFK4.Platform.Api.Endpoints.EndpointHelpers;

namespace AFK4.Platform.Api.Endpoints;

internal static class PackageEndpoints
{
    public static void MapPackageEndpoints(this IEndpointRouteBuilder app)
    {
        app.MapPost("branches/{branchId:guid}/packages", async (
            Guid branchId,
            CreatePackageDefinitionRequest request,
            StaffAuthorizationService authorizationService,
            IAuditRecordWriter auditRecordWriter,
            EfPackageService packageService,
            CancellationToken cancellationToken) =>
        {
            var authorization = await authorizationService.RequireBranchPermissionAsync(
                branchId,
                OrganizationPermissionNames.ManagePackages,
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
                        AuditActionNames.CreatePackageDefinition,
                        "PackageDefinition",
                        null,
                        AuditOutcome.Denied,
                        new { request.Name, authorization.DenialReason },
                        cancellationToken);
                }

                return denial;
            }

            if (authorization.TryRejectOrganization(request.OrganizationId, out var rejection))
            {
                return rejection;
            }

            var result = await packageService.CreatePackageDefinitionAsync(
                branchId,
                authorization.StaffContext.StaffUserId,
                request,
                cancellationToken);

            if (!result.Succeeded)
            {
                return ToHttpResult(result);
            }

            await WriteAuditAsync(
                auditRecordWriter,
                authorization.StaffContext.OrganizationId,
                branchId,
                authorization.StaffContext.StaffUserId,
                AuditActionNames.CreatePackageDefinition,
                "PackageDefinition",
                result.Response!.PackageDefinitionId.ToString("D"),
                AuditOutcome.Succeeded,
                new { request.Name, request.Price },
                cancellationToken);

            return Results.Ok(result.Response);
        });

        app.MapPatch("branches/{branchId:guid}/packages/{packageDefinitionId:guid}", async (
            Guid branchId,
            Guid packageDefinitionId,
            UpdatePackageDefinitionRequest request,
            StaffAuthorizationService authorizationService,
            IAuditRecordWriter auditRecordWriter,
            EfPackageService packageService,
            CancellationToken cancellationToken) =>
        {
            var authorization = await authorizationService.RequireBranchPermissionAsync(
                branchId,
                OrganizationPermissionNames.ManagePackages,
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
                        AuditActionNames.UpdatePackageDefinition,
                        "PackageDefinition",
                        packageDefinitionId.ToString("D"),
                        AuditOutcome.Denied,
                        new { request.Name, request.IsActive, authorization.DenialReason },
                        cancellationToken);
                }

                return denial;
            }

            if (authorization.TryRejectOrganization(request.OrganizationId, out var rejection))
            {
                return rejection;
            }

            var result = await packageService.UpdatePackageDefinitionAsync(
                branchId,
                packageDefinitionId,
                authorization.StaffContext.StaffUserId,
                request,
                cancellationToken);

            if (!result.Succeeded)
            {
                return ToHttpResult(result);
            }

            await WriteAuditAsync(
                auditRecordWriter,
                authorization.StaffContext.OrganizationId,
                branchId,
                authorization.StaffContext.StaffUserId,
                AuditActionNames.UpdatePackageDefinition,
                "PackageDefinition",
                result.Response!.PackageDefinitionId.ToString("D"),
                AuditOutcome.Succeeded,
                new { request.Name, request.Price, request.IsActive },
                cancellationToken);

            return Results.Ok(result.Response);
        });

        app.MapGet("branches/{branchId:guid}/packages/options", async (
            Guid branchId,
            StaffAuthorizationService authorizationService,
            IAuditRecordWriter auditRecordWriter,
            EfOperatorReferenceDataService referenceDataService,
            CancellationToken cancellationToken) =>
        {
            var authorization = await authorizationService.RequireBranchPermissionAsync(
                branchId,
                OrganizationPermissionNames.ViewPackages,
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
                        AuditActionNames.ViewPackages,
                        "PackageDefinition",
                        null,
                        AuditOutcome.Denied,
                        new { authorization.DenialReason },
                        cancellationToken);
                }

                return denial;
            }

            var options = await referenceDataService.GetPackageOptionsAsync(
                authorization.StaffContext!.OrganizationId,
                branchId,
                cancellationToken);

            return Results.Ok(options);
        });

        app.MapPost("players/{playerAccountId:guid}/packages/purchases", async (
            Guid playerAccountId,
            PurchasePackageRequest request,
            PlatformDbContext dbContext,
            IStaffContextAccessor staffContextAccessor,
            StaffAuthorizationService authorizationService,
            IAuditRecordWriter auditRecordWriter,
            EfPackageService packageService,
            CancellationToken cancellationToken) =>
        {
            var player = await LoadPlayerScopedEndpointAsync(
                dbContext,
                staffContextAccessor,
                authorizationService,
                playerAccountId,
                OrganizationPermissionNames.PurchasePackage,
                cancellationToken);
            if (player.Result is not null)
            {
                return player.Result;
            }

            var authorization = player.Authorization!;
            if (!authorization.IsAllowed)
            {
                await WriteAuditAsync(
                    auditRecordWriter,
                    authorization.StaffContext!.OrganizationId,
                    player.BranchId,
                    authorization.StaffContext.StaffUserId,
                    AuditActionNames.PurchasePackage,
                    "PackageDefinition",
                    request.PackageDefinitionId.ToString("D"),
                    AuditOutcome.Denied,
                    new { authorization.DenialReason },
                    cancellationToken);

                return Results.StatusCode(StatusCodes.Status403Forbidden);
            }

            if (authorization.TryRejectOrganization(request.OrganizationId, out var rejection))
            {
                return rejection;
            }

            var inactiveGuard = RejectInactivePlayerMoneyAction(player.Player);
            if (inactiveGuard is not null)
            {
                return inactiveGuard;
            }

            var result = await packageService.PurchasePackageAsync(
                playerAccountId,
                player.BranchId,
                authorization.StaffContext.StaffUserId,
                request,
                cancellationToken,
                auditOnCommit: response => [StaffAudit(
                    authorization.StaffContext.OrganizationId,
                    player.BranchId,
                    authorization.StaffContext.StaffUserId,
                    AuditActionNames.PurchasePackage,
                    "PlayerPackage",
                    response.PlayerPackageId.ToString("D"),
                    AuditOutcome.Succeeded,
                    new { request.PackageDefinitionId })]);

            if (!result.Succeeded)
            {
                return ToHttpResult(result);
            }

            return Results.Ok(result.Response);
        });

        app.MapGet("players/{playerAccountId:guid}/packages", async (
            Guid playerAccountId,
            PlatformDbContext dbContext,
            IStaffContextAccessor staffContextAccessor,
            StaffAuthorizationService authorizationService,
            TimeProvider timeProvider,
            CancellationToken cancellationToken) =>
        {
            var player = await LoadPlayerScopedEndpointAsync(
                dbContext,
                staffContextAccessor,
                authorizationService,
                playerAccountId,
                OrganizationPermissionNames.ViewBilling,
                cancellationToken);
            if (player.Result is not null)
            {
                return player.Result;
            }

            var authorization = player.Authorization!;
            if (!authorization.IsAllowed)
            {
                return Results.StatusCode(StatusCodes.Status403Forbidden);
            }

            var packages = await dbContext.PlayerPackages
                .AsNoTracking()
                .Where(package =>
                    package.PlayerAccountId == playerAccountId &&
                    package.OrganizationId == authorization.StaffContext!.OrganizationId &&
                    package.BranchId == player.BranchId)
                .OrderByDescending(package => package.PurchasedAtUtc)
                .ToListAsync(cancellationToken);

            // Возврат гасит часы встречными записями (ExtinguishPackageAsync): по ним и отличаем от истёкшего.
            var refunded = await LedgerBalanceProjector.GetRefundedPackageIdsAsync(
                dbContext, packages.Select(package => package.PlayerPackageId).ToList(), cancellationToken);

            var response = new List<PlayerPackageDto>();
            foreach (var package in packages)
            {
                var remaining = await LedgerBalanceProjector.GetPackageRemainingSecondsAsync(
                    dbContext,
                    package.PlayerPackageId,
                    cancellationToken);
                response.Add(package.ToDto(remaining, hours: null) with { Refunded = refunded.Contains(package.PlayerPackageId) });
            }

            return Results.Ok(await PackageHours.DescribeAsync(
                dbContext,
                authorization.StaffContext!.OrganizationId,
                player.BranchId,
                response,
                timeProvider.GetUtcNow(),
                cancellationToken));
        });

    }
}
