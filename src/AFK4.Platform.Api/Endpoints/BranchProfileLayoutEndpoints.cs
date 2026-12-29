using AFK4.Shared.Contracts.Common;
using System.Text.Json;
using AFK4.Platform.Api.Audit;
using AFK4.Platform.Api.Branding;
using AFK4.Platform.Api.Data;
using AFK4.Platform.Api.Devices;
using AFK4.Platform.Api.Identity;
using AFK4.Shared.Contracts.Branches;
using AFK4.Shared.Contracts.Identity;
using AFK4.Shared.Contracts.Layout;
using AFK4.Shared.Contracts.Branding;
using Microsoft.EntityFrameworkCore;
using static AFK4.Platform.Api.Endpoints.EndpointHelpers;

namespace AFK4.Platform.Api.Endpoints;

internal static class BranchProfileLayoutEndpoints
{
    /// Пустая строка и пробелы — это «не задано», а не значение: иначе в витрине появилась бы
    /// пустая строка железа, которую игрок примет за недогрузившийся текст.
    private static string? Trimmed(string? value) =>
        string.IsNullOrWhiteSpace(value) ? null : value.Trim();

    public static void MapBranchProfileLayoutEndpoints(this IEndpointRouteBuilder app)
    {
        // Панели нужно название в шапке у любой роли. Раньше она брала его из профиля филиала, который
        // требует права на настройки: каждый вход администратора ложился в журнал отказом.
        app.MapGet("branches/{branchId:guid}/name", async (
            Guid branchId,
            StaffAuthorizationService authorizationService,
            PlatformDbContext dbContext,
            CancellationToken cancellationToken) =>
        {
            var authorization = await authorizationService.RequireBranchMemberAsync(branchId, cancellationToken);
            if (authorization.TryDeny(out var denial))
            {
                return denial;
            }

            var organizationId = authorization.StaffContext!.OrganizationId;
            var name = await dbContext.Branches
                .AsNoTracking()
                .Where(branch => branch.OrganizationId == organizationId && branch.BranchId == branchId)
                .Select(branch => branch.Name)
                .SingleOrDefaultAsync(cancellationToken);
            return name is null ? Results.NotFound() : Results.Ok(new BranchNameDto(branchId, name));
        })
            .AllowPlatformSupportAccess(OrganizationPermissionNames.ViewFloorMap);

        app.MapGet("branches/{branchId:guid}/profile", async (
            Guid branchId,
            StaffAuthorizationService authorizationService,
            IAuditRecordWriter auditRecordWriter,
            PlatformDbContext dbContext,
            CancellationToken cancellationToken) =>
        {
            var authorization = await authorizationService.RequireBranchPermissionAsync(
                branchId,
                OrganizationPermissionNames.ManageBranchSettings,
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
                        AuditActionNames.ViewBranchProfile,
                        "Branch",
                        branchId.ToString("D"),
                        AuditOutcome.Denied,
                        new { authorization.DenialReason },
                        cancellationToken);
                }

                return denial;
            }

            var organizationId = authorization.StaffContext!.OrganizationId;
            var branch = await dbContext.Branches
                .AsNoTracking()
                .SingleOrDefaultAsync(
                    candidate => candidate.OrganizationId == organizationId && candidate.BranchId == branchId,
                    cancellationToken);

            if (branch is null)
            {
                return Results.NotFound();
            }

            var response = ToBranchProfileDto(branch);
            await WriteAuditAsync(
                auditRecordWriter,
                organizationId,
                branchId,
                authorization.StaffContext.StaffUserId,
                AuditActionNames.ViewBranchProfile,
                "Branch",
                branchId.ToString("D"),
                AuditOutcome.Succeeded,
                new { branch.Name, branch.City },
                cancellationToken);

            return Results.Ok(response);
        })
            .AllowPlatformSupportAccess(OrganizationPermissionNames.ManageBranchSettings);

        // Прочитать оформление было нечем: записать — PATCH ниже, а показать в настройках клуба
        // то, что сейчас стоит, неоткуда. Половина пары — это форма, которая открывается пустой и
        // затирает выбранное в мастере установки.
        app.MapGet("branding", async (
            StaffAuthorizationService authorizationService,
            PlatformDbContext dbContext,
            CancellationToken cancellationToken) =>
        {
            var authorization = authorizationService.RequireOrganizationPermission(
                OrganizationPermissionNames.ManageBranchSettings);

            if (authorization.TryDeny(out var denial))
            {
                return denial;
            }

            var organizationId = authorization.StaffContext!.OrganizationId;
            var branding = await dbContext.Organizations
                .AsNoTracking()
                .Where(candidate => candidate.OrganizationId == organizationId)
                .Select(candidate => new OrganizationBrandingDto(
                    candidate.OrganizationId, candidate.Name, candidate.LogoUrl, candidate.AccentColor))
                .SingleOrDefaultAsync(cancellationToken);

            return branding is null ? Results.NotFound() : Results.Ok(branding);
        })
            .AllowPlatformSupportAccess(OrganizationPermissionNames.ManageBranchSettings);

        // Оформление клуба целиком: логотип и цвет читают публичная витрина, приложение игрока и
        // оболочка на игровом ПК, а записать их до сих пор было нечем — поля заполнял только сидер
        // для разработки. Живёт на организации, а не на филиале: бренд у сети один, а логотип зала
        // (обложка, галерея) — это другое и настраивается в профиле филиала.
        app.MapPatch("branding", async (
            UpdateOrganizationBrandingRequest request,
            StaffAuthorizationService authorizationService,
            IAuditRecordWriter auditRecordWriter,
            PlatformDbContext dbContext,
            TimeProvider timeProvider,
            CancellationToken cancellationToken) =>
        {
            var authorization = authorizationService.RequireOrganizationPermission(
                OrganizationPermissionNames.ManageBranchSettings);

            if (authorization.TryDeny(out var denial))
            {
                return denial;
            }

            var logoUrl = Trimmed(request.LogoUrl);
            var accentColor = Trimmed(request.AccentColor);

            if (accentColor is not null && !BrandingColor.IsHex(accentColor))
            {
                return Results.BadRequest(new { Error = "AccentColor must be a hex colour such as #C8FF00." });
            }

            if (logoUrl is not null && !BrandingColor.IsSafeImageUrl(logoUrl))
            {
                return Results.BadRequest(new { Error = "LogoUrl must be an absolute http(s) URL." });
            }

            var organizationId = authorization.StaffContext!.OrganizationId;
            var organization = await dbContext.Organizations
                .SingleOrDefaultAsync(candidate => candidate.OrganizationId == organizationId, cancellationToken);

            if (organization is null)
            {
                return Results.NotFound();
            }

            organization.LogoUrl = logoUrl;
            organization.AccentColor = accentColor is null ? null : accentColor.ToUpperInvariant();
            organization.UpdatedAtUtc = timeProvider.GetUtcNow();
            await dbContext.SaveChangesAsync(cancellationToken);

            // Оформление принадлежит организации, а не залу, поэтому запись в журнале без филиала.
            await auditRecordWriter.WriteAsync(new AuditRecordWriteRequest(
                OrganizationId: organizationId,
                BranchId: null,
                ActorStaffUserId: authorization.StaffContext.StaffUserId,
                Action: AuditActionNames.UpdateOrganizationBranding,
                TargetType: "Organization",
                TargetId: organizationId.ToString("D"),
                Outcome: AuditOutcome.Succeeded,
                SourceApp: "PlatformApi",
                DetailsJson: JsonSerializer.Serialize(new { organization.LogoUrl, organization.AccentColor })),
                cancellationToken);

            return Results.Ok(new OrganizationBrandingDto(
                organization.OrganizationId, organization.Name, organization.LogoUrl, organization.AccentColor));
        })
            // Оформление клуба ставится мастером установки, а не только панелью.
            .AllowNonOrganizationAdminClients();

        app.MapPatch("branches/{branchId:guid}/profile", async (
            Guid branchId,
            UpdateBranchProfileRequest request,
            StaffAuthorizationService authorizationService,
            IAuditRecordWriter auditRecordWriter,
            PlatformDbContext dbContext,
            CancellationToken cancellationToken) =>
        {
            var authorization = await authorizationService.RequireBranchPermissionAsync(
                branchId,
                OrganizationPermissionNames.ManageBranchSettings,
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
                        AuditActionNames.UpdateBranchProfile,
                        "Branch",
                        branchId.ToString("D"),
                        AuditOutcome.Denied,
                        new { request.Name, request.City, authorization.DenialReason },
                        cancellationToken);
                }

                return denial;
            }

            if (authorization.TryRejectOrganization(request.OrganizationId, out var rejection))
            {
                return rejection;
            }

            var validation = ValidateUpdateBranchProfileRequest(request);
            if (validation is not null)
            {
                return Results.BadRequest(new { Error = validation });
            }

            var branch = await dbContext.Branches
                .SingleOrDefaultAsync(
                    candidate => candidate.OrganizationId == request.OrganizationId && candidate.BranchId == branchId,
                    cancellationToken);

            if (branch is null)
            {
                return Results.NotFound();
            }

            branch.Name = request.Name.Trim();
            branch.City = request.City.Trim();
            branch.Description = string.IsNullOrWhiteSpace(request.Description) ? null : request.Description.Trim();
            branch.Address = string.IsNullOrWhiteSpace(request.Address) ? null : request.Address.Trim();
            branch.Phone = string.IsNullOrWhiteSpace(request.Phone) ? null : request.Phone.Trim();
            branch.Telegram = string.IsNullOrWhiteSpace(request.Telegram) ? null : request.Telegram.Trim();
            branch.Website = string.IsNullOrWhiteSpace(request.Website) ? null : request.Website.Trim();
            branch.Instagram = string.IsNullOrWhiteSpace(request.Instagram) ? null : request.Instagram.Trim();
            branch.LogoUrl = string.IsNullOrWhiteSpace(request.LogoUrl) ? null : request.LogoUrl.Trim();
            branch.LogoMediaId = request.LogoMediaId;
            branch.CoverImageUrl = string.IsNullOrWhiteSpace(request.CoverImageUrl) ? null : request.CoverImageUrl.Trim();
            branch.CoverMediaId = request.CoverMediaId;
            branch.PhotosJson = request.Photos is null
                ? null
                : AFK4.Platform.Api.Branches.BranchPhotos.Serialize(request.Photos);
            branch.Latitude = request.Latitude;
            branch.Longitude = request.Longitude;
            branch.PreferredTimeZone = request.TimeZone.Trim();
            branch.PreferredLocale = request.Locale.Trim();
            // Пустой список — «часы не указаны»: приложение их не показывает и брони по ним не отклоняет.
            branch.WorkingHoursJson = request.WorkingHours.Count == 0
                ? null
                : AFK4.Platform.Api.Branches.BranchWorkingHours.Serialize(request.WorkingHours);
            await dbContext.SaveChangesAsync(cancellationToken);

            var response = ToBranchProfileDto(branch);
            await WriteAuditAsync(
                auditRecordWriter,
                request.OrganizationId,
                branchId,
                authorization.StaffContext.StaffUserId,
                AuditActionNames.UpdateBranchProfile,
                "Branch",
                branchId.ToString("D"),
                AuditOutcome.Succeeded,
                new { branch.Name, branch.City },
                cancellationToken);

            return Results.Ok(response);
        })
            .AllowPlatformSupportAccess(OrganizationPermissionNames.ManageBranchSettings);

        app.MapGet("branches/{branchId:guid}/layout/zones", async (
            Guid branchId,
            StaffAuthorizationService authorizationService,
            IAuditRecordWriter auditRecordWriter,
            PlatformDbContext dbContext,
            CancellationToken cancellationToken) =>
        {
            var authorization = await authorizationService.RequireBranchPermissionAsync(
                branchId,
                OrganizationPermissionNames.ManageLayout,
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
                        AuditActionNames.ViewLayout,
                        "Layout",
                        null,
                        AuditOutcome.Denied,
                        new { authorization.DenialReason },
                        cancellationToken);
                }

                return denial;
            }

            var organizationId = authorization.StaffContext!.OrganizationId;
            var zones = await dbContext.Zones
                .AsNoTracking()
                .Where(zone => zone.OrganizationId == organizationId && zone.BranchId == branchId)
                .OrderBy(zone => zone.SortOrder)
                .ThenBy(zone => zone.Name)
                .ToListAsync(cancellationToken);
            var zoneIds = zones.Select(zone => zone.ZoneId).ToHashSet();
            var seats = await dbContext.Seats
                .AsNoTracking()
                .Where(seat =>
                    seat.OrganizationId == organizationId &&
                    seat.BranchId == branchId &&
                    zoneIds.Contains(seat.ZoneId))
                .OrderBy(seat => seat.SortOrder)
                .ThenBy(seat => seat.Name)
                .ToListAsync(cancellationToken);
            var seatsByZoneId = seats
                .GroupBy(seat => seat.ZoneId)
                .ToDictionary(group => group.Key, group => group.ToList() as IReadOnlyList<SeatEntity>);
            var response = zones
                .Select(zone => ToZoneDto(zone, seatsByZoneId.GetValueOrDefault(zone.ZoneId) ?? []))
                .ToList();

            await WriteAuditAsync(
                auditRecordWriter,
                organizationId,
                branchId,
                authorization.StaffContext.StaffUserId,
                AuditActionNames.ViewLayout,
                "Layout",
                null,
                AuditOutcome.Succeeded,
                new { ZoneCount = response.Count, SeatCount = seats.Count },
                cancellationToken);

            return Results.Ok(response);
        })
            .AllowPlatformSupportAccess(OrganizationPermissionNames.ManageLayout);

        app.MapPost("branches/{branchId:guid}/layout/zones", async (
            Guid branchId,
            CreateZoneRequest request,
            StaffAuthorizationService authorizationService,
            IAuditRecordWriter auditRecordWriter,
            PlatformDbContext dbContext,
            TimeProvider timeProvider,
            CancellationToken cancellationToken) =>
        {
            var authorization = await authorizationService.RequireBranchPermissionAsync(
                branchId,
                OrganizationPermissionNames.ManageLayout,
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
                        AuditActionNames.CreateZone,
                        "Zone",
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

            if (string.IsNullOrWhiteSpace(request.Name))
            {
                return Results.BadRequest(new { Error = "Zone name is required." });
            }

            // Проверка имени и вставка одной транзакцией: два одинаковых «Создать» разом заводили два зала.
            var normalizedName = request.Name.Trim().ToUpperInvariant();
            var zone = await SerializableTransaction.RunAsync<ZoneEntity>(
                dbContext,
                async () =>
                {
                    var existing = await dbContext.Zones.SingleOrDefaultAsync(
                        candidate =>
                            candidate.OrganizationId == request.OrganizationId &&
                            candidate.BranchId == branchId &&
                            candidate.Name.ToUpper() == normalizedName,
                        cancellationToken);
                    if (existing is not null)
                    {
                        return existing;
                    }

                    var created = new ZoneEntity
                    {
                        ZoneId = Guid.NewGuid(),
                        OrganizationId = request.OrganizationId,
                        BranchId = branchId,
                        Name = request.Name.Trim(),
                        SortOrder = request.SortOrder,
                        HardwareSummary = Trimmed(request.HardwareSummary),
                        CreatedAtUtc = timeProvider.GetUtcNow()
                    };
                    dbContext.Zones.Add(created);
                    await dbContext.SaveChangesAsync(cancellationToken);
                    return created;
                },
                recoverStoredResultAsync: null,
                whenExhausted: () => null!,
                cancellationToken);
            if (zone is null)
            {
                return LayoutBusy();
            }

            var response = ToZoneDto(zone, []);
            await WriteAuditAsync(
                auditRecordWriter,
                request.OrganizationId,
                branchId,
                authorization.StaffContext.StaffUserId,
                AuditActionNames.CreateZone,
                "Zone",
                zone.ZoneId.ToString("D"),
                AuditOutcome.Succeeded,
                new { zone.Name, zone.SortOrder },
                cancellationToken);

            return Results.Ok(response);
        })
            .AllowPlatformSupportAccess(OrganizationPermissionNames.ManageLayout);

        app.MapPatch("branches/{branchId:guid}/layout/zones/{zoneId:guid}", async (
            Guid branchId,
            Guid zoneId,
            UpdateZoneRequest request,
            StaffAuthorizationService authorizationService,
            IAuditRecordWriter auditRecordWriter,
            PlatformDbContext dbContext,
            CancellationToken cancellationToken) =>
        {
            var authorization = await authorizationService.RequireBranchPermissionAsync(
                branchId,
                OrganizationPermissionNames.ManageLayout,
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
                        AuditActionNames.UpdateZone,
                        "Zone",
                        zoneId.ToString("D"),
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

            if (string.IsNullOrWhiteSpace(request.Name))
            {
                return Results.BadRequest(new { Error = "Zone name is required." });
            }

            var zone = await dbContext.Zones.SingleOrDefaultAsync(
                candidate =>
                    candidate.OrganizationId == request.OrganizationId &&
                    candidate.BranchId == branchId &&
                    candidate.ZoneId == zoneId,
                cancellationToken);

            if (zone is null)
            {
                return Results.NotFound(new { Error = "Zone was not found.", Code = LayoutErrorCodeNames.ZoneNotFound });
            }

            var trimmedName = request.Name.Trim();
            var normalizedName = trimmedName.ToUpperInvariant();
            var renamed = await SerializableTransaction.RunAsync<IResult>(
                dbContext,
                async () =>
                {
                    // Повтор после гонки читает всё заново: запись из прошлой попытки уже не отслеживается.
                    var current = await dbContext.Zones.SingleOrDefaultAsync(candidate => candidate.ZoneId == zoneId, cancellationToken);
                    if (current is null)
                    {
                        return Results.NotFound();
                    }

                    var duplicateName = await dbContext.Zones.AnyAsync(
                        candidate =>
                            candidate.OrganizationId == request.OrganizationId &&
                            candidate.BranchId == branchId &&
                            candidate.ZoneId != zoneId &&
                            candidate.Name.ToUpper() == normalizedName,
                        cancellationToken);
                    if (duplicateName)
                    {
                        return Results.Conflict(new { Error = "Zone name already exists.", Code = LayoutErrorCodeNames.ZoneNameTaken });
                    }

                    current.Name = trimmedName;
                    current.SortOrder = request.SortOrder;
                    current.HardwareSummary = Trimmed(request.HardwareSummary);
                    await dbContext.SaveChangesAsync(cancellationToken);
                    zone = current;
                    return Results.Empty;
                },
                recoverStoredResultAsync: null,
                whenExhausted: LayoutBusy,
                cancellationToken);
            if (renamed != Results.Empty)
            {
                return renamed;
            }

            var seats = await dbContext.Seats
                .AsNoTracking()
                .Where(seat =>
                    seat.OrganizationId == request.OrganizationId &&
                    seat.BranchId == branchId &&
                    seat.ZoneId == zoneId)
                .OrderBy(seat => seat.SortOrder)
                .ThenBy(seat => seat.Name)
                .ToListAsync(cancellationToken);
            var response = ToZoneDto(zone, seats);

            await WriteAuditAsync(
                auditRecordWriter,
                request.OrganizationId,
                branchId,
                authorization.StaffContext.StaffUserId,
                AuditActionNames.UpdateZone,
                "Zone",
                zone.ZoneId.ToString("D"),
                AuditOutcome.Succeeded,
                new { zone.Name, zone.SortOrder },
                cancellationToken);

            return Results.Ok(response);
        })
            .AllowPlatformSupportAccess(OrganizationPermissionNames.ManageLayout);

        app.MapDelete("branches/{branchId:guid}/layout/zones/{zoneId:guid}", async (
            Guid branchId,
            Guid zoneId,
            Guid organizationId,
            StaffAuthorizationService authorizationService,
            IAuditRecordWriter auditRecordWriter,
            PlatformDbContext dbContext,
            CancellationToken cancellationToken) =>
        {
            var authorization = await authorizationService.RequireBranchPermissionAsync(
                branchId,
                OrganizationPermissionNames.ManageLayout,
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
                        AuditActionNames.DeleteZone,
                        "Zone",
                        zoneId.ToString("D"),
                        AuditOutcome.Denied,
                        new { authorization.DenialReason },
                        cancellationToken);
                }

                return denial;
            }

            if (authorization.TryRejectOrganization(organizationId, out var rejection))
            {
                return rejection;
            }

            var zone = await dbContext.Zones.SingleOrDefaultAsync(
                candidate =>
                    candidate.OrganizationId == organizationId &&
                    candidate.BranchId == branchId &&
                    candidate.ZoneId == zoneId,
                cancellationToken);

            if (zone is null)
            {
                return Results.NotFound(new { Error = "Zone was not found.", Code = LayoutErrorCodeNames.ZoneNotFound });
            }

            var hasSeats = await dbContext.Seats.AnyAsync(
                seat =>
                    seat.OrganizationId == organizationId &&
                    seat.BranchId == branchId &&
                    seat.ZoneId == zoneId,
                cancellationToken);

            if (hasSeats)
            {
                return Results.Conflict(new { Error = "Zone must be empty before deletion.", Code = LayoutErrorCodeNames.ZoneNotEmpty });
            }

            var zoneName = zone.Name;
            var sortOrder = zone.SortOrder;
            dbContext.Zones.Remove(zone);
            await dbContext.SaveChangesAsync(cancellationToken);

            await WriteAuditAsync(
                auditRecordWriter,
                organizationId,
                branchId,
                authorization.StaffContext.StaffUserId,
                AuditActionNames.DeleteZone,
                "Zone",
                zoneId.ToString("D"),
                AuditOutcome.Succeeded,
                new { Name = zoneName, SortOrder = sortOrder },
                cancellationToken);

            return Results.NoContent();
        })
            .AllowPlatformSupportAccess(OrganizationPermissionNames.ManageLayout);

        app.MapPost("branches/{branchId:guid}/layout/seats", async (
            Guid branchId,
            CreateSeatRequest request,
            StaffAuthorizationService authorizationService,
            IAuditRecordWriter auditRecordWriter,
            PlatformDbContext dbContext,
            TimeProvider timeProvider,
            CancellationToken cancellationToken) =>
        {
            var authorization = await authorizationService.RequireBranchPermissionAsync(
                branchId,
                OrganizationPermissionNames.ManageLayout,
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
                        AuditActionNames.CreateSeat,
                        "Seat",
                        null,
                        AuditOutcome.Denied,
                        new { request.ZoneId, request.Name, authorization.DenialReason },
                        cancellationToken);
                }

                return denial;
            }

            if (authorization.TryRejectOrganization(request.OrganizationId, out var rejection))
            {
                return rejection;
            }

            if (request.ZoneId == Guid.Empty)
            {
                return Results.BadRequest(new { Error = "ZoneId is required." });
            }

            if (string.IsNullOrWhiteSpace(request.Name))
            {
                return Results.BadRequest(new { Error = "Seat name is required." });
            }

            var zoneExists = await dbContext.Zones.AnyAsync(
                zone =>
                    zone.OrganizationId == request.OrganizationId &&
                    zone.BranchId == branchId &&
                    zone.ZoneId == request.ZoneId,
                cancellationToken);
            if (!zoneExists)
            {
                return Results.NotFound(new { Error = "Zone was not found.", Code = LayoutErrorCodeNames.ZoneNotFound });
            }

            var normalizedName = request.Name.Trim().ToUpperInvariant();
            var seat = await SerializableTransaction.RunAsync<SeatEntity>(
                dbContext,
                async () =>
                {
                    var existing = await dbContext.Seats.SingleOrDefaultAsync(
                        candidate =>
                            candidate.OrganizationId == request.OrganizationId &&
                            candidate.BranchId == branchId &&
                            candidate.ZoneId == request.ZoneId &&
                            candidate.Name.ToUpper() == normalizedName,
                        cancellationToken);
                    if (existing is not null)
                    {
                        return existing;
                    }

                    var created = new SeatEntity
                    {
                        SeatId = Guid.NewGuid(),
                        OrganizationId = request.OrganizationId,
                        BranchId = branchId,
                        ZoneId = request.ZoneId,
                        Name = request.Name.Trim(),
                        SortOrder = request.SortOrder,
                        CreatedAtUtc = timeProvider.GetUtcNow()
                    };
                    dbContext.Seats.Add(created);
                    await dbContext.SaveChangesAsync(cancellationToken);
                    return created;
                },
                recoverStoredResultAsync: null,
                whenExhausted: () => null!,
                cancellationToken);
            if (seat is null)
            {
                return LayoutBusy();
            }

            var response = ToSeatDto(seat);
            await WriteAuditAsync(
                auditRecordWriter,
                request.OrganizationId,
                branchId,
                authorization.StaffContext.StaffUserId,
                AuditActionNames.CreateSeat,
                "Seat",
                seat.SeatId.ToString("D"),
                AuditOutcome.Succeeded,
                new { seat.ZoneId, seat.Name, seat.SortOrder },
                cancellationToken);

            return Results.Ok(response);
        })
            .AllowPlatformSupportAccess(OrganizationPermissionNames.ManageLayout);

        app.MapPatch("branches/{branchId:guid}/layout/seats/{seatId:guid}", async (
            Guid branchId,
            Guid seatId,
            UpdateSeatRequest request,
            StaffAuthorizationService authorizationService,
            IAuditRecordWriter auditRecordWriter,
            PlatformDbContext dbContext,
            CancellationToken cancellationToken) =>
        {
            var authorization = await authorizationService.RequireBranchPermissionAsync(
                branchId,
                OrganizationPermissionNames.ManageLayout,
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
                        AuditActionNames.UpdateSeat,
                        "Seat",
                        seatId.ToString("D"),
                        AuditOutcome.Denied,
                        new { request.ZoneId, request.Name, authorization.DenialReason },
                        cancellationToken);
                }

                return denial;
            }

            if (authorization.TryRejectOrganization(request.OrganizationId, out var rejection))
            {
                return rejection;
            }

            if (request.ZoneId == Guid.Empty)
            {
                return Results.BadRequest(new { Error = "ZoneId is required." });
            }

            if (string.IsNullOrWhiteSpace(request.Name))
            {
                return Results.BadRequest(new { Error = "Seat name is required." });
            }

            var zoneExists = await dbContext.Zones.AnyAsync(
                zone =>
                    zone.OrganizationId == request.OrganizationId &&
                    zone.BranchId == branchId &&
                    zone.ZoneId == request.ZoneId,
                cancellationToken);
            if (!zoneExists)
            {
                return Results.NotFound(new { Error = "Zone was not found.", Code = LayoutErrorCodeNames.ZoneNotFound });
            }

            var seat = await dbContext.Seats.SingleOrDefaultAsync(
                candidate =>
                    candidate.OrganizationId == request.OrganizationId &&
                    candidate.BranchId == branchId &&
                    candidate.SeatId == seatId,
                cancellationToken);

            if (seat is null)
            {
                return Results.NotFound(new { Error = "Seat was not found.", Code = LayoutErrorCodeNames.SeatNotFound });
            }

            var trimmedName = request.Name.Trim();
            var normalizedName = trimmedName.ToUpperInvariant();
            var renamed = await SerializableTransaction.RunAsync<IResult>(
                dbContext,
                async () =>
                {
                    // Повтор после гонки читает всё заново: запись из прошлой попытки уже не отслеживается.
                    var current = await dbContext.Seats.SingleOrDefaultAsync(candidate => candidate.SeatId == seatId, cancellationToken);
                    if (current is null)
                    {
                        return Results.NotFound();
                    }

                    var duplicateName = await dbContext.Seats.AnyAsync(
                        candidate =>
                            candidate.OrganizationId == request.OrganizationId &&
                            candidate.BranchId == branchId &&
                            candidate.ZoneId == request.ZoneId &&
                            candidate.SeatId != seatId &&
                            candidate.Name.ToUpper() == normalizedName,
                        cancellationToken);
                    if (duplicateName)
                    {
                        return Results.Conflict(new { Error = "Seat name already exists in the target zone.", Code = LayoutErrorCodeNames.SeatNameTaken });
                    }

                    current.ZoneId = request.ZoneId;
                    current.Name = trimmedName;
                    current.SortOrder = request.SortOrder;
                    await dbContext.SaveChangesAsync(cancellationToken);
                    seat = current;
                    return Results.Empty;
                },
                recoverStoredResultAsync: null,
                whenExhausted: LayoutBusy,
                cancellationToken);
            if (renamed != Results.Empty)
            {
                return renamed;
            }

            var response = ToSeatDto(seat);
            await WriteAuditAsync(
                auditRecordWriter,
                request.OrganizationId,
                branchId,
                authorization.StaffContext.StaffUserId,
                AuditActionNames.UpdateSeat,
                "Seat",
                seat.SeatId.ToString("D"),
                AuditOutcome.Succeeded,
                new { seat.ZoneId, seat.Name, seat.SortOrder },
                cancellationToken);

            return Results.Ok(response);
        })
            .AllowPlatformSupportAccess(OrganizationPermissionNames.ManageLayout);

        app.MapDelete("branches/{branchId:guid}/layout/seats/{seatId:guid}", async (
            Guid branchId,
            Guid seatId,
            Guid organizationId,
            StaffAuthorizationService authorizationService,
            IAuditRecordWriter auditRecordWriter,
            PlatformDbContext dbContext,
            CancellationToken cancellationToken) =>
        {
            var authorization = await authorizationService.RequireBranchPermissionAsync(
                branchId,
                OrganizationPermissionNames.ManageLayout,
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
                        AuditActionNames.DeleteSeat,
                        "Seat",
                        seatId.ToString("D"),
                        AuditOutcome.Denied,
                        new { authorization.DenialReason },
                        cancellationToken);
                }

                return denial;
            }

            if (authorization.TryRejectOrganization(organizationId, out var rejection))
            {
                return rejection;
            }

            var seat = await dbContext.Seats.SingleOrDefaultAsync(
                candidate =>
                    candidate.OrganizationId == organizationId &&
                    candidate.BranchId == branchId &&
                    candidate.SeatId == seatId,
                cancellationToken);

            if (seat is null)
            {
                return Results.NotFound(new { Error = "Seat was not found.", Code = LayoutErrorCodeNames.SeatNotFound });
            }

            var hasActiveAssignment = await dbContext.DeviceSeatAssignments.Active().AnyAsync(
                assignment =>
                    assignment.OrganizationId == organizationId &&
                    assignment.BranchId == branchId &&
                    assignment.SeatId == seatId,
                cancellationToken);

            if (hasActiveAssignment)
            {
                return Results.Conflict(new { Error = "Seat has an active device assignment.", Code = LayoutErrorCodeNames.SeatHasDevice });
            }

            var hasSessionHistory = await dbContext.Sessions.AnyAsync(
                session =>
                    session.OrganizationId == organizationId &&
                    session.BranchId == branchId &&
                    session.SeatId == seatId,
                cancellationToken);

            if (hasSessionHistory)
            {
                return Results.Conflict(new { Error = "Seat has session history and cannot be deleted.", Code = LayoutErrorCodeNames.SeatHasSessionHistory });
            }

            var zoneId = seat.ZoneId;
            var seatName = seat.Name;
            var sortOrder = seat.SortOrder;
            dbContext.Seats.Remove(seat);
            await dbContext.SaveChangesAsync(cancellationToken);

            await WriteAuditAsync(
                auditRecordWriter,
                organizationId,
                branchId,
                authorization.StaffContext.StaffUserId,
                AuditActionNames.DeleteSeat,
                "Seat",
                seatId.ToString("D"),
                AuditOutcome.Succeeded,
                new { ZoneId = zoneId, Name = seatName, SortOrder = sortOrder },
                cancellationToken);

            return Results.NoContent();
        })
            .AllowPlatformSupportAccess(OrganizationPermissionNames.ManageLayout);

    }

    // Серийные повторы кончились: ничего не записано, клиент повторит сам.
    private static IResult LayoutBusy() =>
        Results.Conflict(new { Error = CommonErrorCodeNames.ConcurrentChange, Code = CommonErrorCodeNames.ConcurrentChange });
}
