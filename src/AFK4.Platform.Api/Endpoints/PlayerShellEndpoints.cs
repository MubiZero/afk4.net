using AFK4.Platform.Api.Data;
using AFK4.Platform.Api.Devices;
using AFK4.Platform.Api.Identity;
using AFK4.Platform.Api.Platform.Tenancy;
using AFK4.Platform.Api.Players;
using AFK4.Platform.Api.Security;
using AFK4.Shared.Contracts.Devices;
using AFK4.Shared.Contracts.Players;
using Microsoft.EntityFrameworkCore;

namespace AFK4.Platform.Api.Endpoints;

/// <summary>
/// Путь игрока за ПК (docs/design/2026-12-20-player-shell-journey.md): «Мои настройки» и входы в
/// лаунчеры живут у аккаунта AFK4, а не у клуба. Игрок читает и правит их своим токеном (с ПК —
/// токеном, привязанным к этому ПК), агент снимает и возвращает входы ключом устройства.
/// </summary>
internal static class PlayerShellEndpoints
{
    public static void MapPlayerShellEndpoints(this WebApplication app)
    {
        MapPreferences(app);
        MapMySignIns(app);
        MapDevice(app);
    }

    private static void MapPreferences(WebApplication app)
    {
        app.MapGet(PlayerShellPreferencesRoutes.Preferences, async (
            PlatformPersonContextAccessor personContextAccessor,
            PlatformDbContext dbContext,
            CancellationToken cancellationToken) =>
        {
            if (personContextAccessor.Current is not { } context)
            {
                return Results.Unauthorized();
            }

            var entity = await dbContext.PlayerShellPreferences.AsNoTracking()
                .SingleOrDefaultAsync(row => row.PlatformPersonId == context.PlatformPersonId, cancellationToken);
            return Results.Ok(PlayerShellPreferences.ToDto(entity));
        }).RequireRateLimiting("player-me");

        // Настройки заменяются целиком: что не прислано — «как у клуба». Выключенное согласие стирает
        // сохранённые входы в лаунчеры тем же сохранением.
        app.MapPut(PlayerShellPreferencesRoutes.Preferences, async (
            UpdatePlayerShellPreferencesRequest request,
            PlatformPersonContextAccessor personContextAccessor,
            PlatformDbContext dbContext,
            TimeProvider timeProvider,
            CancellationToken cancellationToken) =>
        {
            if (personContextAccessor.Current is not { } context)
            {
                return Results.Unauthorized();
            }

            if (PlayerShellPreferences.Validate(request) is not null)
            {
                return Results.BadRequest(new { error = PlayerShellPreferencesErrorCodeNames.InvalidPreferences });
            }

            var entity = await PlayerShellPreferences.ApplyAsync(
                dbContext, context.PlatformPersonId, request, timeProvider.GetUtcNow(), cancellationToken);
            await dbContext.SaveChangesAsync(cancellationToken);
            return Results.Ok(PlayerShellPreferences.ToDto(entity));
        }).RequireRateLimiting("player-me");
    }

    private static void MapMySignIns(WebApplication app)
    {
        // Что сохранено, без самого тела: тело видит только агент на ПК этого игрока.
        app.MapGet(LauncherSignInRoutes.Mine, async (
            PlatformPersonContextAccessor personContextAccessor,
            PlatformDbContext dbContext,
            CancellationToken cancellationToken) =>
        {
            if (personContextAccessor.Current is not { } context)
            {
                return Results.Unauthorized();
            }

            var rows = await dbContext.PlayerLauncherSignIns.AsNoTracking()
                .Where(row => row.PlatformPersonId == context.PlatformPersonId)
                .OrderBy(row => row.Launcher)
                .Select(row => new { row.Launcher, row.CapturedAtUtc, row.CapturedOrganizationId })
                .ToListAsync(cancellationToken);
            var organizationIds = rows.Select(row => row.CapturedOrganizationId).Distinct().ToList();
            var clubNames = await dbContext.Organizations.AsNoTracking()
                .Where(organization => organizationIds.Contains(organization.OrganizationId))
                .ToDictionaryAsync(organization => organization.OrganizationId, organization => organization.Name, cancellationToken);
            return Results.Ok(rows
                .Select(row => new PlayerLauncherSignInDto(
                    row.Launcher, row.CapturedAtUtc, clubNames.GetValueOrDefault(row.CapturedOrganizationId)))
                .ToList());
        }).RequireRateLimiting("player-me");

        // «Забыть» — это отказ от своего, а не новое действие: работает и под сетевым запретом.
        app.MapDelete(LauncherSignInRoutes.Mine + "/{launcher}", async (
            string launcher,
            PlatformPersonContextAccessor personContextAccessor,
            PlatformDbContext dbContext,
            CancellationToken cancellationToken) =>
        {
            if (personContextAccessor.Current is not { } context)
            {
                return Results.Unauthorized();
            }

            var row = await dbContext.PlayerLauncherSignIns.SingleOrDefaultAsync(
                candidate => candidate.PlatformPersonId == context.PlatformPersonId && candidate.Launcher == launcher,
                cancellationToken);
            if (row is not null)
            {
                dbContext.PlayerLauncherSignIns.Remove(row);
                await dbContext.SaveChangesAsync(cancellationToken);
            }

            return Results.NoContent();
        }).RequireRateLimiting("player-me").WorksWhenNetworkBanned();

        app.MapDelete(LauncherSignInRoutes.Mine, async (
            PlatformPersonContextAccessor personContextAccessor,
            PlatformDbContext dbContext,
            CancellationToken cancellationToken) =>
        {
            if (personContextAccessor.Current is not { } context)
            {
                return Results.Unauthorized();
            }

            dbContext.PlayerLauncherSignIns.RemoveRange(
                dbContext.PlayerLauncherSignIns.Where(row => row.PlatformPersonId == context.PlatformPersonId));
            await dbContext.SaveChangesAsync(cancellationToken);
            return Results.NoContent();
        }).RequireRateLimiting("player-me").WorksWhenNetworkBanned();
    }

