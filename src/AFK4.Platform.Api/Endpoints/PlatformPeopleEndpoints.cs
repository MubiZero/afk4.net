using AFK4.Platform.Api.Audit;
using AFK4.Platform.Api.Data;
using AFK4.Platform.Api.Identity;
using AFK4.Platform.Api.Platform.Identity;
using AFK4.Shared.Contracts.Identity;
using AFK4.Shared.Contracts.Platform.Auth;
using AFK4.Shared.Contracts.Platform.People;
using Microsoft.EntityFrameworkCore;
using static AFK4.Platform.Api.Endpoints.EndpointHelpers;

namespace AFK4.Platform.Api.Endpoints;

/// <summary>
/// Сетевой запрет человеку — единственное, что платформа решает о живом игроке, а не о клубе.
///
/// Клубное решение остаётся клубным: клуб закрывает у себя карточку, и дальше его слово не идёт.
/// Обратное — клуб, закрывающий человеку вход к конкурентам — и было бы той утечкой контроля,
/// ради которой личность отделена от клубного счёта.
///
/// Человека здесь находят по точному номеру и никак иначе: список людей сети — это ровно то,
/// чего в панели платформы быть не должно.
/// </summary>
public static class PlatformPeopleEndpoints
{
    private const int MaxReasonLength = 512;

