using System.Data;
using System.Text.Json;
using AFK4.Platform.Api.Audit;
using AFK4.Platform.Api.Data;
using AFK4.Platform.Api.Loyalty;
using AFK4.Platform.Api.Shifts;
using AFK4.Shared.Contracts.Billing;
using AFK4.Shared.Contracts.Common;
using AFK4.Shared.Contracts.Players;
using Microsoft.EntityFrameworkCore;

namespace AFK4.Platform.Api.Billing;

public sealed class EfBillingCommandService(
    PlatformDbContext dbContext,
    IOpenShiftResolver openShiftResolver,
    TimeProvider timeProvider,
    ILoyaltyAccrualService loyaltyAccrualService,
    ReferralService referralService,
    IAuditRecordStager auditRecordStager)
{
    private const string PlayerCreateOperation = "player-create";
    private const string WalletTopUpOperation = "wallet-top-up";
    private const string RefundOperation = "refund";
    private const string ManualCorrectionOperation = "manual-correction";
    private const string DebtPaymentOperation = "debt-payment";

    // Своя операция идемпотентности: у стойки и у игрока разные источники денег, и ключ одного
    // не должен молча возвращать результат другого.
    private const string WalletDebtPaymentOperation = "wallet-debt-payment";
    private static readonly JsonSerializerOptions JsonOptions = new(JsonSerializerDefaults.Web);

    public async Task<BillingCommandServiceResult<PlayerAccountDto>> CreatePlayerAccountAsync(
        Guid branchId,
        Guid actorStaffUserId,
        CreatePlayerAccountRequest request,
        CancellationToken cancellationToken)
    {
        var idempotency = await GetExistingIdempotencyAsync<PlayerAccountDto, CreatePlayerAccountRequest>(
            request.OrganizationId,
            branchId,
            PlayerCreateOperation,
            request.IdempotencyKey,
            request,
            cancellationToken);

        if (idempotency is not null)
        {
            return idempotency;
        }

        if (request.OrganizationId == Guid.Empty)
        {
            return BillingCommandServiceResult<PlayerAccountDto>.Invalid("Organization id is required.");
        }

        if (string.IsNullOrWhiteSpace(request.DisplayName))
        {
            return BillingCommandServiceResult<PlayerAccountDto>.Invalid("Display name is required.");
        }

        return await ExecuteInTransactionAsync(async () =>
        {
            var now = timeProvider.GetUtcNow();
            var player = new PlayerAccountEntity
            {
                PlayerAccountId = Guid.NewGuid(),
                OrganizationId = request.OrganizationId,
                HomeBranchId = branchId,
                DisplayName = request.DisplayName.Trim(),
                PhoneNumber = string.IsNullOrWhiteSpace(request.PhoneNumber) ? null : request.PhoneNumber.Trim(),
                IsActive = true,
                CreatedAtUtc = now
            };

            dbContext.PlayerAccounts.Add(player);
            await dbContext.SaveChangesAsync(cancellationToken);

            var response = ToDto(player);
            AddIdempotencyRecord(
                request.OrganizationId,
                branchId,
                PlayerCreateOperation,
                request.IdempotencyKey,
                request,
                response,
                now);
            await dbContext.SaveChangesAsync(cancellationToken);

            return BillingCommandServiceResult<PlayerAccountDto>.Ok(response);
        }, () => ReplayIdempotencyAsync<PlayerAccountDto, CreatePlayerAccountRequest>(
            request.OrganizationId,
            branchId,
            PlayerCreateOperation,
            request.IdempotencyKey,
            request,
            cancellationToken), cancellationToken);
    }

    public async Task<BillingCommandServiceResult<PlayerAccountDto>> UpdatePlayerAccountAsync(
        Guid branchId,
        Guid actorStaffUserId,
        Guid playerAccountId,
        UpdatePlayerAccountRequest request,
        CancellationToken cancellationToken)
    {
        if (string.IsNullOrWhiteSpace(request.DisplayName))
        {
            return BillingCommandServiceResult<PlayerAccountDto>.Invalid("Display name is required.");
        }

        var player = await dbContext.PlayerAccounts.SingleOrDefaultAsync(
            p => p.PlayerAccountId == playerAccountId
                && p.OrganizationId == request.OrganizationId
                && p.HomeBranchId == branchId,
            cancellationToken);
        if (player is null)
        {
            return BillingCommandServiceResult<PlayerAccountDto>.Missing("Player not found.");
        }

        player.DisplayName = request.DisplayName.Trim();
        player.PhoneNumber = string.IsNullOrWhiteSpace(request.PhoneNumber) ? null : request.PhoneNumber.Trim();
        await dbContext.SaveChangesAsync(cancellationToken);

        return BillingCommandServiceResult<PlayerAccountDto>.Ok(ToDto(player));
    }

    public async Task<BillingCommandServiceResult<PlayerAccountDto>> SetPlayerActiveStateAsync(
        Guid branchId,
        Guid actorStaffUserId,
        Guid playerAccountId,
        SetPlayerActiveStateRequest request,
        CancellationToken cancellationToken)
    {
        var player = await dbContext.PlayerAccounts.SingleOrDefaultAsync(
            p => p.PlayerAccountId == playerAccountId
                && p.OrganizationId == request.OrganizationId
                && p.HomeBranchId == branchId,
            cancellationToken);
        if (player is null)
        {
            return BillingCommandServiceResult<PlayerAccountDto>.Missing("Player not found.");
        }

        player.IsActive = request.IsActive;
        await dbContext.SaveChangesAsync(cancellationToken);

        return BillingCommandServiceResult<PlayerAccountDto>.Ok(ToDto(player));
    }

    public Task<BillingCommandServiceResult<WalletSummaryDto>> TopUpWalletAsync(
        Guid playerAccountId,
        Guid branchId,
        Guid actorStaffUserId,
        TopUpWalletRequest request,
        CancellationToken cancellationToken,
        AuditOnCommit<WalletSummaryDto>? auditOnCommit = null) =>
        TopUpWalletCoreAsync(playerAccountId, branchId, actorStaffUserId, request,
            requireOpenShift: true, auditOnCommit, cancellationToken);

    // Перевод на карту клуба, подтверждённый на стойке: деньги не в ящике, поэтому в смену
    // запись не попадает, иначе закрытие показало бы недостачу на сумму всех переводов.
    public Task<BillingCommandServiceResult<WalletSummaryDto>> CreditCardTransferTopUpAsync(
        Guid playerAccountId,
        Guid branchId,
        Guid actorStaffUserId,
        TopUpWalletRequest request,
        CancellationToken cancellationToken,
        AuditOnCommit<WalletSummaryDto>? auditOnCommit = null) =>
        TopUpWalletCoreAsync(playerAccountId, branchId, actorStaffUserId, request,
            requireOpenShift: false, auditOnCommit, cancellationToken);

    public Task<BillingCommandServiceResult<WalletSummaryDto>> CreditOnlineTopUpAsync(
        Guid playerAccountId,
        Guid branchId,
        TopUpWalletRequest request,
        CancellationToken cancellationToken) =>
        TopUpWalletCoreAsync(playerAccountId, branchId, actorStaffUserId: Guid.Empty, request,
            requireOpenShift: false, auditOnCommit: null, cancellationToken);

    private async Task<BillingCommandServiceResult<WalletSummaryDto>> TopUpWalletCoreAsync(
        Guid playerAccountId,
        Guid branchId,
        Guid actorStaffUserId,
        TopUpWalletRequest request,
        bool requireOpenShift,
        AuditOnCommit<WalletSummaryDto>? auditOnCommit,
        CancellationToken cancellationToken)
    {
        var idempotency = await GetExistingIdempotencyAsync<WalletSummaryDto, object>(
            request.OrganizationId,
            branchId,
            WalletTopUpOperation,
            request.IdempotencyKey,
            PlayerScopedRequest(playerAccountId, request),
            cancellationToken);

        if (idempotency is not null)
        {
            return idempotency;
        }

        var player = await FindPlayerAsync(request.OrganizationId, branchId, playerAccountId, cancellationToken);
        if (player is null)
        {
            return BillingCommandServiceResult<WalletSummaryDto>.Missing("Player account was not found.");
        }

        if (request.Amount.MinorUnits <= 0)
        {
            return BillingCommandServiceResult<WalletSummaryDto>.Invalid("Top-up amount must be positive.");
        }

        if (string.IsNullOrWhiteSpace(request.Amount.CurrencyCode))
        {
            return BillingCommandServiceResult<WalletSummaryDto>.Invalid("Currency code is required.");
        }

        if (string.IsNullOrWhiteSpace(request.Reason))
        {
            return BillingCommandServiceResult<WalletSummaryDto>.Invalid("Reason is required.");
        }

        var currencyValidation = await GetLedgerCurrencyForWriteAsync<WalletSummaryDto>(
            playerAccountId,
            request.Amount.CurrencyCode,
            cancellationToken);
        if (currencyValidation.Error is not null)
        {
            return currencyValidation.Error;
        }

        Guid? shiftId = null;
        if (requireOpenShift)
        {
            var openShift = await RequireOpenShiftAsync<WalletSummaryDto>(
                request.OrganizationId,
                branchId,
                cancellationToken);
            if (openShift.Error is not null)
            {
                return openShift.Error;
            }

            shiftId = openShift.ShiftId;
        }

        var topUpEntry = BillingEntryFactory.Create(
            request.OrganizationId,
            branchId,
            playerAccountId,
            sessionId: null,
            playerPackageId: null,
            LedgerEntryTypeNames.TopUp,
            LedgerAccountTypeNames.Wallet,
            request.Amount.MinorUnits,
            quantitySeconds: 0,
            currencyValidation.CurrencyCode,
            description: LedgerEntryTypeNames.TopUp,
            request.Reason.Trim(),
            reversesLedgerEntryId: null,
            actorStaffUserId,
            timeProvider.GetUtcNow(),
            shiftId);

        var cashbackEntry = await loyaltyAccrualService.BuildCashbackEntryAsync(
            LoyaltyAccrualSource.TopUp,
            request.OrganizationId,
            branchId,
            playerAccountId,
            sessionId: null,
            request.Amount.MinorUnits,
            currencyValidation.CurrencyCode,
            reason: "cashback:topup",
            timeProvider.GetUtcNow(),
            cancellationToken);

        // Приглашение закрывается ПЕРВЫМ настоящим пополнением друга, а не вводом кода: код —
        // это обещание прийти, а платит клуб за приход. Записи бонуса едут в той же транзакции,
        // что и пополнение, иначе деньги за друга однажды переживут причину своего появления.
        var referralEntries = await referralService.BuildTopUpRewardEntriesAsync(
            request.OrganizationId,
            branchId,
            playerAccountId,
            request.Amount.MinorUnits,
            currencyValidation.CurrencyCode,
            timeProvider.GetUtcNow(),
            cancellationToken);

        var extraEntries = new List<LedgerEntryEntity>();
        if (cashbackEntry is not null)
        {
            extraEntries.Add(cashbackEntry);
        }

        extraEntries.AddRange(referralEntries);

        return await ExecuteLedgerSummaryCommandAsync(
            request.OrganizationId,
            branchId,
            WalletTopUpOperation,
            request.IdempotencyKey,
            request,
            PlayerScopedRequest(playerAccountId, request),
            topUpEntry,
            extraEntries.Count == 0 ? null : extraEntries.ToArray(),
            auditOnCommit,
            cancellationToken);
    }

    public async Task<BillingCommandServiceResult<LedgerEntryDto>> RefundLedgerEntryAsync(
        Guid branchId,
        Guid actorStaffUserId,
        RefundLedgerEntryRequest request,
        CancellationToken cancellationToken,
        AuditOnCommit<LedgerEntryDto>? auditOnCommit = null)
    {
        var idempotency = await GetExistingIdempotencyAsync<LedgerEntryDto, RefundLedgerEntryRequest>(
            request.OrganizationId,
            branchId,
            RefundOperation,
            request.IdempotencyKey,
            request,
            cancellationToken);

        if (idempotency is not null)
        {
            return idempotency;
        }

        if (request.Amount.MinorUnits <= 0)
        {
            return BillingCommandServiceResult<LedgerEntryDto>.Invalid("Refund amount must be positive.");
        }

        if (string.IsNullOrWhiteSpace(request.Amount.CurrencyCode))
        {
            return BillingCommandServiceResult<LedgerEntryDto>.Invalid("Currency code is required.");
        }

        if (string.IsNullOrWhiteSpace(request.Reason))
        {
            return BillingCommandServiceResult<LedgerEntryDto>.Invalid("Reason is required.");
        }

        return await ExecuteInTransactionAsync(async () =>
        {
            var now = timeProvider.GetUtcNow();
            var original = await dbContext.LedgerEntries
                .AsNoTracking()
                .SingleOrDefaultAsync(
                    entry =>
                        entry.OrganizationId == request.OrganizationId &&
                        entry.BranchId == branchId &&
                        entry.LedgerEntryId == request.LedgerEntryId,
                    cancellationToken);

            if (original is null)
            {
                return BillingCommandServiceResult<LedgerEntryDto>.Missing("Ledger entry was not found.");
            }

            if (!string.Equals(original.CurrencyCode, request.Amount.CurrencyCode.Trim(), StringComparison.OrdinalIgnoreCase))
            {
                return BillingCommandServiceResult<LedgerEntryDto>.Invalid("Refund currency must match the original entry currency.");
            }

            if (original.AmountMinorUnits == 0)
            {
                return BillingCommandServiceResult<LedgerEntryDto>.Invalid("Refund amount cannot exceed the original amount.");
            }

            var originalAmountAbs = Math.Abs(original.AmountMinorUnits);
            var alreadyRefundedAbs = await GetAlreadyRefundedAmountAsync(original.LedgerEntryId, cancellationToken);
            var remainingRefundable = originalAmountAbs - alreadyRefundedAbs;

            if (request.Amount.MinorUnits > remainingRefundable)
            {
                return BillingCommandServiceResult<LedgerEntryDto>.Invalid(
                    "Refund amount cannot exceed the remaining refundable amount.",
                    BillingErrorCodeNames.RefundExceedsRemaining);
            }

            var openShift = await RequireOpenShiftAsync<LedgerEntryDto>(
                request.OrganizationId,
                branchId,
                cancellationToken);
            if (openShift.Error is not null)
            {
                return openShift.Error;
            }

            var refundAmount = original.AmountMinorUnits > 0
                ? -request.Amount.MinorUnits
                : request.Amount.MinorUnits;
            var refund = BillingEntryFactory.Create(
                original.OrganizationId,
                original.BranchId,
                original.PlayerAccountId,
                original.SessionId,
                original.PlayerPackageId,
                LedgerEntryTypeNames.Refund,
                original.AccountType,
                refundAmount,
                quantitySeconds: 0,
                original.CurrencyCode,
                description: LedgerEntryTypeNames.Refund,
                request.Reason.Trim(),
                original.LedgerEntryId,
                actorStaffUserId,
                now,
                openShift.ShiftId);

            dbContext.LedgerEntries.Add(refund);
            await dbContext.SaveChangesAsync(cancellationToken);

            var response = LedgerBalanceProjector.ToDto(refund);
            auditRecordStager.StageOnCommit(auditOnCommit, response);
            AddIdempotencyRecord(
                request.OrganizationId,
                branchId,
                RefundOperation,
                request.IdempotencyKey,
                request,
                response,
                now);
            await dbContext.SaveChangesAsync(cancellationToken);

            return BillingCommandServiceResult<LedgerEntryDto>.Ok(response);
        }, () => ReplayIdempotencyAsync<LedgerEntryDto, RefundLedgerEntryRequest>(
            request.OrganizationId,
            branchId,
            RefundOperation,
            request.IdempotencyKey,
            request,
            cancellationToken),
            IsolationLevel.Serializable,
            cancellationToken);
    }

    public async Task<BillingCommandServiceResult<WalletSummaryDto>> ManualCorrectionAsync(
        Guid playerAccountId,
        Guid branchId,
        Guid actorStaffUserId,
        ManualLedgerCorrectionRequest request,
        CancellationToken cancellationToken,
        AuditOnCommit<WalletSummaryDto>? auditOnCommit = null)
    {
        var idempotency = await GetExistingIdempotencyAsync<WalletSummaryDto, object>(
            request.OrganizationId,
            branchId,
            ManualCorrectionOperation,
            request.IdempotencyKey,
            PlayerScopedRequest(playerAccountId, request),
            cancellationToken);

        if (idempotency is not null)
        {
            return idempotency;
        }

        var player = await FindPlayerAsync(request.OrganizationId, branchId, playerAccountId, cancellationToken);
        if (player is null)
        {
            return BillingCommandServiceResult<WalletSummaryDto>.Missing("Player account was not found.");
        }

        if (!IsManualCorrectionAccountType(request.AccountType))
        {
            return BillingCommandServiceResult<WalletSummaryDto>.Invalid("Unsupported ledger account type.");
        }

        if (string.IsNullOrWhiteSpace(request.Reason) || request.Reason.Trim().Length < 8)
        {
            return BillingCommandServiceResult<WalletSummaryDto>.Invalid(
                "Manual correction reason must be at least 8 characters.",
                BillingErrorCodeNames.CorrectionReasonTooShort);
        }

        if (string.IsNullOrWhiteSpace(request.Amount.CurrencyCode))
        {
            return BillingCommandServiceResult<WalletSummaryDto>.Invalid("Currency code is required.");
        }

        var currencyValidation = await GetLedgerCurrencyForWriteAsync<WalletSummaryDto>(
            playerAccountId,
            request.Amount.CurrencyCode,
            cancellationToken);
        if (currencyValidation.Error is not null)
        {
            return currencyValidation.Error;
        }

        var openShift = await RequireOpenShiftAsync<WalletSummaryDto>(
            request.OrganizationId,
            branchId,
            cancellationToken);
        if (openShift.Error is not null)
        {
            return openShift.Error;
        }

        return await ExecuteLedgerSummaryCommandAsync(
            request.OrganizationId,
            branchId,
            ManualCorrectionOperation,
            request.IdempotencyKey,
            request,
            PlayerScopedRequest(playerAccountId, request),
            BillingEntryFactory.Create(
                request.OrganizationId,
                branchId,
                playerAccountId,
                sessionId: null,
                playerPackageId: null,
                LedgerEntryTypeNames.ManualCorrection,
                request.AccountType,
                request.Amount.MinorUnits,
                request.QuantitySeconds,
                currencyValidation.CurrencyCode,
                description: LedgerEntryTypeNames.ManualCorrection,
                request.Reason.Trim(),
                reversesLedgerEntryId: null,
                actorStaffUserId,
                timeProvider.GetUtcNow(),
                openShift.ShiftId),
            additionalEntries: null,
            auditOnCommit,
            cancellationToken);
    }

    public async Task<BillingCommandServiceResult<WalletSummaryDto>> PayDebtAsync(
        Guid playerAccountId,
        Guid branchId,
        Guid actorStaffUserId,
        PayDebtRequest request,
        CancellationToken cancellationToken,
        AuditOnCommit<WalletSummaryDto>? auditOnCommit = null)
    {
        var idempotency = await GetExistingIdempotencyAsync<WalletSummaryDto, object>(
            request.OrganizationId,
            branchId,
            DebtPaymentOperation,
            request.IdempotencyKey,
            PlayerScopedRequest(playerAccountId, request),
            cancellationToken);

        if (idempotency is not null)
        {
            return idempotency;
        }

        var player = await FindPlayerAsync(request.OrganizationId, branchId, playerAccountId, cancellationToken);
        if (player is null)
        {
            return BillingCommandServiceResult<WalletSummaryDto>.Missing("Player account was not found.");
        }

        if (request.Amount.MinorUnits <= 0)
        {
            return BillingCommandServiceResult<WalletSummaryDto>.Invalid("Debt payment amount must be positive.");
        }

        if (string.IsNullOrWhiteSpace(request.Amount.CurrencyCode))
        {
            return BillingCommandServiceResult<WalletSummaryDto>.Invalid("Currency code is required.");
        }

        if (string.IsNullOrWhiteSpace(request.Reason))
        {
            return BillingCommandServiceResult<WalletSummaryDto>.Invalid("Reason is required.");
        }

        var currencyValidation = await GetLedgerCurrencyForWriteAsync<WalletSummaryDto>(
            playerAccountId,
            request.Amount.CurrencyCode,
            cancellationToken);
        if (currencyValidation.Error is not null)
        {
            return currencyValidation.Error;
        }

        var current = await LedgerBalanceProjector.GetWalletSummaryAsync(dbContext, playerAccountId, cancellationToken);
        if (current is null)
        {
            return BillingCommandServiceResult<WalletSummaryDto>.Missing("Player wallet summary was not found.");
        }

        if (current.DebtBalance.MinorUnits < request.Amount.MinorUnits)
        {
            return BillingCommandServiceResult<WalletSummaryDto>.Invalid(
                "Debt payment cannot exceed current debt balance.",
                BillingErrorCodeNames.DebtPaymentExceedsBalance);
        }

        var openShift = await RequireOpenShiftAsync<WalletSummaryDto>(
            request.OrganizationId,
            branchId,
            cancellationToken);
        if (openShift.Error is not null)
        {
            return openShift.Error;
        }

        return await ExecuteLedgerSummaryCommandAsync(
            request.OrganizationId,
            branchId,
            DebtPaymentOperation,
            request.IdempotencyKey,
            request,
            PlayerScopedRequest(playerAccountId, request),
            BillingEntryFactory.Create(
                request.OrganizationId,
                branchId,
                playerAccountId,
                sessionId: null,
                playerPackageId: null,
                LedgerEntryTypeNames.DebtPayment,
                LedgerAccountTypeNames.Debt,
                -request.Amount.MinorUnits,
                quantitySeconds: 0,
                currencyValidation.CurrencyCode,
                description: LedgerEntryTypeNames.DebtPayment,
                request.Reason.Trim(),
                reversesLedgerEntryId: null,
                actorStaffUserId,
                timeProvider.GetUtcNow(),
                openShift.ShiftId),
            additionalEntries: null,
            auditOnCommit,
            cancellationToken);
    }

    /// <summary>
    /// Игрок гасит долг собственными деньгами с кошелька.
    ///
    /// Отличие от <see cref="PayDebtAsync"/> не в том, кто нажал, а в том, откуда деньги. У стойки
    /// они приходят наличными в ящик, поэтому там нужна открытая смена и хватает одной записи —
    /// уменьшения долга. Здесь деньги уже лежат на кошельке этого же игрока: записи две, долг
    /// минус и кошелёк минус, иначе сумма возникала бы из ниоткуда. Смена не нужна и не
    /// спрашивается: ящик не открывается, а игрок платит из дома в три часа ночи.
    /// </summary>
    public async Task<BillingCommandServiceResult<WalletSummaryDto>> PayDebtFromWalletAsync(
        Guid playerAccountId,
        Guid organizationId,
        Guid branchId,
        Guid actorStaffUserId,
        MoneyDto amount,
        string idempotencyKey,
        CancellationToken cancellationToken)
    {
        var hashInput = new { playerAccountId, organizationId, branchId, amount };
        var idempotency = await GetExistingIdempotencyAsync<WalletSummaryDto, object>(
            organizationId,
            branchId,
            WalletDebtPaymentOperation,
            idempotencyKey,
            hashInput,
            cancellationToken);

        if (idempotency is not null)
        {
            return idempotency;
        }

        var player = await FindPlayerAsync(organizationId, branchId, playerAccountId, cancellationToken);
        if (player is null)
        {
            return BillingCommandServiceResult<WalletSummaryDto>.Missing("Player account was not found.");
        }

        if (amount.MinorUnits <= 0)
        {
            return BillingCommandServiceResult<WalletSummaryDto>.Invalid("Debt payment amount must be positive.");
        }

        var currencyValidation = await GetLedgerCurrencyForWriteAsync<WalletSummaryDto>(
            playerAccountId,
            amount.CurrencyCode,
            cancellationToken);
        if (currencyValidation.Error is not null)
        {
            return currencyValidation.Error;
        }

        var current = await LedgerBalanceProjector.GetWalletSummaryAsync(dbContext, playerAccountId, cancellationToken);
        if (current is null)
        {
            return BillingCommandServiceResult<WalletSummaryDto>.Missing("Player wallet summary was not found.");
        }

        if (current.DebtBalance.MinorUnits < amount.MinorUnits)
        {
            return BillingCommandServiceResult<WalletSummaryDto>.Invalid(
                "Debt payment cannot exceed current debt balance.",
                BillingErrorCodeNames.DebtPaymentExceedsBalance);
        }

        // Остаток кошелька и есть то, что можно потратить: заморозка под бронь — отрицательная
        // запись журнала, она уже вычтена (см. LedgerBalanceProjector). «Придержано» объясняет,
        // куда делась часть остатка, а не хранит деньги отдельно, и вычитать его второй раз значит
        // отказать игроку, у которого деньги есть.
        if (current.WalletBalance.MinorUnits < amount.MinorUnits)
        {
            // Машинный код, а не фраза: этот же отказ уже называется так в магазине, брони и
            // старте сессии, и интерфейсы умеют его переводить.
            return BillingCommandServiceResult<WalletSummaryDto>.Invalid("Wallet balance is not enough to pay this debt.", BillingErrorCodeNames.InsufficientFunds);
        }

        var now = timeProvider.GetUtcNow();
        var reason = LedgerEntryTypeNames.DebtPayment;

        return await ExecuteLedgerSummaryCommandAsync(
            organizationId,
            branchId,
            WalletDebtPaymentOperation,
            idempotencyKey,
            hashInput,
            hashInput,
            BillingEntryFactory.Create(
                organizationId,
                branchId,
                playerAccountId,
                sessionId: null,
                playerPackageId: null,
                LedgerEntryTypeNames.DebtPayment,
                LedgerAccountTypeNames.Debt,
                -amount.MinorUnits,
                quantitySeconds: 0,
                currencyValidation.CurrencyCode,
                description: LedgerEntryTypeNames.DebtPayment,
                reason,
                reversesLedgerEntryId: null,
                actorStaffUserId,
                now,
                // Смены нет и быть не должно: наличные не двигались, ящик не открывался.
                shiftId: null),
            additionalEntries:
            [
                BillingEntryFactory.Create(
                    organizationId,
                    branchId,
                    playerAccountId,
                    sessionId: null,
                    playerPackageId: null,
                    LedgerEntryTypeNames.WalletPayment,
                    LedgerAccountTypeNames.Wallet,
                    -amount.MinorUnits,
                    quantitySeconds: 0,
                    currencyValidation.CurrencyCode,
                    description: LedgerEntryTypeNames.WalletPayment,
                    reason,
                    reversesLedgerEntryId: null,
                    actorStaffUserId,
                    now,
                    shiftId: null)
            ],
            auditOnCommit: null,
            cancellationToken);
    }

    private async Task<BillingCommandServiceResult<WalletSummaryDto>> ExecuteLedgerSummaryCommandAsync<TRequest>(
        Guid organizationId,
        Guid branchId,
        string operation,
        string idempotencyKey,
        TRequest request,
        object requestHashInput,
        LedgerEntryEntity entry,
        IReadOnlyList<LedgerEntryEntity>? additionalEntries,
        AuditOnCommit<WalletSummaryDto>? auditOnCommit,
        CancellationToken cancellationToken)
    {
        return await ExecuteInTransactionAsync(async () =>
        {
            dbContext.LedgerEntries.Add(entry);
            if (additionalEntries is { Count: > 0 })
            {
                dbContext.LedgerEntries.AddRange(additionalEntries);
            }
            await dbContext.SaveChangesAsync(cancellationToken);

            var summary = await LedgerBalanceProjector.GetWalletSummaryAsync(dbContext, entry.PlayerAccountId!.Value, cancellationToken);
            if (summary is null)
            {
                return BillingCommandServiceResult<WalletSummaryDto>.Missing("Player wallet summary was not found.");
            }

            auditRecordStager.StageOnCommit(auditOnCommit, summary);
            AddIdempotencyRecord(
                organizationId,
                branchId,
                operation,
                idempotencyKey,
                requestHashInput,
                summary,
                entry.CreatedAtUtc);
            await dbContext.SaveChangesAsync(cancellationToken);

            return BillingCommandServiceResult<WalletSummaryDto>.Ok(summary);
        }, () => ReplayIdempotencyAsync<WalletSummaryDto, object>(
            organizationId,
            branchId,
            operation,
            idempotencyKey,
            requestHashInput,
            cancellationToken), cancellationToken);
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

        var requestHash = HashRequest(request);
        var idempotencyKeyHash = BillingCommandIdempotencyKeyHasher.Hash(idempotencyKey);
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

        var response = JsonSerializer.Deserialize<TResponse>(existing.ResponseJson, JsonOptions);

        return response is null
            ? BillingCommandServiceResult<TResponse>.Invalid("Stored idempotent response could not be read.")
            : BillingCommandServiceResult<TResponse>.Ok(response);
    }

    private async Task<PlayerAccountEntity?> FindPlayerAsync(
        Guid organizationId,
        Guid branchId,
        Guid playerAccountId,
        CancellationToken cancellationToken)
    {
        return await dbContext.PlayerAccounts
            .AsNoTracking()
            .SingleOrDefaultAsync(
                player =>
                    player.OrganizationId == organizationId &&
                    player.HomeBranchId == branchId &&
                    player.PlayerAccountId == playerAccountId,
                cancellationToken);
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
            IdempotencyKeyHash = BillingCommandIdempotencyKeyHasher.Hash(idempotencyKey),
            RequestHash = HashRequest(request),
            ResponseJson = JsonSerializer.Serialize(response, JsonOptions),
            CreatedAtUtc = now,
            ExpiresAtUtc = now.AddDays(1)
        });
    }

    private static PlayerAccountDto ToDto(PlayerAccountEntity player)
    {
        return new PlayerAccountDto(
            player.PlayerAccountId,
            player.OrganizationId,
            player.HomeBranchId,
            player.DisplayName,
            player.PhoneNumber,
            player.IsActive,
            player.CreatedAtUtc,
            player.PlatformPersonId,
            player.CreatedFromApp);
    }

    private async Task<long> GetAlreadyRefundedAmountAsync(Guid originalLedgerEntryId, CancellationToken cancellationToken)
    {
        var refundAmounts = await dbContext.LedgerEntries
            .AsNoTracking()
            .Where(entry =>
                entry.ReversesLedgerEntryId == originalLedgerEntryId &&
                (entry.EntryType == LedgerEntryTypeNames.Refund || entry.EntryType == LedgerEntryTypeNames.Reversal))
            .Select(entry => entry.AmountMinorUnits)
            .ToListAsync(cancellationToken);

        return refundAmounts.Sum(Math.Abs);
    }

    private sealed record LedgerCurrencyValidation<TResponse>(
        BillingCommandServiceResult<TResponse>? Error,
        string CurrencyCode);

    private async Task<LedgerCurrencyValidation<TResponse>> GetLedgerCurrencyForWriteAsync<TResponse>(
        Guid playerAccountId,
        string requestedCurrencyCode,
        CancellationToken cancellationToken)
    {
        var normalizedRequestedCurrency = requestedCurrencyCode.Trim();
        var rawCurrencies = await dbContext.LedgerEntries
            .AsNoTracking()
            .Where(entry => entry.PlayerAccountId == playerAccountId)
            .Select(entry => entry.CurrencyCode)
            .ToListAsync(cancellationToken);
        var currencies = rawCurrencies
            .Distinct(StringComparer.OrdinalIgnoreCase)
            .ToList();

        if (currencies.Count > 1)
        {
            return new LedgerCurrencyValidation<TResponse>(
                BillingCommandServiceResult<TResponse>.Invalid("Player ledger contains multiple currencies."),
                normalizedRequestedCurrency.ToUpperInvariant());
        }

        var existingCurrency = currencies.SingleOrDefault();
        if (existingCurrency is not null &&
            !string.Equals(existingCurrency, normalizedRequestedCurrency, StringComparison.OrdinalIgnoreCase))
        {
            return new LedgerCurrencyValidation<TResponse>(
                BillingCommandServiceResult<TResponse>.Invalid("Requested currency must match the player ledger currency."),
                existingCurrency);
        }

        return new LedgerCurrencyValidation<TResponse>(
            Error: null,
            CurrencyCode: existingCurrency ?? normalizedRequestedCurrency.ToUpperInvariant());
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

    private sealed record OpenShiftValidation<TResponse>(
        BillingCommandServiceResult<TResponse>? Error,
        Guid ShiftId);

    private async Task<OpenShiftValidation<TResponse>> RequireOpenShiftAsync<TResponse>(
        Guid organizationId,
        Guid branchId,
        CancellationToken cancellationToken)
    {
        var openShift = await openShiftResolver.GetOpenShiftIdAsync(organizationId, branchId, cancellationToken);

        return openShift.Succeeded && openShift.Response != Guid.Empty
            ? new OpenShiftValidation<TResponse>(null, openShift.Response)
            : new OpenShiftValidation<TResponse>(
                BillingCommandServiceResult<TResponse>.Invalid(openShift.Error ?? EfShiftService.OpenShiftRequiredCode),
                Guid.Empty);
    }

    private static bool IsManualCorrectionAccountType(string accountType)
    {
        return accountType is
            LedgerAccountTypeNames.Wallet or
            LedgerAccountTypeNames.Debt;
    }

    private static string HashRequest<TRequest>(TRequest request)
    {
        return BillingCommandIdempotencyKeyHasher.Hash(JsonSerializer.Serialize(request, JsonOptions));
    }

    private static object PlayerScopedRequest<TRequest>(Guid playerAccountId, TRequest request)
    {
        return new
        {
            PlayerAccountId = playerAccountId,
            Request = request
        };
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
        IsolationLevel isolationLevel,
        CancellationToken cancellationToken)
    {
        return ExecuteInTransactionAsync(action, recoverIdempotencyRaceAsync, (IsolationLevel?)isolationLevel, cancellationToken);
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
        CancellationToken cancellationToken)
    {
        return ExecuteInTransactionAsync(action, recoverIdempotencyRaceAsync: null, isolationLevel: null, cancellationToken);
    }
}
