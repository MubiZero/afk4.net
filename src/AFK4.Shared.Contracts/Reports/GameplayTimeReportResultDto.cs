using AFK4.Shared.Contracts.Billing;

namespace AFK4.Shared.Contracts.Reports;

public sealed record GameplayTimeReportResultDto(
    IReadOnlyList<GameplayTimeReportRowDto> Rows,
    int Limit,
    // long: год большого клуба — больше двух миллиардов секунд.
    long TotalDurationSeconds,
    long TotalPackageSeconds,
    long TotalBonusSeconds,
    MoneyDto GameplayRevenueTotal,
    // Сколько строк за период всего: экран пишет «показано N из M».
    int TotalRows = 0);
