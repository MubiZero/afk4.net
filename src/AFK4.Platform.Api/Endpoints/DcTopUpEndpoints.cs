using AFK4.Platform.Api.Data;
using AFK4.Platform.Api.Identity;
using AFK4.Platform.Api.Payments;
using AFK4.Platform.Api.Payments.Dc;
using AFK4.Platform.Api.Platform.Idempotency;
using AFK4.Platform.Api.Security;
using AFK4.Shared.Contracts.Billing;
using AFK4.Shared.Contracts.Common;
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
            if (authorization.TryDeny(out var denial)) return denial;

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

            // Повтор той же попытки не заводит вторую заявку: ответ мог потеряться уже после того, как
            // заявка встала, и второе нажатие давало бы кассиру две ожидающие оплаты на одну сумму.
            var attemptHash = string.IsNullOrWhiteSpace(request.IdempotencyKey)
                ? null
                : IdempotencyRules.HashKey(request.IdempotencyKey);
            if (attemptHash is not null)
            {
                var replay = await FindAttemptAsync(db, request.PlayerAccountId, attemptHash, ct);
                if (replay is not null)
                {
                    return ReplayResult(replay, request.AmountMinorUnits, currencyCode, config.CardLast4);
                }
            }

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
                IdempotencyKeyHash = attemptHash,
                CreatedAtUtc = now
            };
            db.PaymentIntents.Add(intent);
            try
            {
                await db.SaveChangesAsync(ct);
            }
            catch (DbUpdateException) when (attemptHash is not null)
            {
                // Два одинаковых нажатия пришли одновременно: уникальный индекс пустил одно.
                db.ChangeTracker.Clear();
                var winner = await FindAttemptAsync(db, request.PlayerAccountId, attemptHash, ct);
                if (winner is null)
                {
                    throw;
                }

                return ReplayResult(winner, request.AmountMinorUnits, currencyCode, config.CardLast4);
            }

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
            if (authorization.TryDeny(out var denial)) return denial;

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

    private static Task<PaymentIntentEntity?> FindAttemptAsync(
        PlatformDbContext db, Guid playerAccountId, string attemptHash, CancellationToken ct) =>
        db.PaymentIntents.AsNoTracking().FirstOrDefaultAsync(
            candidate => candidate.PlayerAccountId == playerAccountId
                && candidate.IdempotencyKeyHash == attemptHash
                && candidate.Method == TopUpMethodNames.Dc,
            ct);

    // Тот же ключ с другой суммой или валютой — не повтор, а другая просьба: молча отдать старую заявку
    // значило бы показать кассиру QR на чужую сумму.
    private static IResult ReplayResult(PaymentIntentEntity intent, long amountMinorUnits, string currencyCode, string cardLast4) =>
        intent.AmountMinorUnits != amountMinorUnits
        || !string.Equals(intent.CurrencyCode, currencyCode, StringComparison.OrdinalIgnoreCase)
            ? Results.Json(new { Error = CommonErrorCodeNames.IdempotencyConflict }, statusCode: StatusCodes.Status409Conflict)
            : Results.Ok(new DcTopUpDto(
                intent.PaymentIntentId,
                intent.GatewayPayUrl ?? string.Empty,
                intent.GatewayComment ?? string.Empty,
                intent.AmountMinorUnits,
                intent.CurrencyCode,
                cardLast4));
}
