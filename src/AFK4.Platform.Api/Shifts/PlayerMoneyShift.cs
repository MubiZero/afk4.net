using AFK4.Platform.Api.Data;
using AFK4.Shared.Contracts.Shifts;
using Microsoft.EntityFrameworkCore;

namespace AFK4.Platform.Api.Shifts;

/// <summary>
/// Смена, в которую ложатся деньги, двинутые игроком или самой системой, а не кассиром у стойки: взнос в
/// турнир, возврат заказа из магазина. Деньги числятся за сменой, открытой сейчас, как и на стойке
/// (возврат чека), чтобы подписанный отчёт закрытой смены не менялся задним числом.
///
/// Отказать игроку из-за закрытой кассы нельзя, поэтому «open_shift_required» здесь не бывает: без
/// открытой смены берётся последняя открытая до этого момента. Нет и такой (смен у филиала ещё не было) —
/// <c>null</c>, и вызывающий решает сам.
/// </summary>
public static class PlayerMoneyShift
{
    public static async Task<Guid?> ResolveAsync(
        PlatformDbContext dbContext,
        Guid organizationId,
        Guid branchId,
        string currencyCode,
        DateTimeOffset now,
        CancellationToken cancellationToken) =>
        await dbContext.Shifts
            .AsNoTracking()
            .Where(candidate =>
                candidate.OrganizationId == organizationId &&
                candidate.BranchId == branchId &&
                candidate.CurrencyCode == currencyCode &&
                (candidate.State == ShiftStateNames.Open || candidate.OpenedAtUtc <= now))
            .OrderBy(candidate => candidate.State == ShiftStateNames.Open ? 0 : 1)
            .ThenByDescending(candidate => candidate.OpenedAtUtc)
            .Select(candidate => (Guid?)candidate.ShiftId)
            .FirstOrDefaultAsync(cancellationToken);
}
