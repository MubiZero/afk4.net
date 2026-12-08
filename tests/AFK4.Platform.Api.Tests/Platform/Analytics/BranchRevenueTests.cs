using AFK4.Platform.Api.Platform.Analytics;
using AFK4.Shared.Contracts.Billing;

namespace AFK4.Platform.Api.Tests.Platform.Analytics;

public sealed class BranchRevenueTests
{
    private static long Impact(string kind, long amount, string? reversed = null) =>
        BranchRevenue.LedgerImpact(kind, amount, reversed);

    [Fact]
    public void Earnings_CountGameChargesDebtPackagesAndNoShows_IgnoreTopUps()
    {
        Assert.Equal(4_000L, Impact(LedgerEntryTypeNames.GameplayCharge, -4_000L));
        Assert.Equal(2_000L, Impact(LedgerEntryTypeNames.PostpaidDebt, 2_000L));
        Assert.Equal(15_000L, Impact(LedgerEntryTypeNames.PackagePurchase, -15_000L));
        Assert.Equal(3_000L, Impact(LedgerEntryTypeNames.ReservationNoShowFee, -3_000L));
        Assert.Equal(0L, Impact(LedgerEntryTypeNames.TopUp, 100_000L));
        // Списание минут пакета денег не несёт: пакет уже посчитан при покупке.
        Assert.Equal(0L, Impact(LedgerEntryTypeNames.PackageConsumption, 0L));
    }

    [Fact]
    public void Refunds_SubtractOnlyWhatWasRevenue()
    {
        Assert.Equal(-500L, Impact(LedgerEntryTypeNames.Refund, 500L, LedgerEntryTypeNames.GameplayCharge));
        Assert.Equal(-15_000L, Impact(LedgerEntryTypeNames.Refund, 15_000L, LedgerEntryTypeNames.PackagePurchase));
        Assert.Equal(-3_000L, Impact(LedgerEntryTypeNames.Refund, 3_000L, LedgerEntryTypeNames.ReservationNoShowFee));
        // Возврат пополнения, сторно кешбэка и снятие заморозки брони выручкой не были.
        Assert.Equal(0L, Impact(LedgerEntryTypeNames.Refund, -1_000L, LedgerEntryTypeNames.TopUp));
        Assert.Equal(0L, Impact(LedgerEntryTypeNames.Reversal, -200L, LedgerEntryTypeNames.Cashback));
        Assert.Equal(0L, Impact(LedgerEntryTypeNames.Reversal, 3_000L, LedgerEntryTypeNames.ReservationHold));
        Assert.Equal(0L, Impact(LedgerEntryTypeNames.Refund, 500L));
    }

    [Fact]
    public void NoShowRefund_GoesToTheNoShowLine()
    {
        Assert.True(BranchRevenue.IsNoShow(LedgerEntryTypeNames.ReservationNoShowFee, null));
        Assert.True(BranchRevenue.IsNoShow(LedgerEntryTypeNames.Refund, LedgerEntryTypeNames.ReservationNoShowFee));
        Assert.False(BranchRevenue.IsNoShow(LedgerEntryTypeNames.Refund, LedgerEntryTypeNames.PackagePurchase));
    }

    [Fact]
    public void TournamentFees_AreRevenue_TheirRefundsAndMoneyPrizesAreSubtracted()
    {
        Assert.Equal(5_000L, Impact(LedgerEntryTypeNames.TournamentEntryFee, -5_000L));
        // Возврат взноса пишется своим типом, без ссылки на запись взноса.
        Assert.Equal(-5_000L, Impact(LedgerEntryTypeNames.TournamentEntryRefund, 5_000L));
        Assert.Equal(-2_000L, Impact(LedgerEntryTypeNames.TournamentPrize, 2_000L));
        // Ручной возврат записи взноса идёт по общему правилу возвратов.
        Assert.Equal(-5_000L, Impact(LedgerEntryTypeNames.Refund, 5_000L, LedgerEntryTypeNames.TournamentEntryFee));
        Assert.True(BranchRevenue.IsTournament(LedgerEntryTypeNames.TournamentEntryFee, null));
        Assert.True(BranchRevenue.IsTournament(LedgerEntryTypeNames.TournamentEntryRefund, null));
        Assert.True(BranchRevenue.IsTournament(LedgerEntryTypeNames.TournamentPrize, null));
        Assert.True(BranchRevenue.IsTournament(LedgerEntryTypeNames.Refund, LedgerEntryTypeNames.TournamentEntryFee));
        Assert.False(BranchRevenue.IsTournament(LedgerEntryTypeNames.GameplayCharge, null));
    }

    [Fact]
    public void NegativePostpaidDebt_IsARepayment_NotRevenue()
    {
        // Погашение долга приходит той же строкой с отрицательной суммой — это не выручка суток,
        // выручка была зачтена в момент возникновения долга.
        Assert.Equal(0L, Impact(LedgerEntryTypeNames.PostpaidDebt, -2_000L));
    }

    [Fact]
    public void GoodsMovements_CountAPaidSaleOnItsDay_AndItsRefundOnTheRefundDay()
    {
        var paid = DateTimeOffset.Parse("2026-10-20T10:00:00Z");
        var refunded = DateTimeOffset.Parse("2026-10-21T09:00:00Z");

        Assert.Equal([(paid, 3_000L)], BranchRevenue.GoodsMovements(paid, null, 3_000));
        Assert.Equal([(paid, 3_000L), (refunded, -3_000L)], BranchRevenue.GoodsMovements(paid, refunded, 3_000));
        // Неоплаченный чек (черновик, аннулирован) не двигал денег.
        Assert.Empty(BranchRevenue.GoodsMovements(null, null, 3_000));
    }
}
