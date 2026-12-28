using AFK4.Platform.Api.Data;
using AFK4.Shared.Contracts.Platform.Billing;
using AFK4.Shared.Contracts.Platform.Organizations;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Options;

namespace AFK4.Platform.Api.Platform.Billing;

public sealed class EfInvoiceService(
    PlatformDbContext dbContext,
    IInvoiceGenerationRunner generationRunner,
    IInvoiceNotifier invoiceNotifier,
    TimeProvider timeProvider,
    IOptions<BillingOptions> options,
    AFK4.Platform.Api.Audit.IAuditRecordWriter? auditRecordWriter = null)
{
    private const int MaxVoidReasonLength = 512;

    // Must match the "invoices"."Description" column (PlatformDbContext: HasMaxLength(240)) — a
    // longer description passes this check but fails at the database with Postgres 22001, which the
    // InMemory provider used by most tests here never enforces.
    private const int MaxDescriptionLength = 240;

    private static readonly HashSet<string> AllowedStatusFilters = new(StringComparer.Ordinal)
    {
        InvoiceStatusNames.Issued,
        InvoiceStatusNames.Paid,
        InvoiceStatusNames.Void,
        InvoiceStatusNames.Overdue
    };

    public async Task<BillingOperationResult<IReadOnlyList<InvoiceDto>>> ListForOrganizationAsync(
        Guid organizationId,
        string? status,
        CancellationToken cancellationToken)
    {
        var orgExists = await dbContext.Organizations
            .AnyAsync(org => org.OrganizationId == organizationId, cancellationToken);
        if (!orgExists)
        {
            return BillingOperationResult<IReadOnlyList<InvoiceDto>>.NotFound("Organization was not found.");
        }

        var query = dbContext.Invoices.AsNoTracking()
            .Where(invoice => invoice.OrganizationId == organizationId);
        if (!string.IsNullOrWhiteSpace(status))
        {
            var normalized = status.Trim();
            if (!AllowedStatusFilters.Contains(normalized))
            {
                return BillingOperationResult<IReadOnlyList<InvoiceDto>>.BadRequest(
                    $"status must be one of: {string.Join(", ", AllowedStatusFilters)}.");
            }

            query = query.Where(invoice => invoice.Status == normalized);
        }

        var invoices = await query
            .OrderByDescending(invoice => invoice.Number)
            .ToListAsync(cancellationToken);
        IReadOnlyList<InvoiceDto> dtos = invoices.Select(ToDto).ToList();
        return BillingOperationResult<IReadOnlyList<InvoiceDto>>.Success(dtos);
    }

    /// <summary>Счёт, каким он выйдет, без записи в базу: сумму и период показывают до подтверждения.</summary>
    public async Task<BillingOperationResult<InvoiceDto>> PreviewAsync(
        Guid organizationId,
        CancellationToken cancellationToken)
    {
        var (_, invoice, refusal) = await BuildSubscriptionInvoiceAsync(organizationId, cancellationToken);
        var result = refusal ?? BillingOperationResult<InvoiceDto>.Success(ToDto(invoice!));
        // Ничего не сохраняем: ни счёт, ни сдвинутый период, ни истраченный бесплатный месяц.
        dbContext.ChangeTracker.Clear();
        return result;
    }

    public async Task<BillingOperationResult<InvoiceDto>> GenerateAsync(
        Guid organizationId,
        CancellationToken cancellationToken)
    {
        var (subscription, invoice, refusal) = await BuildSubscriptionInvoiceAsync(organizationId, cancellationToken);
        if (refusal is not null)
        {
            dbContext.ChangeTracker.Clear();
            return refusal;
        }

        try
        {
            await InvoiceNumbering.SaveAsync(dbContext, invoice!, cancellationToken);
        }
        catch (InvoiceNumberAllocationException)
        {
            // GenerateForSubscriptionAsync already added the invoice and advanced the subscription's
            // period on this same tracked DbContext. Leaving that dirty state behind would let an
            // unrelated later SaveChangesAsync on this context flush the never-issued invoice and the
            // shifted period anyway — clean the tracker explicitly rather than rely on the request
            // ending before anyone saves again.
            dbContext.Entry(invoice!).State = EntityState.Detached;
            await dbContext.Entry(subscription!).ReloadAsync(cancellationToken);
            return BillingOperationResult<InvoiceDto>.Conflict(
                "Could not issue the invoice because of a numbering conflict with another concurrent request. Please retry.",
                PlatformErrorCodeNames.InvoiceNumberingConflict);
        }

        // Счёт на ноль закрыт при выставлении — извещать «к оплате» не о чем.
        if (invoice!.Status == InvoiceStatusNames.Issued)
        {
            await invoiceNotifier.NotifyIssuedAsync(invoice, cancellationToken);
        }

        return BillingOperationResult<InvoiceDto>.Success(ToDto(invoice));
    }

    private async Task<(OrganizationSubscriptionEntity? Subscription, InvoiceEntity? Invoice, BillingOperationResult<InvoiceDto>? Refusal)>
        BuildSubscriptionInvoiceAsync(Guid organizationId, CancellationToken cancellationToken)
    {
        var subscription = await dbContext.OrganizationSubscriptions
            .SingleOrDefaultAsync(s => s.OrganizationId == organizationId, cancellationToken);
        if (subscription is null)
        {
            return (null, null, BillingOperationResult<InvoiceDto>.NotFound(
                "Organization has no subscription. Open the subscription first to create one."));
        }

        // Счёт во время пробного периода брал бы деньги за бесплатный месяц и сдвигал сам пробный срок.
        if (subscription.Status is SubscriptionStatusNames.Trial or SubscriptionStatusNames.Cancelled)
        {
            return (subscription, null, BillingOperationResult<InvoiceDto>.Conflict(
                $"A {subscription.Status} subscription is not invoiced.",
                PlatformErrorCodeNames.InvoiceSubscriptionNotBillable));
        }

        var planCode = subscription.PlanCode;
        var invoice = await generationRunner.GenerateForSubscriptionAsync(subscription, timeProvider.GetUtcNow(), cancellationToken);
        if (invoice is not null)
        {
            return (subscription, invoice, null);
        }

        // Без счёта генератор выходит в двух случаях: период уже выставлен, или ПК не набралось на
        // оплату и подписка уходит на бесплатный тариф.
        return (subscription, null, subscription.PlanCode != planCode
            ? BillingOperationResult<InvoiceDto>.Conflict(
                "There is nothing to bill: the club has no paid PCs.",
                PlatformErrorCodeNames.InvoiceNothingToBill)
            : BillingOperationResult<InvoiceDto>.Conflict(
                "An invoice already exists for the current period.",
                PlatformErrorCodeNames.InvoicePeriodAlreadyBilled));
    }

    /// <summary>Manually issues a one-off charge or credit note for an organization.
    /// Automatic kinds (subscription, proration) are rejected here — they are only ever issued
    /// by <see cref="GenerateAsync"/>.</summary>
    public async Task<BillingOperationResult<InvoiceDto>> CreateAsync(
        Guid organizationId,
        CreateInvoiceRequest request,
        CancellationToken cancellationToken)
    {
        var kind = request.Kind?.Trim() ?? string.Empty;
        if (kind is not (InvoiceKindNames.OneOff or InvoiceKindNames.Credit))
        {
            return BillingOperationResult<InvoiceDto>.BadRequest(
                "Kind must be 'one_off' or 'credit'; subscription and proration invoices are issued automatically.");
        }

        if (string.IsNullOrWhiteSpace(request.Description))
        {
            return BillingOperationResult<InvoiceDto>.BadRequest("Description is required.");
        }

        if (request.Description.Trim().Length > MaxDescriptionLength)
        {
            return BillingOperationResult<InvoiceDto>.BadRequest(
                $"Description must be at most {MaxDescriptionLength} characters.");
        }

        // A negative amount is what makes a credit note subtract from the balance; allowing it
        // anywhere else would let a typo silently erase real debt.
        if (kind == InvoiceKindNames.Credit && request.AmountMinorUnits >= 0)
        {
            return BillingOperationResult<InvoiceDto>.BadRequest("A credit note must carry a negative amount.");
        }

        if (kind == InvoiceKindNames.OneOff && request.AmountMinorUnits <= 0)
        {
            return BillingOperationResult<InvoiceDto>.BadRequest("A one-off charge must carry a positive amount.");
        }

        var organization = await dbContext.Organizations
            .SingleOrDefaultAsync(candidate => candidate.OrganizationId == organizationId, cancellationToken);
        if (organization is null)
        {
            return BillingOperationResult<InvoiceDto>.NotFound("Organization was not found.");
        }

        var subscription = await dbContext.OrganizationSubscriptions
            .SingleOrDefaultAsync(candidate => candidate.OrganizationId == organizationId, cancellationToken);

        var now = timeProvider.GetUtcNow();
        var dueAt = request.DueAtUtc ?? now.Add(options.Value.InvoiceDueAfter);
        var terms = await BillingTerms.LoadAsync(dbContext, cancellationToken);
        var invoice = new InvoiceEntity
        {
            InvoiceId = Guid.NewGuid(),
            OrganizationId = organizationId,
            Number = await InvoiceNumbering.NextNumberAsync(dbContext, cancellationToken),
            Kind = kind,
            PeriodStartUtc = now,
            PeriodEndUtc = now,
            IssuedAtUtc = now,
            DueAtUtc = dueAt,
            // Кредит-нота долгом не бывает — и на бесплатный тариф не переводит.
            FallbackAtUtc = kind == InvoiceKindNames.Credit ? null : dueAt.AddDays(terms.FallbackAfterOverdueDays),
            AmountMinorUnits = request.AmountMinorUnits,
            GrossAmountMinorUnits = request.AmountMinorUnits,
            DiscountMinorUnits = 0,
            CurrencyCode = subscription?.CurrencyCode ?? options.Value.DefaultCurrencyCode,
            Status = InvoiceStatusNames.Issued,
            Description = request.Description.Trim(),
            CreatedAtUtc = now,
            UpdatedAtUtc = now
        };
        dbContext.Invoices.Add(invoice);
        try
        {
            await InvoiceNumbering.SaveAsync(dbContext, invoice, cancellationToken);
        }
        catch (InvoiceNumberAllocationException)
        {
            return BillingOperationResult<InvoiceDto>.Conflict(
                "Could not issue the invoice because of a numbering conflict with another concurrent request. Please retry.");
        }

        // A credit note can clear the debt outright, so the club should stop being flagged at once
        // rather than at the next scheduler tick.
        if (kind == InvoiceKindNames.Credit)
        {
            await RestoreSubscriptionIfSettledAsync(organizationId, now, cancellationToken);
        }

        return BillingOperationResult<InvoiceDto>.Success(ToDto(invoice));
    }

    public async Task<BillingOperationResult<InvoiceDto>> MarkPaidAsync(
        Guid invoiceId,
        MarkInvoicePaidRequest request,
        CancellationToken cancellationToken)
    {
        // request.Reference is recorded in the mark-paid audit record at the endpoint layer, not on the
        // invoice itself — invoices carry no payment metadata (no payment provider; see design spec §8).
        var invoice = await dbContext.Invoices
            .SingleOrDefaultAsync(candidate => candidate.InvoiceId == invoiceId, cancellationToken);
        if (invoice is null)
        {
            return BillingOperationResult<InvoiceDto>.NotFound("Invoice was not found.");
        }

        if (invoice.Status == InvoiceStatusNames.Paid)
        {
            return BillingOperationResult<InvoiceDto>.Conflict(
                "Invoice is already paid.",
                PlatformErrorCodeNames.InvoiceAlreadyPaid);
        }

        if (invoice.Status == InvoiceStatusNames.Void)
        {
            return BillingOperationResult<InvoiceDto>.Conflict(
                "A voided invoice cannot be marked paid.",
                PlatformErrorCodeNames.InvoiceAlreadyVoid);
        }

        if (invoice.Kind == InvoiceKindNames.Credit)
        {
            return BillingOperationResult<InvoiceDto>.Conflict(
                "A credit note is never paid — it is issued and counted in the balance.",
                PlatformErrorCodeNames.CreditNoteNotPayable);
        }

        var now = timeProvider.GetUtcNow();
        invoice.Status = InvoiceStatusNames.Paid;
        invoice.PaidAtUtc = now;
        invoice.UpdatedAtUtc = now;
        await dbContext.SaveChangesAsync(cancellationToken);
        await RestoreSubscriptionIfSettledAsync(invoice.OrganizationId, now, cancellationToken);
        await ClubReferrals.RewardIfFirstPaidAsync(dbContext, auditRecordWriter, invoice, now, cancellationToken);
        await invoiceNotifier.NotifyPaidAsync(invoice, cancellationToken);
        return BillingOperationResult<InvoiceDto>.Success(ToDto(invoice));
    }

    /// <summary>Payment is a restoration, so it applies immediately rather than waiting for the next
    /// scheduler tick — the club should not stay flagged after it has paid.</summary>
    private async Task RestoreSubscriptionIfSettledAsync(
        Guid organizationId,
        DateTimeOffset now,
        CancellationToken cancellationToken)
    {
        var subscription = await dbContext.OrganizationSubscriptions
            .SingleOrDefaultAsync(candidate => candidate.OrganizationId == organizationId, cancellationToken);
        if (subscription is null || subscription.Status != SubscriptionStatusNames.PastDue)
        {
            return;
        }

        var unpaid = await dbContext.Invoices
            .Where(candidate => candidate.OrganizationId == organizationId
                && (candidate.Status == InvoiceStatusNames.Issued || candidate.Status == InvoiceStatusNames.Overdue))
            .ToListAsync(cancellationToken);
        if (BillingBalance.Compute(unpaid).InArrears)
        {
            return;
        }

        subscription.Status = SubscriptionStatusNames.Active;
        subscription.UpdatedAtUtc = now;
        var organization = await dbContext.Organizations
            .SingleOrDefaultAsync(candidate => candidate.OrganizationId == organizationId, cancellationToken);
        if (organization is not null)
        {
            organization.SubscriptionStatus = SubscriptionStatusNames.Active;
            organization.UpdatedAtUtc = now;
        }

        await dbContext.SaveChangesAsync(cancellationToken);
    }

    public async Task<BillingOperationResult<InvoiceDto>> VoidAsync(
        Guid invoiceId,
        VoidInvoiceRequest request,
        CancellationToken cancellationToken)
    {
        if (string.IsNullOrWhiteSpace(request.Reason))
        {
            return BillingOperationResult<InvoiceDto>.BadRequest("Reason is required to void an invoice.");
        }

        if (request.Reason.Trim().Length > MaxVoidReasonLength)
        {
            return BillingOperationResult<InvoiceDto>.BadRequest(
                $"Reason must contain {MaxVoidReasonLength} characters or fewer.");
        }

        var invoice = await dbContext.Invoices
            .SingleOrDefaultAsync(candidate => candidate.InvoiceId == invoiceId, cancellationToken);
        if (invoice is null)
        {
            return BillingOperationResult<InvoiceDto>.NotFound("Invoice was not found.");
        }

        if (invoice.Status == InvoiceStatusNames.Paid)
        {
            return BillingOperationResult<InvoiceDto>.Conflict(
                "A paid invoice cannot be voided.",
                PlatformErrorCodeNames.PaidInvoiceCannotBeVoided);
        }

        if (invoice.Status == InvoiceStatusNames.Void)
        {
            return BillingOperationResult<InvoiceDto>.Conflict(
                "Invoice is already void.",
                PlatformErrorCodeNames.InvoiceAlreadyVoid);
        }

        var now = timeProvider.GetUtcNow();
        invoice.Status = InvoiceStatusNames.Void;
        invoice.VoidedAtUtc = now;
        invoice.VoidReason = request.Reason.Trim();
        invoice.UpdatedAtUtc = now;
        await dbContext.SaveChangesAsync(cancellationToken);
        await RestoreSubscriptionIfSettledAsync(invoice.OrganizationId, now, cancellationToken);
        return BillingOperationResult<InvoiceDto>.Success(ToDto(invoice));
    }

    public async Task<BillingOperationResult<IReadOnlyList<InvoiceListItemDto>>> ListAllAsync(
        string? status,
        CancellationToken cancellationToken)
    {
        string? normalized = null;
        if (!string.IsNullOrWhiteSpace(status))
        {
            normalized = status.Trim();
            if (!AllowedStatusFilters.Contains(normalized))
            {
                return BillingOperationResult<IReadOnlyList<InvoiceListItemDto>>.BadRequest(
                    $"status must be one of: {string.Join(", ", AllowedStatusFilters)}.");
            }
        }

        var query =
            from invoice in dbContext.Invoices.AsNoTracking()
            join org in dbContext.Organizations.AsNoTracking()
                on invoice.OrganizationId equals org.OrganizationId
            select new { invoice, org.Name, org.Slug };

        if (normalized is not null)
        {
            query = query.Where(x => x.invoice.Status == normalized);
        }

        var rows = await query
            .OrderByDescending(x => x.invoice.Number)
            .ToListAsync(cancellationToken);

        IReadOnlyList<InvoiceListItemDto> dtos = rows.Select(x => new InvoiceListItemDto(
            InvoiceId: x.invoice.InvoiceId,
            OrganizationId: x.invoice.OrganizationId,
            OrganizationName: x.Name,
            OrganizationSlug: x.Slug,
            Number: x.invoice.Number,
            Kind: x.invoice.Kind,
            IssuedAtUtc: x.invoice.IssuedAtUtc,
            DueAtUtc: x.invoice.DueAtUtc,
            AmountMinorUnits: x.invoice.AmountMinorUnits,
            CurrencyCode: x.invoice.CurrencyCode,
            Status: x.invoice.Status)).ToList();

        return BillingOperationResult<IReadOnlyList<InvoiceListItemDto>>.Success(dtos);
    }

    /// <summary>Compact arrears summary for the club's own admin banner — computed from the same
    /// <see cref="BillingBalance.Compute"/> the platform side uses, over this organization's unpaid
    /// invoices only.</summary>
    public async Task<BillingOperationResult<OrganizationBillingStatusDto>> GetBillingStatusAsync(
        Guid organizationId,
        CancellationToken cancellationToken)
    {
        var orgExists = await dbContext.Organizations.AsNoTracking()
            .AnyAsync(org => org.OrganizationId == organizationId, cancellationToken);
        if (!orgExists)
        {
            return BillingOperationResult<OrganizationBillingStatusDto>.NotFound("Organization was not found.");
        }

        var unpaid = await dbContext.Invoices.AsNoTracking()
            .Where(invoice => invoice.OrganizationId == organizationId
                && (invoice.Status == InvoiceStatusNames.Issued || invoice.Status == InvoiceStatusNames.Overdue))
            .ToListAsync(cancellationToken);
        var balance = BillingBalance.Compute(unpaid);

        var subscription = await dbContext.OrganizationSubscriptions.AsNoTracking()
            .SingleOrDefaultAsync(candidate => candidate.OrganizationId == organizationId, cancellationToken);

        var now = timeProvider.GetUtcNow();
        var oldest = balance.OldestOverdue;
        var status = new OrganizationBillingStatusDto(
            InArrears: balance.InArrears,
            OutstandingMinorUnits: balance.InArrears ? balance.OutstandingMinorUnits : 0,
            CurrencyCode: oldest?.CurrencyCode ?? subscription?.CurrencyCode ?? options.Value.DefaultCurrencyCode,
            OldestOverdueInvoiceNumber: oldest?.Number,
            DaysOverdue: BillingBalance.DaysOverdue(oldest, now),
            GraceUntilUtc: subscription?.PaymentGraceUntilUtc > now ? subscription.PaymentGraceUntilUtc : null);

        return BillingOperationResult<OrganizationBillingStatusDto>.Success(status);
    }

    private static InvoiceDto ToDto(InvoiceEntity entity) =>
        new(
            InvoiceId: entity.InvoiceId,
            OrganizationId: entity.OrganizationId,
            Number: entity.Number,
            Kind: entity.Kind,
            PeriodStartUtc: entity.PeriodStartUtc,
            PeriodEndUtc: entity.PeriodEndUtc,
            IssuedAtUtc: entity.IssuedAtUtc,
            DueAtUtc: entity.DueAtUtc,
            AmountMinorUnits: entity.AmountMinorUnits,
            CurrencyCode: entity.CurrencyCode,
            Status: entity.Status,
            PaidAtUtc: entity.PaidAtUtc,
            VoidedAtUtc: entity.VoidedAtUtc,
            VoidReason: entity.VoidReason,
            Description: entity.Description,
            GrossAmountMinorUnits: entity.GrossAmountMinorUnits,
            DiscountMinorUnits: entity.DiscountMinorUnits);
}
