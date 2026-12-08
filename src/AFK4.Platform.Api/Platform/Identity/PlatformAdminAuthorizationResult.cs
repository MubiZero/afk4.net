using System.Diagnostics.CodeAnalysis;

namespace AFK4.Platform.Api.Platform.Identity;

public sealed record PlatformAdminAuthorizationResult(
    bool IsAuthenticated,
    bool IsAllowed,
    PlatformAdminContext? PlatformAdminContext,
    string? DenialReason)
{
    public static PlatformAdminAuthorizationResult Unauthenticated()
    {
        return new PlatformAdminAuthorizationResult(false, false, null, "No authenticated platform admin context.");
    }

    public static PlatformAdminAuthorizationResult Denied(PlatformAdminContext context, string reason)
    {
        return new PlatformAdminAuthorizationResult(true, false, context, reason);
    }

    public static PlatformAdminAuthorizationResult Allowed(PlatformAdminContext context)
    {
        return new PlatformAdminAuthorizationResult(true, true, context, null);
    }

    /// <summary>401, если админ не вошёл, 403, если нет права. Без отказа контекст админа заполнен.</summary>
    [MemberNotNullWhen(false, nameof(PlatformAdminContext))]
    public bool TryDeny([NotNullWhen(true)] out IResult? denial)
    {
        if (!IsAuthenticated || PlatformAdminContext is null)
        {
            denial = Results.Unauthorized();
            return true;
        }

        if (!IsAllowed)
        {
            denial = Results.StatusCode(StatusCodes.Status403Forbidden);
            return true;
        }

        denial = null;
        return false;
    }
}
