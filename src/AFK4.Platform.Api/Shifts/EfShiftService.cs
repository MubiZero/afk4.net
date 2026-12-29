using System.Data;
using System.Text.Json;
using AFK4.Platform.Api.AntiFraud;
using AFK4.Platform.Api.Audit;
using AFK4.Platform.Api.Billing;
using AFK4.Platform.Api.Data;
using AFK4.Platform.Api.Identity;
using AFK4.Platform.Api.Platform.Idempotency;
using AFK4.Shared.Contracts.Billing;
using AFK4.Shared.Contracts.Common;
using AFK4.Shared.Contracts.Identity;
using AFK4.Shared.Contracts.Payments;
using AFK4.Shared.Contracts.Shifts;
using Microsoft.EntityFrameworkCore;

namespace AFK4.Platform.Api.Shifts;

public sealed class EfShiftService(
    PlatformDbContext dbContext,
    TimeProvider timeProvider,
    EfShiftDiscrepancyNotifier? discrepancyNotifier = null,
    IAuditRecordStager? auditRecordStager = null) : IOpenShiftResolver
{
    private const string ShiftOpenOperation = "shift-open";
    private const string CashMovementOperation = "shift-cash-movement";
    private const string ShiftCloseOperation = "shift-close";

    public async Task<BillingCommandServiceResult<ShiftDto>> OpenShiftAsync(
        Guid branchId,
        Guid actorStaffUserId,
        OpenShiftRequest request,
        CancellationToken cancellationToken)
    {
        var idempotency = await GetExistingIdempotencyAsync<ShiftDto, OpenShiftRequest>(
            request.OrganizationId,
            branchId,
            ShiftOpenOperation,
            request.IdempotencyKey,
            request,
            cancellationToken);

        if (idempotency is not null)
        {
            return idempotency;
        }

        if (request.OrganizationId == Guid.Empty)
        {
            return BillingCommandServiceResult<ShiftDto>.Invalid("Organization id is required.");
        }

        if (request.StartingCash.MinorUnits < 0)
        {
            return BillingCommandServiceResult<ShiftDto>.Invalid("Starting cash amount cannot be negative.");
        }

        if (string.IsNullOrWhiteSpace(request.StartingCash.CurrencyCode))
        {
            return BillingCommandServiceResult<ShiftDto>.Invalid("Currency code is required.");
        }

        return await ExecuteInTransactionAsync(async () =>
        {
            var hasOpenShift = await dbContext.Shifts
                .AnyAsync(
                    shift =>
                        shift.OrganizationId == request.OrganizationId &&
                        shift.BranchId == branchId &&
                        shift.State == ShiftStateNames.Open,
                    cancellationToken);

            if (hasOpenShift)
            {
                return BillingCommandServiceResult<ShiftDto>.Invalid(
                    "An open shift already exists for this branch.", ShiftErrorCodeNames.AlreadyOpen);
            }

            var now = timeProvider.GetUtcNow();
            var shift = new ShiftEntity
            {
                ShiftId = Guid.NewGuid(),
                OrganizationId = request.OrganizationId,
                BranchId = branchId,
                OpenedByStaffUserId = actorStaffUserId,
                ClosedByStaffUserId = null,
                State = ShiftStateNames.Open,
                CurrencyCode = CurrencyCodes.Normalize(request.StartingCash.CurrencyCode),
                StartingCashMinorUnits = request.StartingCash.MinorUnits,
                CountedCashMinorUnits = 0,
                ExpectedCashMinorUnits = 0,
                DifferenceMinorUnits = 0,
                OpeningNote = request.OpeningNote.Trim(),
                ClosingNote = string.Empty,
                OpenedAtUtc = now,
                ClosedAtUtc = null
            };

            dbContext.Shifts.Add(shift);
            await dbContext.SaveChangesAsync(cancellationToken);

            var response = ToDto(shift);
            AddIdempotencyRecord(
                request.OrganizationId,
                branchId,
                ShiftOpenOperation,
                request.IdempotencyKey,
                request,
                response,
                now);
            await dbContext.SaveChangesAsync(cancellationToken);

            return BillingCommandServiceResult<ShiftDto>.Ok(response);
        }, () => ReplayIdempotencyAsync<ShiftDto, OpenShiftRequest>(
            request.OrganizationId,
            branchId,
            ShiftOpenOperation,
            request.IdempotencyKey,
            request,
            cancellationToken), cancellationToken);
    }

    public async Task<BillingCommandServiceResult<ShiftDto?>> GetCurrentShiftAsync(
        Guid organizationId,
        Guid branchId,
        CancellationToken cancellationToken)
    {
        var shift = await dbContext.Shifts
            .AsNoTracking()
            .SingleOrDefaultAsync(
                candidate =>
                    candidate.OrganizationId == organizationId &&
                    candidate.BranchId == branchId &&
                    candidate.State == ShiftStateNames.Open,
                cancellationToken);

        return BillingCommandServiceResult<ShiftDto?>.Ok(shift is null ? null : ToDto(shift));
    }

    /// <summary>Код «нужна открытая смена». Интерфейсы переводят его сами.</summary>
    public const string OpenShiftRequiredCode = ShiftErrorCodeNames.OpenShiftRequired;

    public async Task<BillingCommandServiceResult<Guid>> GetOpenShiftIdAsync(
        Guid organizationId,
        Guid branchId,
        CancellationToken cancellationToken)
    {
        var shiftId = await dbContext.Shifts
            .AsNoTracking()
            .Where(
                shift =>
                    shift.OrganizationId == organizationId &&
                    shift.BranchId == branchId &&
                    shift.State == ShiftStateNames.Open)
            .Select(shift => (Guid?)shift.ShiftId)
            .SingleOrDefaultAsync(cancellationToken);

        // Машинный код, а не фраза: интерфейсы переводят его сами (op.error.code.openShiftRequired),
        // и английская проза из ответа сервера доезжала до оператора как есть.
        return shiftId is null
            ? BillingCommandServiceResult<Guid>.Invalid(OpenShiftRequiredCode)
            : BillingCommandServiceResult<Guid>.Ok(shiftId.Value);
    }

    public async Task<BillingCommandServiceResult<CashMovementDto>> RecordCashMovementAsync(
        Guid shiftId,
        Guid actorStaffUserId,
        RecordCashMovementRequest request,
        CancellationToken cancellationToken,
        AuditOnCommit<CashMovementDto>? auditOnCommit = null)
    {
        var requestHashInput = ShiftScopedRequest(shiftId, request);
        var shiftBranch = await GetShiftBranchAsync(request.OrganizationId, shiftId, cancellationToken);
        var branchId = shiftBranch ?? Guid.Empty;
        var idempotency = await GetExistingIdempotencyAsync<CashMovementDto, object>(
            request.OrganizationId,
            branchId,
            CashMovementOperation,
            request.IdempotencyKey,
            requestHashInput,
            cancellationToken);

        if (idempotency is not null)
        {
            return idempotency;
        }

        if (shiftBranch is null)
        {
            return BillingCommandServiceResult<CashMovementDto>.Missing("Shift was not found.");
        }

        if (request.Amount.MinorUnits <= 0)
        {
            return BillingCommandServiceResult<CashMovementDto>.Invalid("Cash movement amount must be positive.");
        }

        if (request.MovementType is not CashMovementTypeNames.CashIn and not CashMovementTypeNames.CashOut)
        {
            return BillingCommandServiceResult<CashMovementDto>.Invalid("Unsupported cash movement type.");
        }

        if (string.IsNullOrWhiteSpace(request.Reason))
        {
            return BillingCommandServiceResult<CashMovementDto>.Invalid("Reason is required.");
        }

        return await ExecuteInTransactionAsync(async () =>
        {
            var shift = await dbContext.Shifts
                .SingleOrDefaultAsync(
                    candidate =>
                        candidate.OrganizationId == request.OrganizationId &&
                        candidate.ShiftId == shiftId,
                    cancellationToken);

            if (shift is null)
            {
                return BillingCommandServiceResult<CashMovementDto>.Missing("Shift was not found.");
            }

            if (shift.State != ShiftStateNames.Open)
            {
                return BillingCommandServiceResult<CashMovementDto>.Invalid(
                    "Cash movements require an open shift.", ShiftErrorCodeNames.CashMovementNeedsOpenShift);
            }

            if (!string.Equals(shift.CurrencyCode, request.Amount.CurrencyCode.Trim(), StringComparison.OrdinalIgnoreCase))
            {
                return BillingCommandServiceResult<CashMovementDto>.Invalid(
                    "Cash movement currency must match the shift currency.", ShiftErrorCodeNames.CurrencyMismatch);
            }

            // Из ящика нельзя достать больше, чем в нём лежит: лишний ноль иначе уводил кассу в минус.
            if (request.MovementType == CashMovementTypeNames.CashOut)
            {
                var drawer = ShiftExpectedCash.Compute(
                    shift,
                    await dbContext.CashMovements.Where(candidate => candidate.ShiftId == shift.ShiftId).ToListAsync(cancellationToken),
                    await dbContext.Payments.Where(payment => payment.ShiftId == shift.ShiftId).ToListAsync(cancellationToken),
                    await dbContext.LedgerEntries.Where(entry => entry.ShiftId == shift.ShiftId).CashEntries(dbContext.LedgerEntries).ToListAsync(cancellationToken))
                    .Expected;
                if (request.Amount.MinorUnits > drawer)
                {
                    return BillingCommandServiceResult<CashMovementDto>.Invalid(
                        "Cash out exceeds the cash in the drawer.", ShiftErrorCodeNames.CashOutExceedsDrawer);
                }
            }

            var now = timeProvider.GetUtcNow();
            var movement = new CashMovementEntity
            {
                CashMovementId = Guid.NewGuid(),
                OrganizationId = shift.OrganizationId,
                BranchId = shift.BranchId,
                ShiftId = shift.ShiftId,
                CreatedByStaffUserId = actorStaffUserId,
                MovementType = request.MovementType,
                CurrencyCode = shift.CurrencyCode,
                AmountMinorUnits = request.Amount.MinorUnits,
                Reason = request.Reason.Trim(),
                CreatedAtUtc = now
            };

            dbContext.CashMovements.Add(movement);
            await dbContext.SaveChangesAsync(cancellationToken);

            var response = ToDto(movement);
            auditRecordStager.StageOnCommit(auditOnCommit, response);
            AddIdempotencyRecord(
                request.OrganizationId,
                shift.BranchId,
                CashMovementOperation,
                request.IdempotencyKey,
                requestHashInput,
                response,
                now);
            await dbContext.SaveChangesAsync(cancellationToken);

            return BillingCommandServiceResult<CashMovementDto>.Ok(response);
        }, () => ReplayIdempotencyAsync<CashMovementDto, object>(
            request.OrganizationId,
            branchId,
            CashMovementOperation,
            request.IdempotencyKey,
            requestHashInput,
            cancellationToken),
            // Два изъятия разом иначе оба видят полный ящик.
            IsolationLevel.Serializable,
            cancellationToken);
    }

    public async Task<BillingCommandServiceResult<ShiftDto>> CloseShiftAsync(
        Guid shiftId,
        Guid actorStaffUserId,
        CloseShiftRequest request,
        CancellationToken cancellationToken,
        AuditOnCommit<ShiftDto>? auditOnCommit = null)
    {
        // ПИН в отпечаток запроса не входит: хеш короткого кода из базы подбирается мгновенно.
        var requestHashInput = ShiftScopedRequest(shiftId, request with { SignOffPin = null });
        var shiftBranch = await GetShiftBranchAsync(request.OrganizationId, shiftId, cancellationToken);
        var branchId = shiftBranch ?? Guid.Empty;
        var idempotency = await GetExistingIdempotencyAsync<ShiftDto, object>(
            request.OrganizationId,
            branchId,
            ShiftCloseOperation,
            request.IdempotencyKey,
            requestHashInput,
            cancellationToken);

        if (idempotency is not null)
        {
            return idempotency;
        }

        if (shiftBranch is null)
        {
            return BillingCommandServiceResult<ShiftDto>.Missing("Shift was not found.");
        }

        if (request.CountedCash.MinorUnits < 0)
        {
            return BillingCommandServiceResult<ShiftDto>.Invalid("Counted cash amount cannot be negative.");
        }

        // До транзакции: промах по ПИНу обязан остаться в счётчике, а не откатиться вместе с отказом.
        var signerPin = await CheckSignerPinAsync(shiftId, actorStaffUserId, request, cancellationToken);

        return await ExecuteInTransactionAsync(async () =>
        {
            var shift = await dbContext.Shifts
                .SingleOrDefaultAsync(
                    candidate =>
                        candidate.OrganizationId == request.OrganizationId &&
                        candidate.ShiftId == shiftId,
                    cancellationToken);

            if (shift is null)
            {
                return BillingCommandServiceResult<ShiftDto>.Missing("Shift was not found.");
            }

            if (shift.State != ShiftStateNames.Open)
            {
                return BillingCommandServiceResult<ShiftDto>.Invalid(
                    "Shift is already closed.", ShiftErrorCodeNames.AlreadyClosed);
            }

            if (!string.Equals(shift.CurrencyCode, request.CountedCash.CurrencyCode.Trim(), StringComparison.OrdinalIgnoreCase))
            {
                return BillingCommandServiceResult<ShiftDto>.Invalid(
                    "Counted cash currency must match the shift currency.", ShiftErrorCodeNames.CurrencyMismatch);
            }

            var expectedCash = ShiftExpectedCash.Compute(
                shift,
                await dbContext.CashMovements.Where(movement => movement.ShiftId == shift.ShiftId).ToListAsync(cancellationToken),
                await dbContext.Payments.Where(payment => payment.ShiftId == shift.ShiftId).ToListAsync(cancellationToken),
                await dbContext.LedgerEntries.Where(entry => entry.ShiftId == shift.ShiftId).CashEntries(dbContext.LedgerEntries).ToListAsync(cancellationToken))
                .Expected;
            var difference = request.CountedCash.MinorUnits - expectedCash;
            var now = timeProvider.GetUtcNow();

            // Anti-fraud §5.7: a discrepancy over the branch tolerance cannot be closed over silently —
            // it needs a second manager's sign-off (≠ opener/closer), which itself holds the authority.
            // This blocks the "close over a shortfall, then quietly correct it away" path.
            var toleranceMinorUnits = MoneyControlPolicy.ResolveDiscrepancyTolerance(
                await dbContext.Branches
                    .Where(branch => branch.BranchId == shift.BranchId)
                    .Select(branch => branch.ShiftDiscrepancyToleranceMinorUnits)
                    .FirstOrDefaultAsync(cancellationToken),
                MoneyControlPolicy.DefaultDiscrepancyToleranceMinorUnits);

            if (Math.Abs(difference) > toleranceMinorUnits)
            {
                if (request.ManagerSignOffStaffUserId is not { } signOffUserId)
                {
                    return BillingCommandServiceResult<ShiftDto>.Invalid(
                        $"Cash discrepancy of {Math.Abs(difference)} exceeds the {toleranceMinorUnits} tolerance; a manager sign-off is required to close.",
                        ShiftErrorCodeNames.SignOffRequired);
                }

                if (await SignerRefusalAsync(shift, actorStaffUserId, signOffUserId, cancellationToken) is { } refusal)
                {
                    return BillingCommandServiceResult<ShiftDto>.Invalid(refusal.Error, refusal.Code);
                }

                if (signOffUserId == actorStaffUserId && string.IsNullOrWhiteSpace(request.SignOffReason))
                {
                    return BillingCommandServiceResult<ShiftDto>.Invalid(
                        "A reason is required when the closer signs the discrepancy off.",
                        ShiftErrorCodeNames.SignOffReasonRequired);
                }

                if (signerPin is not StaffPinCheck.Matched)
                {
                    return signerPin switch
                    {
                        StaffPinCheck.Wrong => BillingCommandServiceResult<ShiftDto>.Invalid(
                            "The signer's PIN does not match.", ShiftErrorCodeNames.SignOffPinInvalid),
                        StaffPinCheck.Locked => BillingCommandServiceResult<ShiftDto>.Invalid(
                            "Too many PIN attempts for this signer.", StaffAuthErrorCodeNames.TooManyPasswordAttempts),
                        _ => BillingCommandServiceResult<ShiftDto>.Invalid(
                            "Update the Panel: the signer must enter their PIN.", ShiftErrorCodeNames.SignOffPinRequired)
                    };
                }

                shift.ManagerSignOffStaffUserId = signOffUserId;
                shift.SignOffReason = request.SignOffReason?.Trim();
            }

            shift.State = ShiftStateNames.Closed;
            shift.ClosedByStaffUserId = actorStaffUserId;
            shift.CountedCashMinorUnits = request.CountedCash.MinorUnits;
            shift.ExpectedCashMinorUnits = expectedCash;
            shift.DifferenceMinorUnits = difference;
            shift.ClosingNote = request.ClosingNote.Trim();
            shift.ClosedAtUtc = now;

            await dbContext.SaveChangesAsync(cancellationToken);

            // Anti-fraud: alert the owner on cash variance over tolerance. The outbox write
            // participates in this transaction, so a rolled-back close never leaks an alert.
            if (discrepancyNotifier is not null)
            {
                await discrepancyNotifier.NotifyShiftClosedAsync(shift, cancellationToken);
            }

            var response = ToDto(shift);
            auditRecordStager.StageOnCommit(auditOnCommit, response);
            AddIdempotencyRecord(
                request.OrganizationId,
                shift.BranchId,
                ShiftCloseOperation,
                request.IdempotencyKey,
                requestHashInput,
                response,
                now);
            await dbContext.SaveChangesAsync(cancellationToken);

            return BillingCommandServiceResult<ShiftDto>.Ok(response);
        }, () => ReplayIdempotencyAsync<ShiftDto, object>(
            request.OrganizationId,
            branchId,
            ShiftCloseOperation,
            request.IdempotencyKey,
            requestHashInput,
            cancellationToken),
            IsolationLevel.Serializable,
            cancellationToken);
    }

    public async Task<ShiftCloseContextDto> GetCloseContextAsync(
        ShiftEntity shift, Guid closingStaffUserId, CancellationToken cancellationToken)
    {
        var tolerance = MoneyControlPolicy.ResolveDiscrepancyTolerance(
            await dbContext.Branches
                .Where(branch => branch.BranchId == shift.BranchId)
                .Select(branch => branch.ShiftDiscrepancyToleranceMinorUnits)
                .FirstOrDefaultAsync(cancellationToken),
            MoneyControlPolicy.DefaultDiscrepancyToleranceMinorUnits);

        var assignments = await dbContext.StaffRoleAssignments
            .AsNoTracking()
            .Where(role => role.OrganizationId == shift.OrganizationId
                && role.StaffUserId != shift.OpenedByStaffUserId
                && role.StaffUserId != closingStaffUserId)
            .Select(role => new { role.StaffUserId, role.RoleName })
            .ToListAsync(cancellationToken);
        var signerIds = assignments
            .GroupBy(role => role.StaffUserId)
            .Where(group => CanSignOff(group.Select(role => role.RoleName)))
            .Select(group => group.Key)
            .ToList();
        var signers = await dbContext.StaffUsers
            .AsNoTracking()
            .Where(user => user.OrganizationId == shift.OrganizationId && user.IsActive && signerIds.Contains(user.StaffUserId))
            .OrderBy(user => user.DisplayName)
            .Select(user => new ShiftSignerDto(user.StaffUserId, user.DisplayName))
            .ToListAsync(cancellationToken);

        var self = await CanSelfSignAsync(shift.OrganizationId, closingStaffUserId, cancellationToken)
            ? await dbContext.StaffUsers
                .AsNoTracking()
                .Where(user => user.OrganizationId == shift.OrganizationId && user.StaffUserId == closingStaffUserId && user.IsActive)
                .Select(user => new ShiftSignerDto(user.StaffUserId, user.DisplayName))
                .SingleOrDefaultAsync(cancellationToken)
            : null;

        return new ShiftCloseContextDto(tolerance, signers, self);
    }

    public async Task<ShiftDto?> GetLastClosedShiftAsync(
        Guid organizationId, Guid branchId, CancellationToken cancellationToken)
    {
        var shift = await dbContext.Shifts
            .AsNoTracking()
            .Where(candidate => candidate.OrganizationId == organizationId
                && candidate.BranchId == branchId
                && candidate.State == ShiftStateNames.Closed)
            .OrderByDescending(candidate => candidate.ClosedAtUtc)
            .FirstOrDefaultAsync(cancellationToken);
        return shift is null ? null : ToDto(shift);
    }

    private static bool CanSignOff(IEnumerable<string> roleNames)
    {
        var permissions = OrganizationPermissionCatalog.GetPermissions(roleNames.ToList());
        return permissions.Contains(OrganizationPermissionNames.CloseShift)
            || permissions.Contains(OrganizationPermissionNames.ManageShiftCash);
    }

    /// <summary>
    /// Сам себе закрывающий подписывает только тогда, когда старше него нет (он владелец) или звать
    /// некого: кроме него ни одного действующего сотрудника с этим правом. Иначе клуб с одним
    /// владельцем не закрыл бы смену с недостачей никогда.
    /// </summary>
    private async Task<bool> CanSelfSignAsync(Guid organizationId, Guid closingStaffUserId, CancellationToken cancellationToken)
    {
        var assignments = await dbContext.StaffRoleAssignments
            .AsNoTracking()
            .Where(role => role.OrganizationId == organizationId
                && dbContext.StaffUsers.Any(user => user.StaffUserId == role.StaffUserId && user.IsActive))
            .Select(role => new { role.StaffUserId, role.RoleName })
            .ToListAsync(cancellationToken);
        return assignments.Any(role => role.StaffUserId == closingStaffUserId && role.RoleName == OrganizationRoleNames.OrganizationOwner)
            || !assignments
                .Where(role => role.StaffUserId != closingStaffUserId)
                .GroupBy(role => role.StaffUserId)
                .Any(group => CanSignOff(group.Select(role => role.RoleName)));
    }

    /// <summary>Почему этому человеку подписывать нельзя; null — можно (ПИН проверяется отдельно).</summary>
    private async Task<(string Error, string Code)?> SignerRefusalAsync(
        ShiftEntity shift, Guid closingStaffUserId, Guid signOffUserId, CancellationToken cancellationToken)
    {
        var self = signOffUserId == closingStaffUserId;
        if (self
            ? !await CanSelfSignAsync(shift.OrganizationId, closingStaffUserId, cancellationToken)
            : signOffUserId == shift.OpenedByStaffUserId)
        {
            return ("Shift sign-off must be a manager other than the operator who opened or closed the shift.",
                ShiftErrorCodeNames.SignOffMustDiffer);
        }

        return self || await SignOffUserCanSignOffAsync(shift.OrganizationId, signOffUserId, cancellationToken)
            ? null
            : ("The sign-off user is not authorised to sign off a shift discrepancy.", ShiftErrorCodeNames.SignOffNotAuthorized);
    }

    /// <summary>
    /// Сверка ПИНа подписанта. Null — сверять нечего: подписи нет, ПИН не прислан или этому человеку
    /// подписывать нельзя (чужой счётчик попыток ради отказа не трогаем).
    /// </summary>
    private async Task<StaffPinCheck?> CheckSignerPinAsync(
        Guid shiftId, Guid closingStaffUserId, CloseShiftRequest request, CancellationToken cancellationToken)
    {
        if (request.ManagerSignOffStaffUserId is not { } signerId || string.IsNullOrEmpty(request.SignOffPin))
        {
            return null;
        }

        var shift = await dbContext.Shifts.AsNoTracking().SingleOrDefaultAsync(
            candidate => candidate.OrganizationId == request.OrganizationId && candidate.ShiftId == shiftId,
            cancellationToken);
        if (shift is null || shift.State != ShiftStateNames.Open
            || await SignerRefusalAsync(shift, closingStaffUserId, signerId, cancellationToken) is not null)
        {
            return null;
        }

        var signer = await dbContext.StaffUsers.SingleOrDefaultAsync(
            user => user.OrganizationId == request.OrganizationId && user.StaffUserId == signerId && user.IsActive,
            cancellationToken);
        return signer is null
            ? null
            : await PasswordHashingStaffCredentialService.CheckPinAsync(
                dbContext, signer, request.SignOffPin, timeProvider.GetUtcNow(), cancellationToken);
    }

    private async Task<bool> SignOffUserCanSignOffAsync(
        Guid organizationId,
        Guid signOffUserId,
        CancellationToken cancellationToken)
    {
        // Уволенный не подписывает: его нет в списке подписантов, и по идентификатору он тоже не проходит.
        if (!await dbContext.StaffUsers.AnyAsync(
                user => user.OrganizationId == organizationId && user.StaffUserId == signOffUserId && user.IsActive,
                cancellationToken))
        {
            return false;
        }

        var roles = await dbContext.StaffRoleAssignments
            .AsNoTracking()
            .Where(role => role.StaffUserId == signOffUserId && role.OrganizationId == organizationId)
            .Select(role => role.RoleName)
            .ToListAsync(cancellationToken);

        return roles.Count > 0 && CanSignOff(roles);
    }

    private async Task<Guid?> GetShiftBranchAsync(Guid organizationId, Guid shiftId, CancellationToken cancellationToken)
    {
        return await dbContext.Shifts
            .AsNoTracking()
            .Where(shift => shift.OrganizationId == organizationId && shift.ShiftId == shiftId)
            .Select(shift => (Guid?)shift.BranchId)
            .SingleOrDefaultAsync(cancellationToken);
    }

    private async Task<BillingCommandServiceResult<TResponse>?> GetExistingIdempotencyAsync<TResponse, TRequest>(
        Guid organizationId,
        Guid branchId,
        string operation,
        string idempotencyKey,
        TRequest request,
        CancellationToken cancellationToken)
    {
        if (string.IsNullOrWhiteSpace(idempotencyKey))
        {
            return BillingCommandServiceResult<TResponse>.Invalid("Idempotency key is required.");
        }

        var requestHash = IdempotencyRules.HashRequest(request);
        var idempotencyKeyHash = IdempotencyRules.HashKey(idempotencyKey);
        var existing = await dbContext.BillingCommandIdempotency
            .AsNoTracking()
            .SingleOrDefaultAsync(
                candidate =>
                    candidate.OrganizationId == organizationId &&
                    candidate.BranchId == branchId &&
                    candidate.Operation == operation &&
                    candidate.IdempotencyKeyHash == idempotencyKeyHash,
                cancellationToken);

        if (existing is null)
        {
            return null;
        }

        if (!string.Equals(existing.RequestHash, requestHash, StringComparison.Ordinal))
        {
            return BillingCommandServiceResult<TResponse>.RequestConflict(
                "Idempotency key was already used for a different request.",
                CommonErrorCodeNames.IdempotencyConflict);
        }

        var response = JsonSerializer.Deserialize<TResponse>(existing.ResponseJson, JsonSerializerOptions.Web);

        return response is null
            ? BillingCommandServiceResult<TResponse>.Invalid("Stored idempotent response could not be read.")
            : BillingCommandServiceResult<TResponse>.Ok(response);
    }

    private void AddIdempotencyRecord<TRequest, TResponse>(
        Guid organizationId,
        Guid branchId,
        string operation,
        string idempotencyKey,
        TRequest request,
        TResponse response,
        DateTimeOffset now)
    {
        dbContext.BillingCommandIdempotency.Add(new BillingCommandIdempotencyEntity
        {
            BillingCommandIdempotencyId = Guid.NewGuid(),
            OrganizationId = organizationId,
            BranchId = branchId,
            Operation = operation,
            IdempotencyKeyHash = IdempotencyRules.HashKey(idempotencyKey),
            RequestHash = IdempotencyRules.HashRequest(request),
            ResponseJson = JsonSerializer.Serialize(response, JsonSerializerOptions.Web),
            CreatedAtUtc = now,
            ExpiresAtUtc = now.Add(IdempotencyRules.Retention)
        });
    }

    private async Task<BillingCommandServiceResult<TResponse>?> ReplayIdempotencyAsync<TResponse, TRequest>(
        Guid organizationId,
        Guid branchId,
        string operation,
        string idempotencyKey,
        TRequest request,
        CancellationToken cancellationToken)
    {
        return await GetExistingIdempotencyAsync<TResponse, TRequest>(
            organizationId,
            branchId,
            operation,
            idempotencyKey,
            request,
            cancellationToken);
    }

    private async Task<BillingCommandServiceResult<TResponse>> ExecuteInTransactionAsync<TResponse>(
        Func<Task<BillingCommandServiceResult<TResponse>>> action,
        Func<Task<BillingCommandServiceResult<TResponse>?>>? recoverIdempotencyRaceAsync,
        IsolationLevel? isolationLevel,
        CancellationToken cancellationToken)
    {
        if (!dbContext.Database.IsRelational())
        {
            try
            {
                return await action();
            }
            catch (DbUpdateException) when (recoverIdempotencyRaceAsync is not null)
            {
                dbContext.ChangeTracker.Clear();
                var recovered = await recoverIdempotencyRaceAsync();

                if (recovered is not null)
                {
                    return recovered;
                }

                throw;
            }
        }

        // Serializable идёт общим путём с повтором проигравшей гонку попытки: без повтора конфликт
        // сериализации доходил до клиента ошибкой сервера.
        if (isolationLevel == IsolationLevel.Serializable)
        {
            return await SerializableTransaction.RunAsync(
                dbContext,
                action,
                recoverIdempotencyRaceAsync,
                () => BillingCommandServiceResult<TResponse>.RequestConflict(CommonErrorCodeNames.VersionConflict),
                cancellationToken);
        }

        await using var transaction = isolationLevel is null
            ? await dbContext.Database.BeginTransactionAsync(cancellationToken)
            : await dbContext.Database.BeginTransactionAsync(isolationLevel.Value, cancellationToken);
        try
        {
            var result = await action();
            await transaction.CommitAsync(cancellationToken);

            return result;
        }
        catch (DbUpdateException) when (recoverIdempotencyRaceAsync is not null)
        {
            await transaction.RollbackAsync(cancellationToken);
            dbContext.ChangeTracker.Clear();
            var recovered = await recoverIdempotencyRaceAsync();

            if (recovered is not null)
            {
                return recovered;
            }

            throw;
        }
    }

    private Task<BillingCommandServiceResult<TResponse>> ExecuteInTransactionAsync<TResponse>(
        Func<Task<BillingCommandServiceResult<TResponse>>> action,
        Func<Task<BillingCommandServiceResult<TResponse>?>>? recoverIdempotencyRaceAsync,
        CancellationToken cancellationToken)
    {
        return ExecuteInTransactionAsync(action, recoverIdempotencyRaceAsync, isolationLevel: null, cancellationToken);
    }

    private Task<BillingCommandServiceResult<TResponse>> ExecuteInTransactionAsync<TResponse>(
        Func<Task<BillingCommandServiceResult<TResponse>>> action,
        Func<Task<BillingCommandServiceResult<TResponse>?>>? recoverIdempotencyRaceAsync,
        IsolationLevel isolationLevel,
        CancellationToken cancellationToken)
    {
        return ExecuteInTransactionAsync(action, recoverIdempotencyRaceAsync, (IsolationLevel?)isolationLevel, cancellationToken);
    }

    private static object ShiftScopedRequest<TRequest>(Guid shiftId, TRequest request)
    {
        return new
        {
            ShiftId = shiftId,
            Request = request
        };
    }

    private static ShiftDto ToDto(ShiftEntity shift)
    {
        var countedCash = shift.ClosedAtUtc is null
            ? null
            : new MoneyDto(shift.CurrencyCode, shift.CountedCashMinorUnits);
        var expectedCash = shift.ClosedAtUtc is null
            ? null
            : new MoneyDto(shift.CurrencyCode, shift.ExpectedCashMinorUnits);
        var difference = shift.ClosedAtUtc is null
            ? null
            : new MoneyDto(shift.CurrencyCode, shift.DifferenceMinorUnits);

        return new ShiftDto(
            shift.ShiftId,
            shift.OrganizationId,
            shift.BranchId,
            shift.OpenedByStaffUserId,
            shift.ClosedByStaffUserId,
            shift.State,
            new MoneyDto(shift.CurrencyCode, shift.StartingCashMinorUnits),
            countedCash,
            expectedCash,
            difference,
            shift.OpeningNote,
            shift.ClosingNote,
            shift.OpenedAtUtc,
            shift.ClosedAtUtc,
            shift.ManagerSignOffStaffUserId,
            shift.SignOffReason);
    }

    private static CashMovementDto ToDto(CashMovementEntity movement)
    {
        return new CashMovementDto(
            movement.CashMovementId,
            movement.OrganizationId,
            movement.BranchId,
            movement.ShiftId,
            movement.CreatedByStaffUserId,
            movement.MovementType,
            new MoneyDto(movement.CurrencyCode, movement.AmountMinorUnits),
            movement.Reason,
            movement.CreatedAtUtc);
    }
}
