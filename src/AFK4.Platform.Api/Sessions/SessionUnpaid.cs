using AFK4.Platform.Api.Billing;
using AFK4.Platform.Api.Data;
using AFK4.Shared.Contracts.Pos;
using Microsoft.EntityFrameworkCore;

namespace AFK4.Platform.Api.Sessions;

/// <summary>Сколько за сессию и бар при ней ещё не заплачено — один расчёт на «Закончить» и на вопрос перед ним.</summary>
internal static class SessionUnpaid
{
    public static async Task<long> ComputeAsync(
        PlatformDbContext dbContext,
        ISessionBillingService sessionBillingService,
        Guid sessionId,
        DateTimeOffset now,
        CancellationToken cancellationToken)
    {
        var time = await sessionBillingService.ComputeCheckoutChargeAsync(sessionId, now, cancellationToken);
        var bar = await dbContext.PosSales
            .Where(sale => sale.SessionId == sessionId &&
                (sale.State == PosSaleStateNames.Draft || sale.State == PosSaleStateNames.PendingPayment))
            .SumAsync(sale => (long?)sale.TotalMinorUnits, cancellationToken) ?? 0;

        return (time.Succeeded ? time.AmountMinorUnits : 0) + bar;
    }
}