    public static void MapPlatformPeopleEndpoints(this WebApplication app)
    {
        app.MapPost("/api/platform/people/lookup", async (
            NetworkPersonLookupRequest request,
            PlatformAdminAuthorizationService authorizationService,
            PlatformDbContext dbContext,
            IAuditRecordWriter auditRecordWriter,
            CancellationToken cancellationToken) =>
        {
            var authorization = authorizationService.RequireAnyPermission(
                PlatformAdminPermissionNames.ManageNetworkBans, PlatformAdminPermissionNames.ChangePersonPhone);
            if (authorization.TryDeny(out var denial)) return denial;

            var normalized = PhoneNumberNormalizer.Normalize(request.PhoneNumber);
            if (normalized is null)
            {
                return Results.BadRequest(new { error = PhoneVerificationErrorCodeNames.InvalidPhone });
            }

            var phoneNumber = PhoneNumberNormalizer.ToE164(normalized);
            var person = await dbContext.PlatformPersons
                .AsNoTracking()
                .SingleOrDefaultAsync(candidate => candidate.PhoneNumber == phoneNumber, cancellationToken);

            await WriteAuditAsync(
                auditRecordWriter, authorization, AuditActionNames.LookupNetworkPerson,
                person?.PlatformPersonId, person is null ? AuditOutcome.Denied : AuditOutcome.Succeeded,
                new { Phone = phoneNumber }, cancellationToken);

            return person is null ? Results.NotFound() : Results.Ok(ToDto(person));
        });

        app.MapPost("/api/platform/people/{platformPersonId:guid}/network-ban", async (
            Guid platformPersonId,
            SetNetworkBanRequest request,
            PlatformAdminAuthorizationService authorizationService,
            PlatformDbContext dbContext,
            TimeProvider timeProvider,
            IAuditRecordWriter auditRecordWriter,
            CancellationToken cancellationToken) =>
        {
            var authorization = authorizationService.RequirePermission(PlatformAdminPermissionNames.ManageNetworkBans);
            if (authorization.TryDeny(out var denial))
            {
                if (authorization.IsAuthenticated)
                {
                    await WriteAuditAsync(
                        auditRecordWriter, authorization, AuditActionNames.SetNetworkBan, platformPersonId,
                        AuditOutcome.Denied, new { authorization.DenialReason }, cancellationToken);
                }

                return denial;
            }

            // Причина обязательна: через месяц запрет без неё некому объяснить и не на каком
            // основании снять — а снимать его придётся живому человеку у стойки.
            var reason = request.Reason?.Trim();
            if (string.IsNullOrEmpty(reason) || reason.Length > MaxReasonLength)
            {
                return Results.BadRequest(new { error = "invalid_reason" });
            }

            var person = await dbContext.PlatformPersons.SingleOrDefaultAsync(
                candidate => candidate.PlatformPersonId == platformPersonId, cancellationToken);
            if (person is null) return Results.NotFound();

            // Повторный запрет не переписывает дату: «под запретом с 20 августа» — это факт, а не
            // последнее нажатие кнопки.
            if (person.NetworkBanAtUtc is null)
            {
                var now = timeProvider.GetUtcNow();
                person.NetworkBanAtUtc = now;
                person.NetworkBanReason = reason;
                person.UpdatedAtUtc = now;
                await dbContext.SaveChangesAsync(cancellationToken);
            }

            await WriteAuditAsync(
                auditRecordWriter, authorization, AuditActionNames.SetNetworkBan, platformPersonId,
                AuditOutcome.Succeeded, new { Reason = person.NetworkBanReason }, cancellationToken);

            return Results.Ok(ToDto(person));
        });

        app.MapDelete("/api/platform/people/{platformPersonId:guid}/network-ban", async (
            Guid platformPersonId,
            PlatformAdminAuthorizationService authorizationService,
            PlatformDbContext dbContext,
            TimeProvider timeProvider,
            IAuditRecordWriter auditRecordWriter,
            CancellationToken cancellationToken) =>
        {
            var authorization = authorizationService.RequirePermission(PlatformAdminPermissionNames.ManageNetworkBans);
            if (authorization.TryDeny(out var denial))
            {
                if (authorization.IsAuthenticated)
                {
                    await WriteAuditAsync(
                        auditRecordWriter, authorization, AuditActionNames.LiftNetworkBan, platformPersonId,
                        AuditOutcome.Denied, new { authorization.DenialReason }, cancellationToken);
                }

                return denial;
            }

            var person = await dbContext.PlatformPersons.SingleOrDefaultAsync(
                candidate => candidate.PlatformPersonId == platformPersonId, cancellationToken);
            if (person is null) return Results.NotFound();

            var liftedReason = person.NetworkBanReason;
            if (person.NetworkBanAtUtc is not null)
            {
                person.NetworkBanAtUtc = null;
                person.NetworkBanReason = null;
                person.UpdatedAtUtc = timeProvider.GetUtcNow();
                await dbContext.SaveChangesAsync(cancellationToken);
            }

            // Причина уходит из карточки, но остаётся в аудите: снятый запрет не должен выглядеть
            // так, будто его никогда не было.
            await WriteAuditAsync(
                auditRecordWriter, authorization, AuditActionNames.LiftNetworkBan, platformPersonId,
                AuditOutcome.Succeeded, new { LiftedReason = liftedReason }, cancellationToken);

            return Results.Ok(ToDto(person));
        });
        // Смена номера поддержкой: человек потерял SIM и подтвердить смену сам не может. Тот же сервис,
        // что у смены в приложении: занятый номер, сессия за ПК и SMS на прежний номер те же.
        app.MapPost("/api/platform/people/{platformPersonId:guid}/phone", async (
            Guid platformPersonId,
            ChangeNetworkPersonPhoneRequest request,
            PlatformAdminAuthorizationService authorizationService,
            PersonPhoneChangeService phoneChange,
            IAuditRecordWriter auditRecordWriter,
            CancellationToken cancellationToken) =>
        {
            var authorization = authorizationService.RequirePermission(PlatformAdminPermissionNames.ChangePersonPhone);
            if (authorization.TryDeny(out var denial))
            {
                if (authorization.IsAuthenticated)
                {
                    await WriteAuditAsync(
                        auditRecordWriter, authorization, AuditActionNames.ChangePersonPhone, platformPersonId,
                        AuditOutcome.Denied, new { authorization.DenialReason }, cancellationToken);
                }

                return denial;
            }

            var reason = request.Reason?.Trim();
            if (string.IsNullOrEmpty(reason) || reason.Length > MaxReasonLength)
            {
                return Results.BadRequest(new { error = "invalid_reason" });
            }

            // Проверку личности делает человек у стойки или на звонке, сервер её не видит. Поэтому
            // отметка обязательна: без неё смена номера была бы передачей аккаунта первому позвонившему.
            if (!request.IdentityConfirmed)
            {
                return Results.BadRequest(new { error = "identity_not_confirmed" });
            }

            var result = await phoneChange.ChangeBySupportAsync(
                platformPersonId,
                request.PhoneNumber,
                reason,
                authorization.PlatformAdminContext?.PlatformAdminUserId,
                cancellationToken);
            return result switch
            {
                { Status: PhoneChangeStatus.Changed, Person: { } person } => Results.Ok(ToDto(person)),
                { Status: PhoneChangeStatus.PersonNotFound } => Results.NotFound(),
                _ => MeEndpoints.PhoneChangeProblem(result),
            };
        });
    }

    private static NetworkPersonDto ToDto(PlatformPersonEntity person) =>
        new(person.PlatformPersonId,
            person.PhoneNumber,
            person.DisplayName,
            person.CreatedAtUtc,
            person.NetworkBanAtUtc,
            person.NetworkBanReason);

    private static Task WriteAuditAsync(
        IAuditRecordWriter auditRecordWriter,
        PlatformAdminAuthorizationResult authorization,
        string action,
        Guid? platformPersonId,
        string outcome,
        object details,
        CancellationToken cancellationToken) =>
        WritePlatformAuditAsync(
            auditRecordWriter,
            Guid.Empty,
            authorization.PlatformAdminContext?.PlatformAdminUserId,
            action,
            "PlatformPerson",
            platformPersonId?.ToString("D"),
            outcome,
            details,
            cancellationToken);
}
