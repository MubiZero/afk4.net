namespace AFK4.Platform.Api.Platform.Tenancy;

public static class OrganizationStatusGuardExtensions
{
    public static async Task<IResult?> RequireActiveAsync(
        this EfOrganizationStatusGuard guard,
        Guid organizationId,
        CancellationToken cancellationToken)
    {
        var snapshot = await guard.GetAsync(organizationId, cancellationToken);
        if (snapshot is null || snapshot.IsActive)
        {
            return null;
        }

        return Results.Json(
            OrganizationSuspendedResponse.From(snapshot),
            statusCode: StatusCodes.Status403Forbidden);
    }
}
