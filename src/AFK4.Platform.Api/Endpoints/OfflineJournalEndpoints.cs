using AFK4.Platform.Api.Identity;
using AFK4.Platform.Api.Sessions;
using AFK4.Shared.Contracts.Identity;
using AFK4.Shared.Contracts.Sessions;

namespace AFK4.Platform.Api.Endpoints;

/// <summary>
/// Панель досылает журнал кассы, который вела без интернета (docs/roadmap/offline-front-desk.md). Право —
/// сажать гостей: журнал пишет тот, кто сажал. Ответ называет судьбу каждой записи; Панель убирает из
/// журнала всё, на что пришёл окончательный ответ, — отказанные записи остаются у сервера. Продажа и смена
/// сверх того проверяются своими правами — по записи.
/// </summary>
internal static class OfflineJournalEndpoints
{
    public static void MapOfflineJournalEndpoints(this IEndpointRouteBuilder organizations)
    {
        // Журнал пишет уже случившееся за наличные: отказ приостановленному клубу только потерял бы деньги из учёта.
        organizations.MapPost("branches/{branchId:guid}/offline-journal", async (
            Guid branchId, OfflineJournalUploadRequest request, StaffAuthorizationService authorizationService,
            OfflineJournalIngest ingest, CancellationToken ct) =>
        {
            var authorization = await authorizationService.RequireBranchPermissionAsync(branchId, OrganizationPermissionNames.StartSession, ct);
            if (authorization.TryDeny(out var denial)) return denial;
            // Пустое место в списке нечего ни применять, ни возвращать: у него нет номера, по которому
            // Панель убрала бы запись из своего журнала.
            var records = request.Records?.Where(record => record is not null).ToList();
            if (records is null || records.Count is 0 || request.Records!.Count > OfflineJournalIngest.MaxRecordsPerUpload)
            {
                return Results.BadRequest(new { error = $"Send 1 to {OfflineJournalIngest.MaxRecordsPerUpload} records." });
            }

            var granted = await GrantedAsync(authorizationService, branchId, ct);
            var staff = authorization.StaffContext!;
            return Results.Ok(await ingest.IngestAsync(staff.OrganizationId, branchId, staff.StaffUserId, records, granted, ct));
        }).WorksWhenClubSuspended();

        organizations.MapGet("branches/{branchId:guid}/offline-journal/rejected", async (
            Guid branchId, StaffAuthorizationService authorizationService, OfflineJournalIngest ingest, CancellationToken ct) =>
        {
            var authorization = await authorizationService.RequireBranchPermissionAsync(branchId, OrganizationPermissionNames.StartSession, ct);
            if (authorization.TryDeny(out var denial)) return denial;
            return Results.Ok(await ingest.ListRejectedAsync(authorization.StaffContext!.OrganizationId, branchId, ct));
        });

        organizations.MapPost("branches/{branchId:guid}/offline-journal/{recordId}/apply", async (
            Guid branchId, string recordId, StaffAuthorizationService authorizationService, OfflineJournalIngest ingest, CancellationToken ct) =>
        {
            var authorization = await authorizationService.RequireBranchPermissionAsync(branchId, OrganizationPermissionNames.StartSession, ct);
            if (authorization.TryDeny(out var denial)) return denial;
            var granted = await GrantedAsync(authorizationService, branchId, ct);
            var staff = authorization.StaffContext!;
            var result = await ingest.CarryIntoOpenShiftAsync(staff.OrganizationId, branchId, staff.StaffUserId, recordId, granted, ct);
            return result is null ? Results.NotFound() : Results.Ok(result);
        }).WorksWhenClubSuspended();

        organizations.MapPost("branches/{branchId:guid}/offline-journal/{recordId}/dismiss", async (
            Guid branchId, string recordId, DismissOfflineRecordRequest request, StaffAuthorizationService authorizationService,
            OfflineJournalIngest ingest, CancellationToken ct) =>
        {
            var authorization = await authorizationService.RequireBranchPermissionAsync(branchId, OrganizationPermissionNames.StartSession, ct);
            if (authorization.TryDeny(out var denial)) return denial;
            var reason = request.Reason?.Trim() ?? string.Empty;
            if (reason.Length is 0 or > 200)
            {
                return Results.BadRequest(new { error = "A reason of up to 200 characters is required." });
            }

            var staff = authorization.StaffContext!;
            var result = await ingest.DismissAsync(staff.OrganizationId, branchId, staff.StaffUserId, recordId, reason, ct);
            return result is null ? Results.NotFound() : result.Dismissed ? Results.NoContent() : Results.Conflict(new { error = "Already handled." });
        }).WorksWhenClubSuspended();
    }

    // Продажа и смена — свои права: кто сажает гостей, не обязательно продаёт или сдаёт смену.
    private static async Task<HashSet<string>> GrantedAsync(StaffAuthorizationService authorizationService, Guid branchId, CancellationToken ct)
    {
        var granted = new HashSet<string>(StringComparer.Ordinal);
        foreach (var permission in OfflineJournalIngest.CashPermissions)
        {
            if ((await authorizationService.RequireBranchPermissionAsync(branchId, permission, ct)).IsAllowed) granted.Add(permission);
        }

        return granted;
    }
}
