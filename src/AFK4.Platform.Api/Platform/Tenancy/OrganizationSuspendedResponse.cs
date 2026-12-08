using AFK4.Shared.Contracts.Identity;

namespace AFK4.Platform.Api.Platform.Tenancy;

/// <summary>Тело 403 для приостановленной организации: одно для маршрутов, middleware и установки ПК.</summary>
public sealed record OrganizationSuspendedResponse(string Error, string Status, string? Reason)
{
    public static OrganizationSuspendedResponse From(OrganizationStatusSnapshot snapshot) =>
        new(OrganizationSuspendedErrorNames.Error, snapshot.Status, snapshot.Reason);
}
