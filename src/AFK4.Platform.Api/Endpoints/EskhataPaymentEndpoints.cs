using System.Text.Json;
using AFK4.Platform.Api.Billing;
using AFK4.Platform.Api.Data;
using AFK4.Platform.Api.Payments.Eskhata;
using Microsoft.EntityFrameworkCore;
using AFK4.Shared.Contracts.Players;

namespace AFK4.Platform.Api.Endpoints;

// Публичный webhook Eskhata Merchant. Тело БЕЗ подписи — защита только IP allowlist банка,
// поэтому перед зачислением статус ПЕРЕПРОВЕРЯЕТСЯ запросом /orders/status (там наша подпись).
// Идемпотентность — ключ биллинга (intentId); intent.State — лишь короткий путь для повторов.
internal static class EskhataPaymentEndpoints
{
    public static void MapEskhataPaymentEndpoints(this WebApplication app)
    {
        app.MapPost("/api/public/payments/eskhata/webhook", async (
            HttpRequest httpRequest,
            IEskhataMerchantClientFactory clientFactory,
            EfBillingCommandService billingCommandService,
            PlatformDbContext db,
            TimeProvider timeProvider,
            ILoggerFactory loggerFactory,
            CancellationToken ct) =>
        {
            var logger = loggerFactory.CreateLogger(EskhataSettlement.LogCategory);
            string raw;
            using (var reader = new StreamReader(httpRequest.Body))
            {
                raw = await reader.ReadToEndAsync(ct);
            }

            JsonElement data;
            try
            {
                using var doc = JsonDocument.Parse(raw);
                if (doc.RootElement.ValueKind != JsonValueKind.Object)
                {
                    return Results.BadRequest();
                }

                if (!doc.RootElement.TryGetProperty("data", out var dataElement)
                    || dataElement.ValueKind != JsonValueKind.Object)
                {
                    return Results.Ok();
                }
                data = dataElement.Clone();
            }
            catch (JsonException)
            {
                return Results.BadRequest();
            }

            var orderStatus = Text(data, "orderStatus");
            var invoiceId = Text(data, "invoiceId");
            var orderId = Text(data, "orderId");
            if (orderStatus != "COMPLETED" || string.IsNullOrEmpty(invoiceId) || string.IsNullOrEmpty(orderId))
            {
                return Results.Ok(); // ack, не наш случай
            }

            if (!Guid.TryParseExact(invoiceId, "N", out var intentId))
            {
                return Results.Ok();
            }

            var intent = await db.PaymentIntents.SingleOrDefaultAsync(x => x.PaymentIntentId == intentId, ct);
            if (intent is null || intent.Method != TopUpMethodNames.Eskhata)
            {
                return Results.Ok();
            }
            if (intent.GatewayPaymentId != orderId)
            {
                return Results.Ok(); // не совпал заказ → игнор
            }
            if (intent.State == PaymentIntentStateNames.Fulfilled)
            {
                return Results.Ok(); // идемпотентность
            }

            // Перепроверка статуса через API банка (подписанный запрос) перед кредитом.
            var client = await clientFactory.CreateForOrganizationAsync(intent.OrganizationId, ct);
            if (client is null)
            {
                return Results.StatusCode(StatusCodes.Status503ServiceUnavailable);
            }
            var verified = await EskhataSettlement.FetchStatusAsync(client, intent, ct);
            if (verified != "COMPLETED")
            {
                // Вебхук без подписи: «оплачено» в нём, не подтверждённое банком, — повод присмотреться.
                logger.LogWarning(
                    "Eskhata webhook said COMPLETED for {PaymentIntentId}, the bank says {BankStatus}; not credited",
                    intent.PaymentIntentId, verified ?? "no answer");
                return Results.Ok(); // не подтверждено API → без кредита
            }

            // Отменённая игроком заявка тоже зачисляется: QR уже оплачен, деньги у клуба.
            // Не вышло зачислить — 503, чтобы банк повторил; не повторит — подберёт сверка.
            return await EskhataSettlement.SettleConfirmedAsync(billingCommandService, db, intent, timeProvider.GetUtcNow(), logger)
                ? Results.Ok()
                : Results.StatusCode(StatusCodes.Status503ServiceUnavailable);
        }).RequireRateLimiting("payment-webhook");
    }

    private static string? Text(JsonElement data, string name) =>
        data.TryGetProperty(name, out var value) && value.ValueKind == JsonValueKind.String ? value.GetString() : null;
}
