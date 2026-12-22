using AFK4.Platform.Api.Data;
using AFK4.Platform.Api.Loyalty;
using AFK4.Platform.Api.Sessions;
using AFK4.Platform.Api.Shifts;
using AFK4.Shared.Contracts.Loyalty;
using AFK4.Shared.Contracts.Shifts;
using AFK4.Shared.Contracts.Billing;
using AFK4.Shared.Contracts.Payments;
using AFK4.Shared.Contracts.Tariffs;
using Microsoft.EntityFrameworkCore;

namespace AFK4.Platform.Api.Billing;

public sealed class SessionBillingService(
    PlatformDbContext dbContext,
    EfTariffService tariffService,
    IOpenShiftResolver openShiftResolver,
    ILoyaltyAccrualService loyaltyAccrualService,
    TimeProvider timeProvider) : ISessionBillingService
{

    public Task<SessionBillingValidationResult> ValidateStartAsync(
        Guid organizationId,
        Guid branchId,
        Guid? playerAccountId,
        string billingMode,
        Guid? tariffVersionId,
        Guid? playerPackageId,
        int durationMinutes,
        CancellationToken cancellationToken)
    {
        return ValidateAsync(
            organizationId,
            branchId,
            playerAccountId,
            billingMode,
            tariffVersionId,
            playerPackageId,
            durationMinutes,
            isExtension: false,
            currentEndUtc: null,
            cancellationToken);
    }

    public Task<SessionBillingValidationResult> ValidateExtendAsync(
        Guid organizationId,
        Guid branchId,
        Guid? playerAccountId,
        string billingMode,
        Guid? tariffVersionId,
        Guid? playerPackageId,
        int additionalMinutes,
        CancellationToken cancellationToken)
    {
        return ValidateExtendAsync(
            organizationId,
            branchId,
            playerAccountId,
            billingMode,
            tariffVersionId,
            playerPackageId,
            additionalMinutes,
            currentEndUtc: null,
            cancellationToken);
    }

    public Task<SessionBillingValidationResult> ValidateExtendAsync(
        Guid organizationId,
        Guid branchId,
        Guid? playerAccountId,
        string billingMode,
        Guid? tariffVersionId,
        Guid? playerPackageId,
        int additionalMinutes,
        DateTimeOffset? currentEndUtc,
        CancellationToken cancellationToken)
    {
        return ValidateAsync(
            organizationId,
            branchId,
            playerAccountId,
            billingMode,
            tariffVersionId,
            playerPackageId,
            additionalMinutes,
            // Продление расписанием не проверяется: сессия началась в часы своего тарифа и до
            // конца считается по нему — решение владельца 2026-09-23. Минимум тарифа к продлению
            // тоже не применяется: его оплатили на старте. Часы пакета проверяются и здесь
            // (PackageHours): добавленные минуты пакетом оплачиваются только в его часы.
            isExtension: true,
            currentEndUtc,
            cancellationToken);
    }

    public Task AppendStartLedgerEntriesAsync(
        Guid sessionId,
        Guid actorStaffUserId,
        SessionBillingValidationResult validation,
        Guid? playerAccountId,
        Guid? playerPackageId,
        string billingMode,
        DateTimeOffset now,
        CancellationToken cancellationToken)
    {
        return AppendLedgerEntriesAsync(
            sessionId,
            actorStaffUserId,
            validation,
            playerAccountId,
            playerPackageId,
            billingMode,
            now,
            cancellationToken);
    }

    public Task AppendExtendLedgerEntriesAsync(
        Guid sessionId,
        Guid actorStaffUserId,
        SessionBillingValidationResult validation,
        Guid? playerAccountId,
        Guid? playerPackageId,
        string billingMode,
        DateTimeOffset now,
        CancellationToken cancellationToken)
    {
        return AppendLedgerEntriesAsync(
            sessionId,
            actorStaffUserId,
            validation,
            playerAccountId,
            playerPackageId,
            billingMode,
            now,
            cancellationToken);
    }

    private async Task<SessionBillingValidationResult> ValidateAsync(
        Guid organizationId,
        Guid branchId,
        Guid? playerAccountId,
        string billingMode,
        Guid? tariffVersionId,
        Guid? playerPackageId,
        int durationMinutes,
        bool isExtension,
        DateTimeOffset? currentEndUtc,
        CancellationToken cancellationToken)
    {
        if (durationMinutes <= 0)
        {
            return Invalid("Billable duration must be positive.");
        }

        if (string.IsNullOrWhiteSpace(billingMode))
        {
            // Гость с выбранным тарифом — открытый счёт: на старте денег нет, их возьмут на «Завершить
            // и рассчитать» по факту. Тариф проверяется сейчас: на закрытии его отсутствие уже не
            // исправить, и сессию нельзя было бы рассчитать.
            if (tariffVersionId is not null)
            {
                var tab = await ValidateTariffBillingAsync(
                    organizationId, branchId, playerAccountId: null, tariffVersionId, durationMinutes,
                    requireWalletBalance: false, isExtension, cancellationToken);
                return tab.Succeeded ? tab with { AmountMinorUnits = 0 } : tab;
            }

            return new SessionBillingValidationResult(
                Succeeded: true,
                Error: null,
                TariffRuleVersionId: string.Empty,
                TariffVersionId: null,
                BillableSeconds: checked(durationMinutes * 60),
                AmountMinorUnits: 0,
                CurrencyCodes.Default);
        }

        // Гость платит наличными у стойки: аккаунта нет, ни кошелька, ни долга, зато есть смена, в
        // кассу которой лягут деньги.
        var isGuestCash = billingMode.Trim() == BillingModeNames.PrepaidCash;
        if (isGuestCash && playerAccountId is not null)
        {
            return Invalid("Cash billing is for a guest without an account.");
        }

        if (playerAccountId is null && !isGuestCash)
        {
            return Invalid("Player account id is required for session billing.");
        }

        if (!isGuestCash)
        {
            var playerExists = await dbContext.PlayerAccounts
                .AsNoTracking()
                .AnyAsync(
                    player =>
                        player.OrganizationId == organizationId &&
                        player.HomeBranchId == branchId &&
                        player.PlayerAccountId == playerAccountId!.Value &&
                        player.IsActive,
                    cancellationToken);

            if (!playerExists)
            {
                return Invalid("Player account was not found.");
            }
        }

        var validation = billingMode.Trim() switch
        {
            BillingModeNames.PrepaidCash => await ValidateTariffBillingAsync(
                organizationId,
                branchId,
                playerAccountId: null,
                tariffVersionId,
                durationMinutes,
                requireWalletBalance: false,
                isExtension,
                cancellationToken),
            BillingModeNames.PrepaidWallet => await ValidateTariffBillingAsync(
                organizationId,
                branchId,
                playerAccountId!.Value,
                tariffVersionId,
                durationMinutes,
                requireWalletBalance: true,
                isExtension,
                cancellationToken),
            BillingModeNames.PostpaidDebt => await ValidateTariffBillingAsync(
                organizationId,
                branchId,
                playerAccountId!.Value,
                tariffVersionId,
                durationMinutes,
                requireWalletBalance: false,
                isExtension,
                cancellationToken),
            BillingModeNames.Package => await ValidatePackageBillingAsync(
                organizationId,
                branchId,
                playerAccountId!.Value,
                playerPackageId,
                durationMinutes,
                currentEndUtc,
                cancellationToken),
            _ => Invalid("Unsupported billing mode.")
        };

        if (!validation.Succeeded)
        {
            return validation;
        }

        var openShift = await openShiftResolver.GetOpenShiftIdAsync(organizationId, branchId, cancellationToken);
        return openShift.Succeeded
            ? validation
            : Invalid(openShift.Error ?? EfShiftService.OpenShiftRequiredCode);
    }

    private async Task<SessionBillingValidationResult> ValidateTariffBillingAsync(
        Guid organizationId,
        Guid branchId,
        Guid? playerAccountId,
        Guid? tariffVersionId,
        int durationMinutes,
        bool requireWalletBalance,
        bool isExtension,
        CancellationToken cancellationToken)
    {
        if (tariffVersionId is null)
        {
            return Invalid("Tariff version id is required for tariff billing.");
        }

        // Тариф с расписанием нельзя выбрать вне его часов: иначе утренняя цена продаётся вечером
        // одним нажатием, и весь смысл дешёвого утра пропадает. Проверка стоит здесь, а не в
        // расчёте: расчёт — калькулятор, им же считают предварительную цену на стойке, а запрет
        // касается только настоящей продажи времени.
        //
        // Проверяется только момент старта (решение владельца 2026-09-23): начатая сессия до конца
        // считается по своему тарифу, сколько бы ни длилась и сколько бы её ни продлевали.
        if (!isExtension && !await TariffAvailability.AppliesAtAsync(
            dbContext, organizationId, branchId, tariffVersionId.Value, timeProvider.GetUtcNow(),
            cancellationToken))
        {
            return Invalid(TariffSchedule.OutsideHoursCode);
        }

        var calculation = await tariffService.CalculateAsync(
            branchId,
            new CalculateTariffRequest(organizationId, tariffVersionId.Value, durationMinutes),
            cancellationToken,
            extension: isExtension);

        if (calculation is null)
        {
            return Invalid("Tariff calculation could not be completed.");
        }

        // Валюта журнала и баланс — про игрока; у гостя без аккаунта их нет.
        if (playerAccountId is { } ledgerPlayerId)
        {
            var ledgerCurrencyValidation = await GetLedgerCurrencyForWriteAsync(
                ledgerPlayerId,
                calculation.Amount.CurrencyCode,
                cancellationToken);
            if (ledgerCurrencyValidation is not null)
            {
                return Invalid(ledgerCurrencyValidation);
            }
        }

        if (requireWalletBalance)
        {
            var walletBalance = await GetBalanceAsync(playerAccountId!.Value, LedgerAccountTypeNames.Wallet, cancellationToken);
            if (walletBalance < calculation.Amount.MinorUnits)
            {
                return Invalid("Insufficient wallet balance.", BillingErrorCodeNames.InsufficientFunds);
            }
        }

        return new SessionBillingValidationResult(
            Succeeded: true,
            Error: null,
            calculation.TariffRuleVersionId,
            calculation.TariffVersionId,
            checked(calculation.BillableMinutes * 60),
            calculation.Amount.MinorUnits,
            calculation.Amount.CurrencyCode);
    }

    private async Task<SessionBillingValidationResult> ValidatePackageBillingAsync(
        Guid organizationId,
        Guid branchId,
        Guid playerAccountId,
        Guid? playerPackageId,
        int durationMinutes,
        DateTimeOffset? currentEndUtc,
        CancellationToken cancellationToken)
    {
        if (playerPackageId is null)
        {
            return Invalid("Player package id is required for package billing.");
        }

        var playerPackage = await dbContext.PlayerPackages
            .AsNoTracking()
            .SingleOrDefaultAsync(
                package =>
                    package.OrganizationId == organizationId &&
                    package.BranchId == branchId &&
                    package.PlayerAccountId == playerAccountId &&
                    package.PlayerPackageId == playerPackageId.Value,
                cancellationToken);

        if (playerPackage is null)
        {
            return Invalid("Player package was not found.");
        }

        var now = timeProvider.GetUtcNow();
        if (playerPackage.ExpiresAtUtc is not null && playerPackage.ExpiresAtUtc <= now)
        {
            return Invalid("Player package is expired.");
        }

        // Пакет с часами оплачивает только минуты внутри них (PackageHours). Старт оплачивает отрезок
        // от «сейчас», продление — от нынешнего конца сессии: минуты добавляются в конец. Уже
        // прошедшая часть этого отрезка (продление сессии, у которой время вышло) не играется и не
        // проверяется.
        var paidUntil = (currentEndUtc ?? now).AddMinutes(durationMinutes);
        var paidFrom = currentEndUtc is { } currentEnd && currentEnd > now ? currentEnd : now;
        if (!await PackageHours.CoversAsync(
            dbContext, organizationId, branchId, playerPackage.PackageDefinitionId, paidFrom, paidUntil,
            cancellationToken))
        {
            return Invalid("Player package does not apply at this time.", PackageHours.OutsideHoursCode);
        }

        var requestedSeconds = checked(durationMinutes * 60);
        var remaining = await LedgerBalanceProjector.GetPackageRemainingSecondsAsync(
            dbContext,
            playerPackageId.Value,
            cancellationToken);

        if (remaining.IncludedSeconds + remaining.BonusSeconds < requestedSeconds)
        {
            return Invalid("Insufficient package time remaining.", BillingErrorCodeNames.InsufficientPackageTime);
        }

        return new SessionBillingValidationResult(
            Succeeded: true,
            Error: null,
            $"package:{playerPackageId.Value:D}",
            TariffVersionId: null,
            requestedSeconds,
            AmountMinorUnits: 0,
            playerPackage.CurrencyCode);
    }

    private async Task AppendLedgerEntriesAsync(
        Guid sessionId,
        Guid actorStaffUserId,
        SessionBillingValidationResult validation,
        Guid? playerAccountId,
        Guid? playerPackageId,
        string billingMode,
        DateTimeOffset now,
        CancellationToken cancellationToken)
    {
        if (!validation.Succeeded)
        {
            throw new InvalidOperationException("Cannot append ledger entries for failed session billing validation.");
        }

        // A start workflow may stage the authoritative session in this DbContext before its
        // transaction owner performs the final save. Extensions still resolve through the
        // persisted query path, while staged starts can append their ledger rows atomically.
        var session = dbContext.ChangeTracker.Entries<SessionEntity>()
            .SingleOrDefault(entry => entry.State == EntityState.Added && entry.Entity.SessionId == sessionId)
            ?.Entity
            ?? await dbContext.Sessions.SingleAsync(
                candidate => candidate.SessionId == sessionId,
                cancellationToken);
        var shiftId = await GetRequiredOpenShiftIdAsync(session.OrganizationId, session.BranchId, cancellationToken);

        if (billingMode.Trim() == BillingModeNames.PrepaidCash)
        {
            AppendGuestCharge(
                session, actorStaffUserId, validation.AmountMinorUnits, validation.CurrencyCode, shiftId, now,
                collectCash: true, CashMovementReasonNames.GuestGameplayCash);
            return;
        }

        if (playerAccountId is not { } playerId)
        {
            throw new InvalidOperationException($"Session billing mode '{billingMode}' requires a player account.");
        }

        switch (billingMode.Trim())
        {
            case BillingModeNames.PrepaidWallet:
                dbContext.LedgerEntries.Add(BillingEntryFactory.Create(
                    session.OrganizationId,
                    session.BranchId,
                    playerId,
                    sessionId,
                    playerPackageId: null,
                    LedgerEntryTypeNames.GameplayCharge,
                    LedgerAccountTypeNames.Wallet,
                    -validation.AmountMinorUnits,
                    quantitySeconds: 0,
                    validation.CurrencyCode,
                    LedgerEntryTypeNames.GameplayCharge,
                    "prepaid wallet gameplay charge",
                    reversesLedgerEntryId: null,
                    actorStaffUserId,
                    now,
                    shiftId));
                await AppendSessionCashbackAsync(session, playerId, sessionId, validation, now, cancellationToken);
                break;

            case BillingModeNames.PostpaidDebt:
                dbContext.LedgerEntries.Add(BillingEntryFactory.Create(
                    session.OrganizationId,
                    session.BranchId,
                    playerId,
                    sessionId,
                    playerPackageId: null,
                    LedgerEntryTypeNames.PostpaidDebt,
                    LedgerAccountTypeNames.Debt,
                    validation.AmountMinorUnits,
                    // Время нужно записать, а не только деньги: закрытие сессии смотрит сюда, чтобы
                    // не выставить уже начисленные минуты второй раз и не переоценить их тарифом,
                    // который действует в момент закрытия.
                    validation.BillableSeconds,
                    validation.CurrencyCode,
                    LedgerEntryTypeNames.PostpaidDebt,
                    "postpaid gameplay debt",
                    reversesLedgerEntryId: null,
                    actorStaffUserId,
                    now,
                    shiftId));
                break;

            case BillingModeNames.Package:
                if (playerPackageId is null)
                {
                    throw new InvalidOperationException("Player package id is required for package session billing.");
                }

                await AppendPackageConsumptionAsync(
                    session,
                    actorStaffUserId,
                    validation,
                    playerId,
                    playerPackageId.Value,
                    now,
                    shiftId,
                    cancellationToken);
                break;

            default:
                throw new InvalidOperationException($"Unsupported session billing mode '{billingMode}'.");
        }
    }

    /// <summary>
    /// Игра гостя без аккаунта, оплаченная деньгами. Выручка за игру считается по журналу, а журнал
    /// пишется по игрокам, поэтому запись без игрока на счёте «наличные» — единственное, что
    /// делает эти деньги видимыми в «Сводке» и Z-отчёте так же, как списание с кошелька.
    /// Наличные в ящик смены кладёт отдельная оплата: так же их кладёт расчёт на закрытии. На старте и
    /// продлении она пишется здесь; на «Завершить и рассчитать» оплаты пишет сам расчёт.
    /// </summary>
    /// <summary>
    /// Наличные гостя, взятые без интернета (docs/roadmap/offline-front-desk.md): те же две строки, что
    /// при посадке онлайн, — списание за игру и оплата наличными, — но со временем и сменой из журнала
    /// кассы и с суммой, которую взяли на самом деле.
    /// </summary>
    public void AppendOfflineGuestCashCharge(
        SessionEntity session, Guid actorStaffUserId, long amountMinorUnits, string currencyCode, Guid shiftId, DateTimeOffset occurredAtUtc) =>
        AppendGuestCharge(
            session, actorStaffUserId, amountMinorUnits, currencyCode, shiftId, occurredAtUtc,
            collectCash: true, CashMovementReasonNames.GuestGameplayCash);

    private void AppendGuestCharge(
        SessionEntity session,
        Guid actorStaffUserId,
        long amountMinorUnits,
        string currencyCode,
        Guid shiftId,
        DateTimeOffset now,
        bool collectCash,
        string description)
    {
        if (amountMinorUnits <= 0)
        {
            return;
        }

        dbContext.LedgerEntries.Add(BillingEntryFactory.Create(
            session.OrganizationId,
            session.BranchId,
            playerAccountId: null,
            session.SessionId,
            playerPackageId: null,
            LedgerEntryTypeNames.GameplayCharge,
            LedgerAccountTypeNames.Cash,
            -amountMinorUnits,
            quantitySeconds: 0,
            currencyCode,
            description,
            LedgerEntryTypeNames.GameplayCharge,
            reversesLedgerEntryId: null,
            actorStaffUserId,
            now,
            shiftId));

        if (!collectCash)
        {
            return;
        }

        dbContext.Payments.Add(new PaymentEntity
        {
            PaymentId = Guid.NewGuid(),
            OrganizationId = session.OrganizationId,
            BranchId = session.BranchId,
            PosSaleId = null,
            SessionId = session.SessionId,
            ShiftId = shiftId,
            CreatedByStaffUserId = actorStaffUserId,
            PaymentKind = PaymentKindNames.Payment,
            Provider = "manual",
            PaymentMethod = PaymentMethodNames.Cash,
            CurrencyCode = currencyCode,
            AmountMinorUnits = amountMinorUnits,
            Note = description,
            CreatedAtUtc = now
        });
    }

    // Loyalty: cashback on a prepaid-wallet game-time charge (start/extend). Credits the wallet,
    // added to the same DbContext so it saves atomically with the charge above. Package/postpaid
    // modes accrue session cashback elsewhere (postpaid at checkout); prepaid time is paid here.
    private async Task AppendSessionCashbackAsync(
        SessionEntity session,
        Guid playerAccountId,
        Guid sessionId,
        SessionBillingValidationResult validation,
        DateTimeOffset now,
        CancellationToken cancellationToken)
    {
        var cashback = await loyaltyAccrualService.BuildCashbackEntryAsync(
            LoyaltyAccrualSource.Session,
            session.OrganizationId,
            session.BranchId,
            playerAccountId,
            sessionId,
            validation.AmountMinorUnits,
            validation.CurrencyCode,
            CashbackSourceNames.Reason(CashbackSourceNames.Session, sessionId),
            now,
            cancellationToken);
        if (cashback is not null)
        {
            dbContext.LedgerEntries.Add(cashback);
        }
    }

    private async Task AppendPackageConsumptionAsync(
        SessionEntity session,
        Guid actorStaffUserId,
        SessionBillingValidationResult validation,
        Guid playerAccountId,
        Guid playerPackageId,
        DateTimeOffset now,
        Guid shiftId,
        CancellationToken cancellationToken)
    {
        var remaining = await LedgerBalanceProjector.GetPackageRemainingSecondsAsync(
            dbContext,
            playerPackageId,
            cancellationToken);

        if (remaining.IncludedSeconds + remaining.BonusSeconds < validation.BillableSeconds)
        {
            throw new InvalidOperationException("Insufficient package time remaining.");
        }

        var bonusToConsume = Math.Min(remaining.BonusSeconds, validation.BillableSeconds);
        var packageToConsume = validation.BillableSeconds - bonusToConsume;

        if (bonusToConsume > 0)
        {
            dbContext.LedgerEntries.Add(BillingEntryFactory.Create(
                session.OrganizationId,
                session.BranchId,
                playerAccountId,
                session.SessionId,
                playerPackageId,
                LedgerEntryTypeNames.BonusConsumption,
                LedgerAccountTypeNames.BonusTime,
                amountMinorUnits: 0,
                -bonusToConsume,
                validation.CurrencyCode,
                LedgerEntryTypeNames.BonusConsumption,
                "package bonus time consumption",
                reversesLedgerEntryId: null,
                actorStaffUserId,
                now,
                shiftId));
        }

        if (packageToConsume > 0)
        {
            dbContext.LedgerEntries.Add(BillingEntryFactory.Create(
                session.OrganizationId,
                session.BranchId,
                playerAccountId,
                session.SessionId,
                playerPackageId,
                LedgerEntryTypeNames.PackageConsumption,
                LedgerAccountTypeNames.PackageTime,
                amountMinorUnits: 0,
                -packageToConsume,
                validation.CurrencyCode,
                LedgerEntryTypeNames.PackageConsumption,
                "package included time consumption",
                reversesLedgerEntryId: null,
                actorStaffUserId,
                now.AddTicks(1),
                shiftId));
        }
    }

    public async Task<SessionBillingValidationResult> ComputeCheckoutChargeAsync(
        Guid sessionId,
        DateTimeOffset now,
        CancellationToken cancellationToken)
    {
        var session = await dbContext.Sessions
            .AsNoTracking()
            .SingleOrDefaultAsync(candidate => candidate.SessionId == sessionId, cancellationToken);

        if (session is null)
        {
            return Invalid("Session was not found.");
        }

        // Anti-fraud §5.4: a comp (free) session never bills, whatever tariff id it carries.
        if (session.IsComp)
        {
            return new SessionBillingValidationResult(
                Succeeded: true,
                Error: null,
                session.TariffRuleVersionId,
                TariffVersionId: null,
                BillableSeconds: 0,
                AmountMinorUnits: 0,
                CurrencyCodes.Default);
        }

        // A guest/unbilled session carries a non-GUID tariff rule id; nothing accrues.
        if (!Guid.TryParse(session.TariffRuleVersionId, out var tariffVersionId))
        {
            return new SessionBillingValidationResult(
                Succeeded: true,
                Error: null,
                session.TariffRuleVersionId,
                TariffVersionId: null,
                BillableSeconds: 0,
                AmountMinorUnits: 0,
                CurrencyCodes.Default);
        }

        var version = await dbContext.TariffVersions
            .AsNoTracking()
            .SingleOrDefaultAsync(
                candidate =>
                    candidate.OrganizationId == session.OrganizationId &&
                    candidate.BranchId == session.BranchId &&
                    candidate.TariffVersionId == tariffVersionId,
                cancellationToken);

        // The session is bound to this version for its whole life, even if the
        // tariff was retired after the session started, so no effective-window guard here.
        if (version is null)
        {
            return Invalid("Tariff version for the session was not found.");
        }

        // Fixed-duration wallet sessions settle their tariff charge atomically at start (and each
        // extension). Checkout may still collect an attached POS tab, but must never charge the
        // already-paid session time again.
        // Гость, заплативший наличными вперёд, платит так же целиком при старте и продлениях.
        if (session.BillingMode is BillingModeNames.PrepaidWallet or BillingModeNames.PrepaidCash)
        {
            return new SessionBillingValidationResult(
                Succeeded: true,
                Error: null,
                version.TariffVersionId.ToString("D"),
                version.TariffVersionId,
                BillableSeconds: 0,
                AmountMinorUnits: 0,
                version.CurrencyCode);
        }

        var startedAtUtc = session.StartedAtUtc ?? session.RequestedAtUtc;
        var pricing = new TariffPricing(
            version.PricePerHourMinorUnits,
            version.MinimumBillableMinutes,
            version.RoundingIncrementMinutes,
            version.CurrencyCode);

        // Постоплата с фиксированной длительностью начисляет долг по ходу дела: старт пишет свои
        // минуты, каждое продление — свои. Закрытие досчитывает только то, что сверх начисленного.
        // Иначе оплаченное время выставлялось бы второй раз, да ещё по тарифу, действующему в
        // момент закрытия: утренние часы, проданные по утреннему тарифу, дорожали бы до вечернего,
        // как только продление переключало сессию на вечерний. У открытого счёта начисленного нет,
        // и весь путь считается как раньше.
        var alreadyBilled = await dbContext.LedgerEntries
            .AsNoTracking()
            .Where(entry =>
                entry.SessionId == sessionId &&
                entry.EntryType == LedgerEntryTypeNames.PostpaidDebt)
            .Select(entry => new { entry.AmountMinorUnits, entry.QuantitySeconds })
            .ToListAsync(cancellationToken);
        var billedAmount = alreadyBilled.Sum(entry => (long)entry.AmountMinorUnits);
        var billedSeconds = alreadyBilled.Sum(entry => (long)entry.QuantitySeconds);

        // Пауза не оплачивается: игрок не играл. Вычитается здесь, а не в вызывающем коде, чтобы
        // у чекаута и живой суммы на карте был один ответ, сколько человек должен.
        var elapsed = SessionPause.BillableElapsed(session, startedAtUtc, now);
        var unbilled = billedSeconds > 0
            ? elapsed - TimeSpan.FromSeconds(billedSeconds)
            : elapsed;
        var baseAmount = billedSeconds > 0 ? billedAmount : 0;

        long extraAmount = 0;
        long extraSeconds = 0;
        if (unbilled > TimeSpan.Zero || billedSeconds <= 0)
        {
            var computation = TariffBilling.ComputeForElapsed(unbilled, pricing);
            if (computation is null)
            {
                return Invalid("Checkout charge could not be computed.");
            }

            extraAmount = computation.AmountMinorUnits;
            extraSeconds = (long)computation.BillableMinutes * 60;
        }

        var billableSeconds = (int)Math.Min(
            int.MaxValue,
            (billedSeconds > 0 ? billedSeconds : 0) + extraSeconds);
        return new SessionBillingValidationResult(
            Succeeded: true,
            Error: null,
            version.TariffVersionId.ToString("D"),
            version.TariffVersionId,
            billableSeconds,
            baseAmount + extraAmount,
            pricing.CurrencyCode);
    }

    public async Task<SessionBillingValidationResult> ComputeCompValueAsync(
        Guid organizationId,
        Guid branchId,
        Guid tariffVersionId,
        int durationMinutes,
        CancellationToken cancellationToken)
    {
        if (durationMinutes <= 0)
        {
            return Invalid("Comp duration must be positive.");
        }

        // Бесплатное время тоже оценивается по тарифу, и эта оценка идёт в порог одобрения
        // менеджером. Утренний тариф вечером занизил бы её и провёл подарок под порогом, который
        // вечерняя ставка бы подняла. Как и у продажи, решает момент старта.
        if (!await TariffAvailability.AppliesAtAsync(
            dbContext, organizationId, branchId, tariffVersionId, timeProvider.GetUtcNow(), cancellationToken))
        {
            return Invalid(TariffSchedule.OutsideHoursCode);
        }

        var calculation = await tariffService.CalculateAsync(
            branchId,
            new CalculateTariffRequest(organizationId, tariffVersionId, durationMinutes),
            cancellationToken);

        if (calculation is null)
        {
            return Invalid("Comp value could not be computed; tariff version was not found.");
        }

        return new SessionBillingValidationResult(
            Succeeded: true,
            Error: null,
            calculation.TariffRuleVersionId,
            calculation.TariffVersionId,
            checked(calculation.BillableMinutes * 60),
            calculation.Amount.MinorUnits,
            calculation.Amount.CurrencyCode);
    }

    public async Task AppendCheckoutLedgerEntriesAsync(
        Guid sessionId,
        Guid actorStaffUserId,
        SessionBillingValidationResult validation,
        Guid? playerAccountId,
        DateTimeOffset now,
        CancellationToken cancellationToken)
    {
        if (!validation.Succeeded)
        {
            throw new InvalidOperationException("Cannot append ledger entries for failed checkout charge validation.");
        }

        if (validation.AmountMinorUnits == 0)
        {
            // Open tab with zero billable time produces no debt entry.
            return;
        }

        if (playerAccountId is null)
        {
            // Открытый счёт гостя: долга не бывает, деньги он отдаёт тут же — выручка пишется один раз.
            var guestSession = await dbContext.Sessions
                .SingleAsync(candidate => candidate.SessionId == sessionId, cancellationToken);
            var guestShiftId = await GetRequiredOpenShiftIdAsync(guestSession.OrganizationId, guestSession.BranchId, cancellationToken);
            AppendGuestCharge(
                guestSession, actorStaffUserId, validation.AmountMinorUnits, validation.CurrencyCode, guestShiftId, now,
                collectCash: false, "guest open-tab gameplay paid at checkout");
            return;
        }

        // Долг за уже начисленные минуты висит на сессии с самого старта; оплата на кассе гасит
        // его вместе с доплатой. Записывать здесь всю сумму заново значило бы оставить гостя
        // должником ровно на ту сумму, которую он только что заплатил.
        var outstanding = await dbContext.LedgerEntries
            .AsNoTracking()
            .Where(entry =>
                entry.SessionId == sessionId &&
                entry.AccountType == LedgerAccountTypeNames.Debt)
            .SumAsync(entry => (long?)entry.AmountMinorUnits, cancellationToken) ?? 0;
        var unrecorded = validation.AmountMinorUnits - outstanding;
        if (unrecorded <= 0)
        {
            return;
        }

        var session = await dbContext.Sessions
            .SingleAsync(candidate => candidate.SessionId == sessionId, cancellationToken);
        var shiftId = await GetRequiredOpenShiftIdAsync(session.OrganizationId, session.BranchId, cancellationToken);

        dbContext.LedgerEntries.Add(BillingEntryFactory.Create(
            session.OrganizationId,
            session.BranchId,
            playerAccountId,
            sessionId,
            playerPackageId: null,
            LedgerEntryTypeNames.PostpaidDebt,
            LedgerAccountTypeNames.Debt,
            unrecorded,
            quantitySeconds: 0,
            validation.CurrencyCode,
            LedgerEntryTypeNames.PostpaidDebt,
            "postpaid open-tab gameplay debt (checkout)",
            reversesLedgerEntryId: null,
            actorStaffUserId,
            now,
            shiftId));
    }

    private async Task<Guid> GetRequiredOpenShiftIdAsync(
        Guid organizationId,
        Guid branchId,
        CancellationToken cancellationToken)
    {
        var openShift = await openShiftResolver.GetOpenShiftIdAsync(organizationId, branchId, cancellationToken);
        if (!openShift.Succeeded)
        {
            throw new InvalidOperationException(openShift.Error ?? EfShiftService.OpenShiftRequiredCode);
        }

        return openShift.Response;
    }

    private async Task<string?> GetLedgerCurrencyForWriteAsync(
        Guid playerAccountId,
        string requestedCurrencyCode,
        CancellationToken cancellationToken)
    {
        var resolution = await PlayerLedgerCurrency.ResolveForWriteAsync(
            dbContext.LedgerEntries.Where(entry => entry.PlayerAccountId == playerAccountId),
            requestedCurrencyCode,
            cancellationToken);

        return resolution.Error;
    }

    private async Task<long> GetBalanceAsync(
        Guid playerAccountId,
        string accountType,
        CancellationToken cancellationToken)
    {
        return await dbContext.LedgerEntries
            .Where(entry => entry.PlayerAccountId == playerAccountId && entry.AccountType == accountType)
            .SumAsync(entry => (long?)entry.AmountMinorUnits, cancellationToken) ?? 0;
    }

    private static SessionBillingValidationResult Invalid(string error, string? code = null)
    {
        return new SessionBillingValidationResult(
            Succeeded: false,
            error,
            TariffRuleVersionId: string.Empty,
            TariffVersionId: null,
            BillableSeconds: 0,
            AmountMinorUnits: 0,
            CurrencyCodes.Default,
            code);
    }
}
