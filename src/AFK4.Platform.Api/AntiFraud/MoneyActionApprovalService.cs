using System.Text.Json;
using AFK4.Platform.Api.Data;
using AFK4.Platform.Api.Identity;
using AFK4.Shared.Contracts.Billing;
using AFK4.Platform.Api.Platform.Idempotency;
using Microsoft.EntityFrameworkCore;

namespace AFK4.Platform.Api.AntiFraud;

/// <summary>
/// Implements the §5.2 approval workflow. Gates a submitted action through the
/// <see cref="IMoneyActionPolicyResolver"/>, holds over-threshold actions as <c>pending</c>
/// <see cref="MoneyActionRequestEntity"/> rows, and on approval replays the verbatim payload through
/// the <see cref="IMoneyActionExecutor"/> (the verified ledger path). No self-approval (except the club owner); double-approve
/// is idempotent; pending requests expire after <see cref="PendingTtl"/>.
/// </summary>
public sealed class MoneyActionApprovalService(
    PlatformDbContext dbContext,
    IMoneyActionPolicyResolver policyResolver,
    IMoneyActionExecutor executor,
    TimeProvider timeProvider)
{
    private static readonly TimeSpan PendingTtl = TimeSpan.FromHours(24);

    public async Task<MoneyActionRequestResult> RequestAsync(
        Guid organizationId,
        Guid branchId,
        Guid shiftId,
        Guid actorStaffUserId,
        IReadOnlyCollection<string> actorRoleNames,
        MoneyActionCommand command,
        CancellationToken cancellationToken)
    {
        var assessment = await policyResolver.AssessAsync(
            organizationId, branchId, actorStaffUserId, actorRoleNames,
            command.RequestedActionType, command.AccountType, command.SignedAmountMinorUnits, cancellationToken);

        switch (assessment.Decision)
        {
            case MoneyActionDecision.Reject:
                return MoneyActionRequestResult.Refused(
                    "This action would exceed your money-action cap for this shift. Ask a manager to approve it.",
                    assessment.AvailableMinorUnits);

            case MoneyActionDecision.ExecuteNow:
                var execution = await executor.ExecuteAsync(
                    organizationId, branchId, actorStaffUserId, assessment.EffectiveActionType, command, cancellationToken);
                return execution.Succeeded
                    ? MoneyActionRequestResult.Executed(execution.ResultingLedgerEntryId)
                    : MoneyActionRequestResult.Failed(execution);

            default:
                var keyHash = string.IsNullOrWhiteSpace(command.IdempotencyKey)
                    ? null
                    : IdempotencyRules.HashKey(command.IdempotencyKey);

                // Повтор после обрыва связи не плодит вторую заявку: пока первая ждёт решения, по этому же
                // ключу отвечаем ею. Два одобрения одной суммы иначе выплачивали бы её дважды.
                if (keyHash is not null &&
                    await FindPendingByKeyAsync(organizationId, branchId, keyHash, cancellationToken) is { } existing)
                {
                    return MoneyActionRequestResult.Pending(existing.MoneyActionRequestId);
                }

                var now = timeProvider.GetUtcNow();
                var request = new MoneyActionRequestEntity
                {
                    MoneyActionRequestId = Guid.NewGuid(),
                    OrganizationId = organizationId,
                    BranchId = branchId,
                    ShiftId = shiftId,
                    ActionType = MoneyActionTypeNames.From(assessment.EffectiveActionType),
                    RequestedByStaffUserId = actorStaffUserId,
                    PayloadJson = JsonSerializer.Serialize(command),
                    IdempotencyKeyHash = keyHash,
                    AmountMinorUnits = assessment.AmountMinorUnits,
                    CurrencyCode = command.CurrencyCode,
                    Reason = command.Reason,
                    State = MoneyActionRequestStateNames.Pending,
                    CreatedAtUtc = now,
                    ExpiresAtUtc = now + PendingTtl,
                };
                dbContext.MoneyActionRequests.Add(request);
                try
                {
                    await dbContext.SaveChangesAsync(cancellationToken);
                }
                catch (DbUpdateException) when (keyHash is not null)
                {
                    // Две одинаковые заявки пришли одновременно: уникальный индекс пустил одну.
                    dbContext.ChangeTracker.Clear();
                    var winner = await FindPendingByKeyAsync(organizationId, branchId, keyHash, cancellationToken);
                    if (winner is null)
                    {
                        throw;
                    }

                    return MoneyActionRequestResult.Pending(winner.MoneyActionRequestId);
                }

                return MoneyActionRequestResult.Pending(request.MoneyActionRequestId);
        }
    }

    private Task<MoneyActionRequestEntity?> FindPendingByKeyAsync(
        Guid organizationId,
        Guid branchId,
        string keyHash,
        CancellationToken cancellationToken) =>
        dbContext.MoneyActionRequests
            .AsNoTracking()
            .Where(candidate =>
                candidate.OrganizationId == organizationId
                && candidate.BranchId == branchId
                && candidate.IdempotencyKeyHash == keyHash
                && candidate.State == MoneyActionRequestStateNames.Pending)
            .FirstOrDefaultAsync(cancellationToken);

    public async Task<MoneyActionDecisionResult> ApproveAsync(
        Guid organizationId,
        Guid branchId,
        Guid moneyActionRequestId,
        Guid approverStaffUserId,
        string? decisionReason,
        CancellationToken cancellationToken)
    {
        var request = await LoadAsync(organizationId, branchId, moneyActionRequestId, cancellationToken);
        if (request is null)
        {
            return MoneyActionDecisionResult.Missing("Money action request not found.");
        }

        // Double-approve collapses to the original result (§7). Одобрено, но результата ещё нет: первый
        // одобряющий упал или ещё исполняет. Деньги двигает команда с тем же ключом идемпотентности,
        // поэтому доделать её повторно безопасно, а оставить «одобрено» без выплаты нельзя.
        if (request.State == MoneyActionRequestStateNames.Approved)
        {
            return request.ResultingLedgerEntryId is null
                ? await ExecuteApprovedAsync(request, claimed: false, cancellationToken)
                : MoneyActionDecisionResult.Ok(request.ResultingLedgerEntryId);
        }

        if (request.State != MoneyActionRequestStateNames.Pending)
        {
            return MoneyActionDecisionResult.RequestConflict($"Request is already {request.State}.");
        }

        var now = timeProvider.GetUtcNow();
        if (now > request.ExpiresAtUtc)
        {
            request.State = MoneyActionRequestStateNames.Expired;
            request.DecidedAtUtc = now;
            if (!await TrySaveDecisionAsync(cancellationToken))
            {
                return await DescribeLostRaceAsync(request.MoneyActionRequestId, cancellationToken);
            }

            return MoneyActionDecisionResult.RequestConflict("Request has expired; the operator must resubmit.");
        }

        // No self-approval — even with the permission (§7, D2). Исключение — владелец клуба: деньги его,
        // а второго человека в маленьком клубе нет, и без этого крупная операция не проводилась вовсе.
        if (approverStaffUserId == request.RequestedByStaffUserId
            && !await dbContext.StaffRoleAssignments.AnyAsync(
                role => role.StaffUserId == approverStaffUserId
                    && role.OrganizationId == organizationId
                    && role.RoleName == OrganizationRoleNames.OrganizationOwner,
                cancellationToken))
        {
            return MoneyActionDecisionResult.Denied(
                "You cannot approve your own money action.", BillingErrorCodeNames.SelfApprovalForbidden);
        }

        // Сначала заявку забирает один: условный UPDATE по прочитанному состоянию. Решение, принятое
        // вторым, не проходит, и «отклонено» никогда не оказывается рядом с уже выплаченными деньгами.
        request.State = MoneyActionRequestStateNames.Approved;
        request.ApprovedByStaffUserId = approverStaffUserId;
        request.DecisionReason = decisionReason;
        request.DecidedAtUtc = now;
        if (!await TrySaveDecisionAsync(cancellationToken))
        {
            return await DescribeLostRaceAsync(request.MoneyActionRequestId, cancellationToken);
        }

        var decision = await ExecuteApprovedAsync(request, claimed: true, cancellationToken);
        return decision with { SelfApproved = approverStaffUserId == request.RequestedByStaffUserId };
    }

    private async Task<MoneyActionDecisionResult> ExecuteApprovedAsync(
        MoneyActionRequestEntity request,
        bool claimed,
        CancellationToken cancellationToken)
    {
        var command = JsonSerializer.Deserialize<MoneyActionCommand>(request.PayloadJson)
            ?? throw new InvalidOperationException($"Money action request '{request.MoneyActionRequestId}' has an unreadable payload.");
        var effectiveType = MoneyActionGuard.Classify(command.RequestedActionType, command.AccountType, command.SignedAmountMinorUnits);

        var execution = await executor.ExecuteAsync(
            request.OrganizationId, request.BranchId, request.RequestedByStaffUserId, effectiveType, command, cancellationToken);
        if (!execution.Succeeded)
        {
            // Leave the request pending so it can be retried or expire; do not consume it on a transient failure.
            if (claimed)
            {
                request.State = MoneyActionRequestStateNames.Pending;
                request.ApprovedByStaffUserId = null;
                request.DecisionReason = null;
                request.DecidedAtUtc = null;
                await TrySaveDecisionAsync(cancellationToken);
            }

            return new MoneyActionDecisionResult(false, null, execution.Error, execution.NotFound, execution.Conflict, false, execution.Code);
        }

        request.ResultingLedgerEntryId = execution.ResultingLedgerEntryId;
        await dbContext.SaveChangesAsync(cancellationToken);

        return MoneyActionDecisionResult.Ok(execution.ResultingLedgerEntryId);
    }

    public async Task<MoneyActionDecisionResult> RejectAsync(
        Guid organizationId,
        Guid branchId,
        Guid moneyActionRequestId,
        Guid approverStaffUserId,
        string? decisionReason,
        CancellationToken cancellationToken)
    {
        var request = await LoadAsync(organizationId, branchId, moneyActionRequestId, cancellationToken);
        if (request is null)
        {
            return MoneyActionDecisionResult.Missing("Money action request not found.");
        }

        if (request.State != MoneyActionRequestStateNames.Pending)
        {
            return MoneyActionDecisionResult.RequestConflict($"Request is already {request.State}.");
        }

        request.State = MoneyActionRequestStateNames.Rejected;
        request.ApprovedByStaffUserId = approverStaffUserId;
        request.DecisionReason = decisionReason;
        request.DecidedAtUtc = timeProvider.GetUtcNow();
        if (!await TrySaveDecisionAsync(cancellationToken))
        {
            return await DescribeLostRaceAsync(moneyActionRequestId, cancellationToken);
        }

        return MoneyActionDecisionResult.Ok(null);
    }

    /// <summary>False, если состояние заявки уже сменил кто-то другой (токен конкурентности).</summary>
    private async Task<bool> TrySaveDecisionAsync(CancellationToken cancellationToken)
    {
        try
        {
            await dbContext.SaveChangesAsync(cancellationToken);
            return true;
        }
        catch (DbUpdateConcurrencyException)
        {
            dbContext.ChangeTracker.Clear();
            return false;
        }
    }

    private async Task<MoneyActionDecisionResult> DescribeLostRaceAsync(
        Guid moneyActionRequestId,
        CancellationToken cancellationToken)
    {
        var current = await dbContext.MoneyActionRequests
            .AsNoTracking()
            .Where(candidate => candidate.MoneyActionRequestId == moneyActionRequestId)
            .Select(candidate => new { candidate.State, candidate.ResultingLedgerEntryId })
            .SingleOrDefaultAsync(cancellationToken);
        if (current is null)
        {
            return MoneyActionDecisionResult.Missing("Money action request not found.");
        }

        return MoneyActionDecisionResult.RequestConflict($"Request is already {current.State}.");
    }

    public async Task<IReadOnlyList<MoneyActionRequestEntity>> ListPendingAsync(
        Guid organizationId,
        Guid branchId,
        CancellationToken cancellationToken) =>
        await dbContext.MoneyActionRequests
            .AsNoTracking()
            .Where(request =>
                request.OrganizationId == organizationId
                && request.BranchId == branchId
                && request.State == MoneyActionRequestStateNames.Pending)
            .OrderBy(request => request.CreatedAtUtc)
            .ThenBy(request => request.MoneyActionRequestId)
            .ToListAsync(cancellationToken);

    private Task<MoneyActionRequestEntity?> LoadAsync(
        Guid organizationId,
        Guid branchId,
        Guid moneyActionRequestId,
        CancellationToken cancellationToken) =>
        dbContext.MoneyActionRequests.SingleOrDefaultAsync(
            request =>
                request.MoneyActionRequestId == moneyActionRequestId
                && request.OrganizationId == organizationId
                && request.BranchId == branchId,
            cancellationToken);
}
