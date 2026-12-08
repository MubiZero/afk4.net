using AFK4.Platform.Api.Data;
using AFK4.Platform.Api.Identity;
using AFK4.Platform.Api.Payments;
using AFK4.Platform.Api.Payments.Dc;
using AFK4.Platform.Api.Security;
using AFK4.Shared.Contracts.Billing;
using AFK4.Shared.Contracts.Identity;
using AFK4.Shared.Contracts.Payments;
using Microsoft.EntityFrameworkCore;
using AFK4.Shared.Contracts.Players;

namespace AFK4.Platform.Api.Endpoints;

// DC-пополнение в Кассе: кассир заводит намерение → ссылка/QR → игрок платит → кассир
// подтверждает существующим /api/wallet/top-up-intents/{id}/fulfil. Здесь только create + cancel.
internal static class DcTopUpEndpoints
{
    public static void MapDcTopUpEndpoints(this IEndpointRouteBuilder app)
    {
        app.MapPost("branches/{branchId:guid}/pos/dc-topups", async (
            Guid branchId,
            CreateDcTopUpRequest request,
            StaffAuthorizationService authorizationService,
            AesGcmSecretProtector secretProtector,
            PlatformDbContext db,
            TimeProvider timeProvider,
            CancellationToken ct) =>
        {
            var authorization = await authorizationService.RequireBranchPermissionAsync(
                branchId, OrganizationPermissionNames.TopUpWallet, ct);
            if (!authorization.IsAuthenticated) return Results.Unauthorized();
            if (!authorization.IsAllowed) return Results.StatusCode(StatusCodes.Status403Forbidden);

            if (request.AmountMinorUnits <= 0)
                return Results.BadRequest(new { Error = "Amount must be greater than zero." });

            var orgId = authorization.StaffContext!.OrganizationId;
            var config = await db.DcPayLinkConfigs.AsNoTracking()
                .SingleOrDefaultAsync(c => c.OrganizationId == orgId && c.BranchId == null && c.IsActive, ct);
            if (config is null || string.IsNullOrEmpty(config.ReceivingCardEncrypted))
                return Results.Json(new { Error = "dc_not_configured" }, statusCode: StatusCodes.Status409Conflict);

            var player = await db.PlayerAccounts.AsNoTracking()
                .SingleOrDefaultAsync(p => p.PlayerAccountId == request.PlayerAccountId && p.OrganizationId == orgId, ct);
            if (player is null) return Results.NotFound(new { Error = "Player was not found." });

            var currencyCode = CurrencyCodes.NormalizeOrDefault(request.CurrencyCode);

            var intentId = Guid.NewGuid();
            var reference = intentId.ToString("N")[..8];
            var comment = DcPayLink.BuildComment(config.CommentTemplate, reference);
            var card = secretProtector.Unprotect(config.ReceivingCardEncrypted);
            var payUrl = DcPayLink.BuildUrl(card, request.AmountMinorUnits, comment);

            var now = timeProvider.GetUtcNow();
            var intent = new PaymentIntentEntity
            {
                PaymentIntentId = intentId,
                PlayerAccountId = request.PlayerAccountId,
                OrganizationId = orgId,
                BranchId = branchId,
                AmountMinorUnits = request.AmountMinorUnits,
                CurrencyCode = currencyCode,
                Purpose = "wallet_topup",
                State = PaymentIntentStateNames.Pending,
                Method = TopUpMethodNames.Dc,
                GatewayPayUrl = payUrl,
                GatewayComment = comment,
                CreatedAtUtc = now
            };
            db.PaymentIntents.Add(intent);
            await db.SaveChangesAsync(ct);

            return Results.Ok(new DcTopUpDto(
                intentId, payUrl, comment, request.AmountMinorUnits, currencyCode, config.CardLast4));
        });

        app.MapPost("branches/{branchId:guid}/pos/dc-topups/{intentId:guid}/cancel", async (
            Guid branchId,
            Guid intentId,
            StaffAuthorizationService authorizationService,
            PlatformDbContext db,
            CancellationToken ct) =>
        {
            var authorization = await authorizationService.RequireBranchPermissionAsync(
                branchId, OrganizationPermissionNames.TopUpWallet, ct);
            if (!authorization.IsAuthenticated) return Results.Unauthorized();
            if (!authorization.IsAllowed) return Results.StatusCode(StatusCodes.Status403Forbidden);

            var orgId = authorization.StaffContext!.OrganizationId;
            var intent = await db.PaymentIntents.SingleOrDefaultAsync(
                i => i.PaymentIntentId == intentId && i.OrganizationId == orgId && i.BranchId == branchId, ct);
            if (intent is null || intent.Method != TopUpMethodNames.Dc)
                return Results.NotFound(new { Error = "DC top-up was not found." });
            // Условие «всё ещё ожидает» — часть самой записи: отдельная проверка перед ней оставляла
            // зазор, в который помещалось завершение со стойки.
            if (!await PaymentIntentClaim.TryMoveFromPendingAsync(
                    db, intent, PaymentIntentClaim.Cancelled, null, ct))
                return Results.Conflict(new { Error = "Only a pending DC top-up can be cancelled." });

            return Results.NoContent();
        });
    }
}
