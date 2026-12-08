using AFK4.Platform.Api.Data;
using AFK4.Platform.Api.Platform.Billing;
using AFK4.Shared.Contracts.Platform.Billing;

namespace AFK4.Platform.Api.Tests.Platform;

public sealed class SubscriptionPricingTests
{
    private static readonly DateTimeOffset Now = DateTimeOffset.Parse("2026-12-08T10:00:00Z");

    [Fact]
    public void MonthlyAmount_MonthlyPlanWithPercentDiscount()
    {
        var subscription = new OrganizationSubscriptionEntity
        {
            AmountMinorUnits = 100_000, BillingInterval = BillingIntervalNames.Monthly, DiscountPercent = 25
        };

        Assert.Equal(75_000, SubscriptionPricing.MonthlyAmount(subscription, Now));
    }

    [Fact]
    public void MonthlyAmount_YearlyPlanDividesPriceAndFixedDiscountByTwelve()
    {
        var subscription = new OrganizationSubscriptionEntity
        {
            AmountMinorUnits = 1_200_000, BillingInterval = BillingIntervalNames.Yearly, DiscountAmountMinorUnits = 120_000
        };

        Assert.Equal(90_000, SubscriptionPricing.MonthlyAmount(subscription, Now));
    }

    [Fact]
    public void MonthlyAmount_ExpiredDiscountIsIgnored()
    {
        var subscription = new OrganizationSubscriptionEntity
        {
            AmountMinorUnits = 100_000,
            BillingInterval = BillingIntervalNames.Monthly,
            DiscountPercent = 50,
            DiscountUntilUtc = Now.AddDays(-1)
        };

        Assert.Equal(100_000, SubscriptionPricing.MonthlyAmount(subscription, Now));
        Assert.Equal(0, SubscriptionPricing.PeriodDiscount(subscription, 100_000, Now));
    }
}