    private static void MapDevice(WebApplication app)
    {
        // Агент в начале сессии: что вернуть на ПК. Любое «нельзя» (гость, нет согласия, клуб не
        // помнит лаунчер, чужая или закончившаяся сессия) — пустой список, а не ошибка: агенту
        // нечего с ней делать, кроме как начать с чистого лаунчера.
        app.MapGet(LauncherSignInRoutes.DeviceTemplate, async (
            Guid deviceId,
            Guid organizationId,
            Guid branchId,
            Guid sessionId,
            HttpContext httpContext,
            IDeviceCredentialValidator credentialValidator,
            EfOrganizationStatusGuard organizationStatusGuard,
            PlatformDbContext dbContext,
            CancellationToken cancellationToken) =>
        {
            var credentialSecret = httpContext.Request.Headers[DeviceCredentialHeaders.CredentialSecret].SingleOrDefault();
            if (!credentialValidator.ValidateApproved(organizationId, branchId, deviceId, credentialSecret))
            {
                return Results.Unauthorized();
            }

            var suspended = await organizationStatusGuard.RequireActiveAsync(organizationId, cancellationToken);
            if (suspended is not null)
            {
                return suspended;
            }

            return Results.Ok(await LauncherSignIns.ForDeviceAsync(
                dbContext,
                () => httpContext.RequestServices.GetRequiredService<AesGcmSecretProtector>(),
                deviceId,
                organizationId,
                branchId,
                sessionId,
                cancellationToken));
        });

        // Агент после сессии: снятые входы. Ответы:
        // 204 — сохранено (или стёрто, если тело null);
        // 400 unknown_launcher — лаунчер не из LauncherSignInNames или повторён; 400 без кода — тело не base64;
        // 413 payload_too_large — тело больше LauncherSignInLimits.MaxPayloadBytes;
        // 409 session_not_on_device — сессии нет, или она другого ПК, филиала или клуба;
        // 403 not_allowed — гость, игрок не согласился, клуб не помнит лаунчер, окно после конца
        //     сессии прошло. Повторять незачем: агент выбрасывает тело, на диске ПК оно не остаётся.
        // Тело не пишется ни в журнал, ни в аудит.
        app.MapPut(LauncherSignInRoutes.DeviceTemplate, async (
            Guid deviceId,
            CaptureDeviceLauncherSignInsRequest request,
            HttpContext httpContext,
            IDeviceCredentialValidator credentialValidator,
            EfOrganizationStatusGuard organizationStatusGuard,
            PlatformDbContext dbContext,
            AesGcmSecretProtector protector,
            TimeProvider timeProvider,
            CancellationToken cancellationToken) =>
        {
            var credentialSecret = httpContext.Request.Headers[DeviceCredentialHeaders.CredentialSecret].SingleOrDefault();
            if (!credentialValidator.ValidateApproved(request.OrganizationId, request.BranchId, deviceId, credentialSecret))
            {
                return Results.Unauthorized();
            }

            var items = request.Items ?? [];
            if (items.Any(item => item is null || !LauncherSignInNames.All.Contains(item.Launcher))
                || items.Select(item => item.Launcher).Distinct().Count() != items.Count)
            {
                return Results.BadRequest(new { Error = "Unknown or repeated launcher.", Code = LauncherSignInErrorCodeNames.UnknownLauncher });
            }

            foreach (var item in items)
            {
                if (item.PayloadBase64 is null)
                {
                    continue;
                }

                var size = LauncherSignIns.DecodedLength(item.PayloadBase64);
                if (size is null)
                {
                    return Results.BadRequest(new { Error = "PayloadBase64 must be base64." });
                }

                if (size > LauncherSignInLimits.MaxPayloadBytes)
                {
                    return Results.Json(
                        new { Error = $"A sign-in is at most {LauncherSignInLimits.MaxPayloadBytes} bytes.", Code = LauncherSignInErrorCodeNames.PayloadTooLarge },
                        statusCode: StatusCodes.Status413PayloadTooLarge);
                }
            }

            var suspended = await organizationStatusGuard.RequireActiveAsync(request.OrganizationId, cancellationToken);
            if (suspended is not null)
            {
                return suspended;
            }

            var now = timeProvider.GetUtcNow();
            var normalized = request with { Items = items };
            var (decision, platformPersonId) = await LauncherSignIns.DecideCaptureAsync(
                dbContext, deviceId, normalized, now, cancellationToken);
            switch (decision)
            {
                case LauncherSignIns.CaptureDecision.SessionNotOnDevice:
                    return Results.Conflict(new
                    {
                        Error = "The session is not on this device.",
                        Code = LauncherSignInErrorCodeNames.SessionNotOnDevice
                    });
                case LauncherSignIns.CaptureDecision.NotAllowed:
                    return Results.Json(
                        new { Error = "Sign-ins of this session are not kept.", Code = LauncherSignInErrorCodeNames.NotAllowed },
                        statusCode: StatusCodes.Status403Forbidden);
            }

            await LauncherSignIns.StoreAsync(dbContext, protector, platformPersonId, deviceId, normalized, now, cancellationToken);
            await dbContext.SaveChangesAsync(cancellationToken);
            return Results.NoContent();
        });
    }
}
