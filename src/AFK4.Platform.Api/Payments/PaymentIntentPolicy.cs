using AFK4.Platform.Api.Data;
using AFK4.Shared.Contracts.Players;

namespace AFK4.Platform.Api.Payments;

/// <summary>
/// Срок неоплаченной заявки на пополнение. Список кошелька, повтор запроса, проведение оплаты и
/// сверка с банком считают её просроченной одинаково: иначе игрок видел бы «просрочена» у заявки,
/// которую касса ещё готова провести.
/// </summary>
public static class PaymentIntentPolicy
{
    public static readonly TimeSpan PendingLifetime = TimeSpan.FromHours(24);

    public static bool IsExpired(PaymentIntentEntity intent, DateTimeOffset now) =>
        intent.State == PaymentIntentStateNames.Pending && intent.CreatedAtUtc < now - PendingLifetime;
}
