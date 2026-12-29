using System.Globalization;
using AFK4.Platform.Api.Data;
using AFK4.Platform.Api.Notifications;
using AFK4.Platform.Api.Notifications.Telegram;
using AFK4.Platform.Api.Platform.Analytics;
using AFK4.Shared.Contracts.Notifications;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Options;

namespace AFK4.Platform.Api.Shifts;

/// <summary>
/// Alerts the organization owner when a closed shift's cash variance exceeds the configured
/// tolerance (anti-fraud, Operational). A no-op within tolerance or when the org has no owner
/// with an email on file.
/// </summary>
public sealed class EfShiftDiscrepancyNotifier(
    IOrganizationOwnerResolver ownerResolver,
    INotificationService notifications,
    PlatformDbContext dbContext,
    IOptions<NotificationOptions> options,
    TelegramReports? telegramReports = null)
{
    private readonly NotificationOptions options = options.Value;

    /// <summary>
    /// Всё, что уходит людям при закрытии смены: итоги в Telegram и, если касса не сошлась сверх
    /// допуска, тревога — владельцу на почту и в Telegram тем, кто его подключил. Очередь пишется в
    /// транзакции закрытия: откат закрытия не оставит отправленного отчёта.
    /// </summary>
    public async Task NotifyShiftClosedAsync(ShiftEntity shift, CancellationToken cancellationToken)
    {
        if (telegramReports is not null)
        {
            await telegramReports.ShiftClosedAsync(shift, cancellationToken);
        }

        await NotifyIfOverToleranceAsync(shift, cancellationToken);
    }

    public async Task NotifyIfOverToleranceAsync(ShiftEntity shift, CancellationToken cancellationToken)
    {
        if (Math.Abs(shift.DifferenceMinorUnits) <= options.ShiftDiscrepancyToleranceMinorUnits)
        {
            return;
        }

        if (telegramReports is not null)
        {
            var organizationName = await dbContext.Organizations
                .Where(org => org.OrganizationId == shift.OrganizationId)
                .Select(org => org.Name)
                .FirstOrDefaultAsync(cancellationToken) ?? string.Empty;
            await telegramReports.DiscrepancyAsync(shift, organizationName, cancellationToken);
        }

        var recipient = await ownerResolver.ResolveAsync(shift.OrganizationId, cancellationToken);
        if (recipient is null)
        {
            return;
        }

        var branch = await dbContext.Branches
            .Where(candidate => candidate.BranchId == shift.BranchId)
            .Select(candidate => new { candidate.Name, candidate.PreferredTimeZone })
            .FirstOrDefaultAsync(cancellationToken);
        // Письмо уходит на языке по умолчанию: им же пишутся суммы. Время — по часам клуба: смена,
        // закрытая в 02:00, по UTC попала бы во вчерашний день.
        var locale = options.DefaultLocale;
        var closedLocal = BranchLocalTime.At(
            shift.ClosedAtUtc ?? shift.OpenedAtUtc, BranchLocalTime.ResolveZone(branch?.PreferredTimeZone));

        var request = new NotificationRequest(
            TemplateKey: NotificationTemplateKeys.ShiftDiscrepancy,
            Category: NotificationCategory.Operational,
            Recipient: new NotificationRecipient(
                Locale: string.Empty,
                EmailAddress: recipient.Email,
                StaffUserId: recipient.StaffUserId),
            Tokens: new Dictionary<string, string>
            {
                ["displayName"] = recipient.DisplayName,
                ["organizationName"] = recipient.OrganizationName,
                ["branchName"] = branch?.Name ?? string.Empty,
                ["difference"] = ReportMoney.Format(shift.DifferenceMinorUnits, shift.CurrencyCode, locale, signed: true),
                ["countedCash"] = ReportMoney.Format(shift.CountedCashMinorUnits, shift.CurrencyCode, locale),
                ["expectedCash"] = ReportMoney.Format(shift.ExpectedCashMinorUnits, shift.CurrencyCode, locale),
                ["closedDate"] = closedLocal.ToString("dd.MM.yyyy HH:mm", CultureInfo.InvariantCulture),
            },
            IdempotencyKey: $"shift-discrepancy:{shift.ShiftId:N}",
            OrganizationId: shift.OrganizationId,
            BranchId: shift.BranchId);

        await notifications.SendAsync(request, cancellationToken);
    }
}
