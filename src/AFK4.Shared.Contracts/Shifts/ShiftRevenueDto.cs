using AFK4.Shared.Contracts.Billing;

namespace AFK4.Shared.Contracts.Shifts;

/// <summary>
/// Чем смена заработала: проданным временем, товаром, удержанной за неявку предоплатой и турнирами.
///
/// <paramref name="NoShow"/> стоит отдельно от <paramref name="Time"/> намеренно: удержание — это
/// не проданное время, и сложить их значит показать кассе наигранные часы, которых не было.
/// В <paramref name="Total"/> оно входит — это заработанные деньги, и потерять их в отчёте нельзя.
///
/// <paramref name="Tournaments"/> — взносы за участие за вычетом возвращённых и выплаченных деньгами призов;
/// тоже не проданное время, поэтому отдельной строкой.
/// </summary>
public sealed record EarnedBreakdownDto(MoneyDto Time, MoneyDto Goods, MoneyDto NoShow, MoneyDto Tournaments, MoneyDto Total);

public sealed record InflowBreakdownDto(MoneyDto Cash, MoneyDto NonCash, MoneyDto WalletTopUps, MoneyDto DirectTotal);

/// <summary>
/// Сверка ящика. Ожидаемое складывается из старта, наличных за бар (за вычетом возвратов), пополнений,
/// погашенных долгов и внесений минус изъятия: по этим строкам его и проверяют по отчёту.
/// </summary>
public sealed record CashReconciliationDto(
    MoneyDto Starting,
    MoneyDto Expected,
    MoneyDto? Counted,
    MoneyDto? Difference,
    MoneyDto CashSales,
    MoneyDto TopUps,
    MoneyDto DebtPayments,
    MoneyDto CashIn,
    MoneyDto CashOut,
    // Часть CashSales, взятая за игру; остаток — бар. Ожидаемое от разбивки не зависит.
    MoneyDto? GameSales = null);

public sealed record ShiftRevenueDto(
    Guid ShiftId,
    Guid OrganizationId,
    Guid BranchId,
    Guid OpenedByStaffUserId,
    Guid? ClosedByStaffUserId,
    string State,
    EarnedBreakdownDto Earned,
    InflowBreakdownDto Inflow,
    CashReconciliationDto Cash,
    DateTimeOffset OpenedAtUtc,
    DateTimeOffset? ClosedAtUtc,
    // Сколько за смену (и после закрытия предыдущей) отпустили без оплаты. В выручку и кассу не входит.
    MoneyDto? Unpaid = null,
    string? OpenedByName = null,
    string? ClosedByName = null,
    // Подпись расхождения: кто и почему. Подписант, равный закрывшему, — «подписал сам».
    Guid? SignOffStaffUserId = null,
    string? SignOffName = null,
    string? SignOffReason = null);

public sealed record ShiftRevenueListDto(IReadOnlyList<ShiftRevenueDto> Shifts, int Limit);
