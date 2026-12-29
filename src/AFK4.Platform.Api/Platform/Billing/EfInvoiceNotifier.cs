using System.Globalization;
using AFK4.Platform.Api.Data;
using AFK4.Platform.Api.Notifications;
using AFK4.Platform.Api.Platform.Analytics;
using AFK4.Shared.Contracts.Notifications;
using Microsoft.Extensions.Options;

namespace AFK4.Platform.Api.Platform.Billing;

public sealed class EfInvoiceNotifier(
    IOrganizationOwnerResolver ownerResolver,
    INotificationService notifications,
    IOptions<NotificationOptions>? options = null) : IInvoiceNotifier
{
    private readonly string locale = (options?.Value ?? new NotificationOptions()).DefaultLocale;

    public Task NotifyIssuedAsync(InvoiceEntity invoice, CancellationToken cancellationToken) =>
        SendAsync(invoice, NotificationTemplateKeys.InvoiceIssued, $"invoice-issued:{invoice.InvoiceId:N}", invoice.IssuedAtUtc, cancellationToken);

    public Task NotifyPaidAsync(InvoiceEntity invoice, CancellationToken cancellationToken) =>
        SendAsync(invoice, NotificationTemplateKeys.InvoicePaid, $"invoice-paid:{invoice.InvoiceId:N}", invoice.PaidAtUtc ?? invoice.UpdatedAtUtc, cancellationToken);

    public Task NotifyDueSoonAsync(InvoiceEntity invoice, DateTimeOffset now, CancellationToken cancellationToken) =>
        SendAsync(invoice, NotificationTemplateKeys.InvoiceDueSoon, $"invoice-due-soon:{invoice.InvoiceId:N}", now, cancellationToken);

    public Task NotifyOverdueAsync(InvoiceEntity invoice, int stage, DateTimeOffset now, CancellationToken cancellationToken) =>
        SendAsync(invoice, NotificationTemplateKeys.InvoiceOverdue, $"invoice-overdue:{invoice.InvoiceId:N}:{stage}", now, cancellationToken);

    private async Task SendAsync(
        InvoiceEntity invoice,
        string templateKey,
        string idempotencyKey,
        DateTimeOffset now,
        CancellationToken cancellationToken)
    {
        var recipient = await ownerResolver.ResolveAsync(invoice.OrganizationId, cancellationToken);
        if (recipient is null)
        {
            return;
        }

        var request = new NotificationRequest(
            TemplateKey: templateKey,
            Category: NotificationCategory.Transactional,
            Recipient: new NotificationRecipient(
                Locale: string.Empty,
                EmailAddress: recipient.Email,
                StaffUserId: recipient.StaffUserId),
            Tokens: BuildTokens(invoice, recipient, now),
            IdempotencyKey: idempotencyKey,
            OrganizationId: invoice.OrganizationId);

        await notifications.SendAsync(request, cancellationToken);
    }

    private IReadOnlyDictionary<string, string> BuildTokens(InvoiceEntity invoice, OwnerRecipient recipient, DateTimeOffset now) =>
        new Dictionary<string, string>
        {
            ["displayName"] = recipient.DisplayName,
            ["organizationName"] = recipient.OrganizationName,
            ["invoiceNumber"] = invoice.Number.ToString(CultureInfo.InvariantCulture),
            ["amount"] = ReportMoney.Format(invoice.AmountMinorUnits, invoice.CurrencyCode, locale),
            ["dueDate"] = Date(invoice.DueAtUtc),
            ["paidDate"] = Date(invoice.PaidAtUtc ?? invoice.UpdatedAtUtc),
            // The overdue notice by definition never fires before the due date, so the token floors
            // at 1 day rather than 0 — a stage-1 notice on the due date itself is "1 day overdue",
            // not "0 days overdue" (which reads as a bug, not a reminder).
            ["daysOverdue"] = Math.Max(1, BillingBalance.DaysOverdue(invoice, now))
                .ToString(CultureInfo.InvariantCulture),
        };

    /// <summary>Календарный день счёта — по часам страны клуба, а не по UTC.</summary>
    private static string Date(DateTimeOffset instant) => ReportMoney.Date(
        BranchLocalTime.LocalDate(instant, BranchLocalTime.ResolveZone(BranchLocalTime.DefaultTimeZoneId)));
}
