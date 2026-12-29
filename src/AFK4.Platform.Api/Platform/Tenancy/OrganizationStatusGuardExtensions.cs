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

        return Refusal(snapshot);
    }

    /// <summary>
    /// Связь с ПК (сердцебиение, итоги команд, сверка сессий): приостановленному клубу открыта — идущие сессии
    /// надо довести и рассчитать, а молчащий ПК выглядел бы на карте «нет связи». Уходящему клубу — отказ.
    /// </summary>
    public static IResult? RefuseDeviceLink(this OrganizationStatusSnapshot? snapshot) =>
        snapshot is null || snapshot.IsActive || snapshot.IsSuspended ? null : Refusal(snapshot);

    private static IResult Refusal(OrganizationStatusSnapshot snapshot) =>
        Results.Json(OrganizationSuspendedResponse.From(snapshot), statusCode: StatusCodes.Status403Forbidden);
}
