using AFK4.Shared.Contracts.Reports;
using AFK4.Shared.Contracts.Shifts;

namespace AFK4.Platform.Api.Reports;

public interface IReportService
{
    Task<ShiftReportResultDto> GetShiftReportAsync(
        Guid organizationId,
        Guid branchId,
        ReportSearchQuery query,
        CancellationToken cancellationToken);

    Task<string> ResolveSalesCurrencyAsync(
        Guid organizationId,
        Guid branchId,
        ReportSearchQuery query,
        CancellationToken cancellationToken);

    Task<(long Seconds, int Sessions)> GetPlayedSecondsAsync(
        Guid organizationId,
        Guid branchId,
        ReportSearchQuery query,
        CancellationToken cancellationToken);

    Task<SalesReportResultDto> GetSalesReportAsync(
        Guid organizationId,
        Guid branchId,
        ReportSearchQuery query,
        CancellationToken cancellationToken);

    Task<GameplayTimeReportResultDto> GetGameplayTimeReportAsync(
        Guid organizationId,
        Guid branchId,
        ReportSearchQuery query,
        CancellationToken cancellationToken);

    Task<CashOperationReportResultDto> GetCashOperationReportAsync(
        Guid organizationId,
        Guid branchId,
        ReportSearchQuery query,
        CancellationToken cancellationToken);

    Task<OperatorActionReportResultDto> GetOperatorActionReportAsync(
        Guid organizationId,
        Guid branchId,
        ReportSearchQuery query,
        CancellationToken cancellationToken);

    Task<ShiftRevenueListDto> GetShiftRevenueAsync(
        Guid organizationId, Guid branchId, ReportSearchQuery query, CancellationToken cancellationToken);

    /// <summary>Выручка и касса одной смены в любом состоянии — для итогов смены в Telegram.</summary>
    Task<ShiftRevenueDto?> GetShiftRevenueAsync(
        Guid organizationId,
        Guid branchId,
        Guid shiftId,
        CancellationToken cancellationToken);

    Task<ShiftRevenueDto?> GetCurrentShiftRevenueAsync(
        Guid organizationId, Guid branchId, CancellationToken cancellationToken);
}
