using AFK4.Shared.Contracts.Platform.Organizations;
using AFK4.Platform.Api.Data;
using AFK4.Shared.Contracts.Platform.Billing;

namespace AFK4.Platform.Api.Platform.Billing;

/// <summary>
/// Сколько клуб платит за подписку: цена плана за период минус согласованная скидка. Счёт, снимок
/// подписок, MRR и пересчёт при смене плана считают это одним правилом, иначе цифры в Панели
/// платформы расходятся со счетом, который получил клуб.
/// </summary>
public static class SubscriptionPricing
{
    /// <summary>Пробную и отменённую подписку не выставляют: ни счётом за период, ни доплатой.</summary>
    public static bool IsBilled(string status) =>
        status is not (SubscriptionStatusNames.Trial or SubscriptionStatusNames.Cancelled);

    /// <summary>Скидка действует, пока не вышел её срок; без срока действует бессрочно.</summary>
    public static bool DiscountApplies(OrganizationSubscriptionEntity subscription, DateTimeOffset now) =>
        subscription.DiscountUntilUtc is null || subscription.DiscountUntilUtc > now;

    /// <summary>Скидка на сумму за период выставления (месяц или год) на момент <paramref name="now"/>.</summary>
    public static long PeriodDiscount(OrganizationSubscriptionEntity subscription, long grossMinorUnits, DateTimeOffset now) =>
        DiscountApplies(subscription, now)
            ? SubscriptionDiscount.Apply(grossMinorUnits, subscription.DiscountPercent, subscription.DiscountAmountMinorUnits)
            : 0;

    /// <summary>
    /// Цена плана за период за вычетом скидки подписки. Действует ли скидка по сроку, решает вызывающий:
    /// пересчёт при смене плана сравнивает две цены под одной и той же скидкой.
    /// </summary>
    public static long Net(OrganizationSubscriptionEntity subscription, long grossMinorUnits) =>
        grossMinorUnits - SubscriptionDiscount.Apply(
            grossMinorUnits, subscription.DiscountPercent, subscription.DiscountAmountMinorUnits);

    /// <summary>Сколько подписка приносит в месяц на момент <paramref name="now"/>: годовой план делится на 12.</summary>
    public static long MonthlyAmount(OrganizationSubscriptionEntity subscription, DateTimeOffset now)
    {
        var yearly = subscription.BillingInterval == BillingIntervalNames.Yearly;
        var gross = yearly ? subscription.AmountMinorUnits / 12 : subscription.AmountMinorUnits;
        if (!DiscountApplies(subscription, now))
        {
            return gross;
        }

        // Фиксированная скидка задана на период выставления; у годового плана её тоже надо
        // привести к месяцу, иначе месячная цена уедет в минус на порядок.
        var fixedDiscount = subscription.DiscountAmountMinorUnits is { } amount
            ? (yearly ? amount / 12 : amount)
            : (long?)null;

        // SubscriptionDiscount.Apply возвращает РАЗМЕР скидки (не итоговую сумму).
        return gross - SubscriptionDiscount.Apply(gross, subscription.DiscountPercent, fixedDiscount);
    }
}
