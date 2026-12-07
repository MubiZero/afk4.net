using AFK4.Platform.Api.Billing;
using AFK4.Platform.Api.Data;
using AFK4.Platform.Api.Identity;
using AFK4.Platform.Api.Payments.Eskhata;
using AFK4.Shared.Contracts.Payments;
using AFK4.Shared.Contracts.Players;
using Microsoft.EntityFrameworkCore;

namespace AFK4.Platform.Api.Payments;

public enum PlayerTopUpIntentStatus
{
    Created,

    /// <summary>Повтор той же попытки: отдана уже записанная заявка, новой нет.</summary>
    Replayed,

    BadRequest,

    /// <summary>Онлайн-оплата сейчас невозможна: у клуба нет банка или банк не завёл заказ.</summary>
    Conflict
}

public sealed record PlayerTopUpIntentResult(
    PlayerTopUpIntentStatus Status,
    PlayerTopUpIntentDto? Intent = null,
    string? Error = null);

/// <summary>
/// Заявка игрока на пополнение кошелька: у стойки или онлайн через банк. Кто игрок, его клуб и
/// право клуба на онлайн-пополнение проверяет вызывающий.
/// </summary>
public sealed class PlayerTopUpIntentService(
    PlatformDbContext dbContext,
    IEskhataMerchantClientFactory eskhataClientFactory,
    TimeProvider timeProvider)
{
    /// <summary>
    /// Ошибка запроса или null. Отдельно от создания, чтобы вызывающий мог отказать кривому запросу
    /// раньше, чем заведёт гостю карточку клуба.
    /// </summary>
    public static string? Validate(PlayerTopUpIntentRequest request)
    {
        if (request.AmountMinorUnits <= 0)
        {
            return "Amount must be greater than zero.";
        }

        var method = NormalizeMethod(request.Method);
        return method != "counter" && method != "eskhata"
            ? "Method must be 'counter' or 'eskhata'."
            : null;
    }

    public async Task<PlayerTopUpIntentResult> CreateAsync(
        PlayerContext player,
        PlayerAccountEntity account,
        PlayerTopUpIntentRequest request,
        CancellationToken cancellationToken)
    {
        var validationError = Validate(request);
        if (validationError is not null)
        {
            return new PlayerTopUpIntentResult(PlayerTopUpIntentStatus.BadRequest, Error: validationError);
        }

        var method = NormalizeMethod(request.Method);
        var currencyCode = string.IsNullOrWhiteSpace(request.CurrencyCode)
            ? "TJS"
            : request.CurrencyCode.Trim().ToUpperInvariant();

        // Повтор той же попытки — не вторая заявка. Ответ мог потеряться уже после того, как
        // заявка встала, а для онлайн-оплаты — после того, как банк завёл заказ: второе
        // нажатие давало кассиру вторую ожидающую оплату, а игроку второй счёт в банке.
        var attemptHash = string.IsNullOrWhiteSpace(request.IdempotencyKey)
            ? null
            : BillingCommandIdempotencyKeyHasher.Hash(request.IdempotencyKey);
        if (attemptHash is not null)
        {
            var already = await dbContext.PaymentIntents
                .AsNoTracking()
                .FirstOrDefaultAsync(
                    candidate => candidate.PlayerAccountId == player.PlayerAccountId &&
                        candidate.IdempotencyKeyHash == attemptHash,
                    cancellationToken);
            if (already is not null)
            {
                // Та же заявка и тем же возрастом: сутки спустя повтор попытки видит её
                // просроченной ровно так же, как её видит список кошелька.
                return new PlayerTopUpIntentResult(
                    PlayerTopUpIntentStatus.Replayed,
                    ToDto(
                        already,
                        isExpired: already.State == PaymentIntentStateNames.Pending &&
                            already.CreatedAtUtc < timeProvider.GetUtcNow().AddHours(-24)));
            }
        }

        var intent = new PaymentIntentEntity
        {
            IdempotencyKeyHash = attemptHash,
            PaymentIntentId = Guid.NewGuid(),
            PlayerAccountId = player.PlayerAccountId,
            OrganizationId = player.OrganizationId,
            BranchId = account.HomeBranchId,
            AmountMinorUnits = request.AmountMinorUnits,
            CurrencyCode = currencyCode,
            Purpose = "wallet_topup",
            State = PaymentIntentStateNames.Pending,
            Method = method,
            FulfilledByLedgerEntryId = null,
            CreatedAtUtc = timeProvider.GetUtcNow(),
            FulfilledAtUtc = null
        };

        if (method == "eskhata")
        {
            var eskhataClient = await eskhataClientFactory.CreateForOrganizationAsync(
                intent.OrganizationId, cancellationToken);
            if (eskhataClient is null)
            {
                return Conflict(PaymentIntentErrorCodeNames.OnlinePaymentUnavailable);
            }

            var merchantId = await ResolveEskhataMerchantIdAsync(
                dbContext, intent.OrganizationId, cancellationToken);
            if (merchantId is null)
            {
                return Conflict(PaymentIntentErrorCodeNames.OnlinePaymentUnavailable);
            }

            EskhataCreateOrderResult order;
            try
            {
                order = await eskhataClient.CreateOrderAsync(
                    intent.PaymentIntentId.ToString("N"),
                    intent.AmountMinorUnits,
                    intent.CurrencyCode == "TJS" ? "972" : intent.CurrencyCode,
                    "AFK4 wallet top-up",
                    merchantId.Value,
                    cancellationToken);
            }
            catch (Exception exception) when (exception is HttpRequestException ||
                (exception is TaskCanceledException && !cancellationToken.IsCancellationRequested))
            {
                // Банк отказал в заказе или не ответил за срок клиента (15 с). Самая частая причина при orderTypeId=3 — «отсутствует
                // свободная касса»: кассу выдаёт банк из своего пула, и пул бывает пуст
                // (проверено живой сверкой 24.08.2026, отпускает через полминуты). Это «занято,
                // подождите», а не «сломалось»: пятисотка звала бы человека повторять одно и то
                // же, вместо того чтобы подождать минуту или подойти к стойке.
                //
                // Заявка при этом не сохраняется: платить по ней нечем, а в списке кошелька она
                // выглядела бы как ожидающая оплата.
                return Conflict(PaymentIntentErrorCodeNames.OnlinePaymentBusy);
            }

            intent.GatewayPaymentId = order.OrderId;
            intent.GatewayPayUrl = order.InvoiceUrl;
            intent.GatewayQrPayload = order.Qr;
            intent.GatewayPosId = order.PosId;
        }

        dbContext.PaymentIntents.Add(intent);
        await dbContext.SaveChangesAsync(cancellationToken);

        return new PlayerTopUpIntentResult(PlayerTopUpIntentStatus.Created, ToDto(intent));
    }

    /// <summary>
    /// Заявка на пополнение так, как её видит игрок. Собирается в одном месте: тех же полей
    /// ждут создание, повтор попытки, список и отмена, а копии однажды разъедутся.
    /// </summary>
    public static PlayerTopUpIntentDto ToDto(
        PaymentIntentEntity intent,
        bool isExpired = false) =>
        new(
            intent.PaymentIntentId,
            intent.AmountMinorUnits,
            intent.CurrencyCode,
            intent.State,
            intent.Purpose,
            intent.Method,
            intent.CreatedAtUtc,
            intent.FulfilledAtUtc,
            IsExpired: isExpired,
            PayUrl: intent.GatewayPayUrl,
            Comment: intent.GatewayComment,
            GatewayExpiresAtUtc: intent.GatewayExpiresAtUtc,
            Qr: intent.GatewayQrPayload,
            DeepLink: EskhataDeepLink.FromInvoiceUrl(intent.GatewayPayUrl));

    public static async Task<int?> ResolveEskhataMerchantIdAsync(
        PlatformDbContext db, Guid organizationId, CancellationToken cancellationToken)
    {
        var config = await db.EskhataMerchantConfigs.AsNoTracking()
            .SingleOrDefaultAsync(c => c.OrganizationId == organizationId && c.BranchId == null, cancellationToken);
        return config?.MerchantId;
    }

    private static string NormalizeMethod(string? method) =>
        string.IsNullOrWhiteSpace(method) ? "counter" : method.Trim().ToLowerInvariant();

    private static PlayerTopUpIntentResult Conflict(string error) =>
        new(PlayerTopUpIntentStatus.Conflict, Error: error);
}
