using System.Text.Json;
using AFK4.Platform.Api.Platform.Tenancy;

namespace AFK4.Platform.Api.Identity;

/// <summary>
/// Пометка на маршруте: приостановленному клубу это по-прежнему можно. Этим не начинают новое, а
/// доводят начатое (расчёт идущего сеанса, закрытие смены, отмена) или занимаются своим аккаунтом.
/// </summary>
public sealed class WorksWhenClubSuspendedAttribute : Attribute;

public static class SuspendedClubRoutes
{
    public static TBuilder WorksWhenClubSuspended<TBuilder>(this TBuilder builder)
        where TBuilder : IEndpointConventionBuilder
    {
        builder.WithMetadata(new WorksWhenClubSuspendedAttribute());
        return builder;
    }
}

public sealed class OrganizationSuspensionMiddleware(RequestDelegate next)
{
    private const string PersonScopePath = "/api/me";

    private static readonly HashSet<string> MutatingMethods = new(StringComparer.OrdinalIgnoreCase)
    {
        HttpMethods.Post,
        HttpMethods.Put,
        HttpMethods.Patch,
        HttpMethods.Delete
    };

    private static readonly JsonSerializerOptions CamelCaseJson = new()
    {
        PropertyNamingPolicy = JsonNamingPolicy.CamelCase
    };

    public async Task InvokeAsync(
        HttpContext httpContext,
        IStaffContextAccessor staffContextAccessor,
        PlayerContextAccessor playerContextAccessor,
        PlatformPersonContextAccessor personContextAccessor,
        EfOrganizationStatusGuard organizationStatusGuard)
    {
        if (MutatingMethods.Contains(httpContext.Request.Method)
            && ClubOfRequest(httpContext, staffContextAccessor, playerContextAccessor, personContextAccessor) is { } organizationId
            && !WorksWhileSuspended(httpContext))
        {
            var snapshot = await organizationStatusGuard.GetAsync(organizationId, httpContext.RequestAborted);
            if (snapshot is not null && !snapshot.IsActive)
            {
                httpContext.Response.StatusCode = StatusCodes.Status403Forbidden;
                httpContext.Response.ContentType = "application/json";
                var payload = JsonSerializer.Serialize(OrganizationSuspendedResponse.From(snapshot), CamelCaseJson);
                await httpContext.Response.WriteAsync(payload, httpContext.RequestAborted);
                return;
            }
        }

        await next(httpContext);
    }

    /// <summary>
    /// Клуб, в котором запрос что-то меняет: клуб сотрудника или клуб, выбранный игроком на своём
    /// крае (<c>/api/me</c>). Без клуба сторожить нечего.
    /// </summary>
    private static Guid? ClubOfRequest(
        HttpContext httpContext,
        IStaffContextAccessor staffContextAccessor,
        PlayerContextAccessor playerContextAccessor,
        PlatformPersonContextAccessor personContextAccessor)
    {
        if (staffContextAccessor.Current is { } staff)
        {
            return staff.OrganizationId;
        }

        return httpContext.Request.Path.StartsWithSegments(PersonScopePath, StringComparison.OrdinalIgnoreCase)
            ? playerContextAccessor.Current?.OrganizationId ?? personContextAccessor.Current?.SelectedOrganizationId
            : null;
    }

    // Отмены, помеченные для сетевого запрета, здесь открыты тоже: это один и тот же «возврат начатого».
    private static bool WorksWhileSuspended(HttpContext httpContext) =>
        httpContext.GetEndpoint()?.Metadata.GetMetadata<WorksWhenClubSuspendedAttribute>() is not null
        || httpContext.WorksWhenNetworkBanned();
}
