namespace AFK4.Platform.Api.Platform.Identity;

public sealed class PlatformAdminAuthorizationService(PlatformAdminContextAccessor contextAccessor)
{
    public PlatformAdminAuthorizationResult RequirePermission(string permission) => RequireAnyPermission(permission);

    /// <summary>Хватает любого из прав: для чтения, нужного нескольким действиям с разными правами.</summary>
    public PlatformAdminAuthorizationResult RequireAnyPermission(params string[] permissions)
    {
        var context = contextAccessor.Current;

        if (context is null)
        {
            return PlatformAdminAuthorizationResult.Unauthenticated();
        }

        if (!permissions.Any(context.Permissions.Contains))
        {
            return PlatformAdminAuthorizationResult.Denied(
                context,
                "Platform admin does not have the required permission.");
        }

        return PlatformAdminAuthorizationResult.Allowed(context);
    }

    public PlatformAdminAuthorizationResult RequireAuthenticated()
    {
        var context = contextAccessor.Current;
        return context is null
            ? PlatformAdminAuthorizationResult.Unauthenticated()
            : PlatformAdminAuthorizationResult.Allowed(context);
    }
}
