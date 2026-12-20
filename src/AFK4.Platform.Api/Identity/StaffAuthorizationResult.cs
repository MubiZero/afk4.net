using System.Diagnostics.CodeAnalysis;
using AFK4.Shared.Contracts.Common;

namespace AFK4.Platform.Api.Identity;

public sealed record StaffAuthorizationResult(
    bool IsAllowed,
    bool IsAuthenticated,
    StaffContext? StaffContext,
    string? DenialReason)
{
    public static StaffAuthorizationResult Unauthenticated()
    {
        return new StaffAuthorizationResult(false, false, null, "Authentication is required.");
    }

    public static StaffAuthorizationResult Denied(StaffContext context, string reason)
    {
        return new StaffAuthorizationResult(false, true, context, reason);
    }

    public static StaffAuthorizationResult Allowed(StaffContext context)
    {
        return new StaffAuthorizationResult(true, true, context, null);
    }

    /// <summary>
    /// Единственное место, где отказ сотруднику превращается в ответ: 401, если не вошёл, 403, если
    /// нет права. Когда отказа нет, <see cref="StaffContext"/> гарантированно заполнен.
    /// </summary>
    [MemberNotNullWhen(false, nameof(StaffContext))]
    public bool TryDeny([NotNullWhen(true)] out IResult? denial)
    {
        if (!IsAuthenticated || StaffContext is null)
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

    /// <summary>Сотрудник работает только со своей организацией: чужой OrganizationId в запросе это 400.</summary>
    [MemberNotNullWhen(false, nameof(StaffContext))]
    public bool TryRejectOrganization(Guid requestOrganizationId, [NotNullWhen(true)] out IResult? rejection)
    {
        if (requestOrganizationId != StaffContext!.OrganizationId)
        {
            rejection = Results.BadRequest(new { Error = "OrganizationId must match the authenticated staff organization.", Code = CommonErrorCodeNames.OrganizationMismatch });
            return true;
        }

        rejection = null;
        return false;
    }
}
