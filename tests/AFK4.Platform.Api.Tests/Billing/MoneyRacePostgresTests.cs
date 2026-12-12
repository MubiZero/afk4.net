using AFK4.Platform.Api.AntiFraud;
using AFK4.Platform.Api.Audit;
using AFK4.Platform.Api.Billing;
using AFK4.Platform.Api.Data;
using AFK4.Platform.Api.Identity;
using AFK4.Platform.Api.Loyalty;
using AFK4.Platform.Api.Outbox;
using AFK4.Platform.Api.Receipts;
using AFK4.Platform.Api.Reservations;
using AFK4.Platform.Api.Sessions;
using AFK4.Platform.Api.Shifts;
using AFK4.Platform.Api.Tests.Identity;
using AFK4.Platform.Api.Tests.Sessions;
using AFK4.Platform.Api.Tournaments;
using AFK4.Shared.Contracts.Billing;
using AFK4.Shared.Contracts.Payments;
using AFK4.Shared.Contracts.Pos;
using AFK4.Shared.Contracts.Reservations;
using AFK4.Shared.Contracts.Sessions;
using AFK4.Shared.Contracts.Shifts;
using AFK4.Shared.Contracts.Tournaments;
using Microsoft.EntityFrameworkCore;

namespace AFK4.Platform.Api.Tests.Billing;

/// <summary>
/// Гонки денежных команд на настоящем Postgres. Баланс, состояние и «можно ли» читались до
/// транзакции или без токена конкурентности, поэтому два параллельных запроса оба видели старое
/// состояние и дважды списывали или возвращали деньги. На InMemory такой гонки нет, и тесты без
/// Postgres молча пропускаются (см. PostgresSessionFact).
/// </summary>
public sealed class MoneyRacePostgresTests
{
    private static string Connection => Environment.GetEnvironmentVariable(PostgresSessionFactAttribute.EnvironmentVariable)!;

    // ───────────────────────── 2: погашение долга ─────────────────────────

    [PostgresSessionFact]
    public async Task PayDebtFromWallet_ParallelRequests_SpendTheWalletOnce()
    {
        await using var database = await SessionStartPostgresFixture.CreateAsync(Connection);
        await database.SeedAsync();
        await SeedLedgerAsync(database, LedgerEntryTypeNames.TopUp, LedgerAccountTypeNames.Wallet, 1_000);
        await SeedLedgerAsync(database, LedgerEntryTypeNames.PostpaidDebt, LedgerAccountTypeNames.Debt, 1_000);

        var results = await Task.WhenAll(Enumerable.Range(0, 4).Select(async index =>
        {
            await using var db = database.CreateDbContext();
            return await Billing(database, db).PayDebtFromWalletAsync(
                database.PlayerAccountId, database.OrganizationId, database.BranchId, database.StaffUserId,
                new MoneyDto("TJS", 800), $"wallet-debt-{index}", CancellationToken.None);
        }));

        Assert.Single(results, result => result.Succeeded);
        await using var verify = database.CreateDbContext();
        var summary = await LedgerBalanceProjector.GetWalletSummaryAsync(verify, database.PlayerAccountId, CancellationToken.None);
        Assert.Equal(200, summary!.WalletBalance.MinorUnits);
        Assert.Equal(200, summary.DebtBalance.MinorUnits);
    }

    [PostgresSessionFact]
    public async Task PayDebt_ParallelRequests_CannotTakeTheDebtBelowZero()
    {
        await using var database = await SessionStartPostgresFixture.CreateAsync(Connection);
        await database.SeedAsync();
        await OpenShiftAsync(database);
        await SeedLedgerAsync(database, LedgerEntryTypeNames.PostpaidDebt, LedgerAccountTypeNames.Debt, 1_000);

        var results = await Task.WhenAll(Enumerable.Range(0, 4).Select(async index =>
        {
            await using var db = database.CreateDbContext();
            return await Billing(database, db).PayDebtAsync(
                database.PlayerAccountId, database.BranchId, database.StaffUserId,
                new PayDebtRequest(database.OrganizationId, new MoneyDto("TJS", 800), "cash debt payment", $"debt-{index}"),
                CancellationToken.None);
        }));

        Assert.Single(results, result => result.Succeeded);
        await using var verify = database.CreateDbContext();
        var summary = await LedgerBalanceProjector.GetWalletSummaryAsync(verify, database.PlayerAccountId, CancellationToken.None);
        Assert.Equal(200, summary!.DebtBalance.MinorUnits);
    }

    // ───────────────────────── 8: лимит наград пригласившего ─────────────────────────

    [PostgresSessionFact]
    public async Task ReferralRewards_ParallelTopUpsOfInvitees_RespectTheReferrerLimit()
    {
        await using var database = await SessionStartPostgresFixture.CreateAsync(Connection);
        await database.SeedAsync();
        await OpenShiftAsync(database);

        var referrer = database.PlayerAccountId;
        var invitees = new[] { Guid.NewGuid(), Guid.NewGuid() };
        await using (var seed = database.CreateDbContext())
        {
            foreach (var invitee in invitees)
            {
                seed.PlayerAccounts.Add(new PlayerAccountEntity
                {
                    PlayerAccountId = invitee, OrganizationId = database.OrganizationId, HomeBranchId = database.BranchId,
                    DisplayName = "Friend", PhoneNumber = TestPhones.Next(), PreferredLocale = "ru", IsActive = true,
                    CreatedAtUtc = database.Now
                });
                seed.PlayerReferrals.Add(new PlayerReferralEntity
                {
                    InviteePlayerAccountId = invitee, ReferrerPlayerAccountId = referrer,
                    OrganizationId = database.OrganizationId, ClaimedAtUtc = database.Now,
                    ReferrerBonusMinorUnits = 500, InviteeBonusMinorUnits = 300
                });
            }

            seed.OrganizationReferralSettings.Add(new OrganizationReferralSettingsEntity
            {
                OrganizationId = database.OrganizationId, Enabled = true, ReferrerBonusMinorUnits = 500,
                InviteeBonusMinorUnits = 300, MaxRewardedPerReferrer = 1, UpdatedAtUtc = database.Now
            });
            await seed.SaveChangesAsync();
        }

        var results = await Task.WhenAll(invitees.Select(async (invitee, index) =>
        {
            await using var db = database.CreateDbContext();
            return await Billing(database, db).TopUpWalletAsync(
                invitee, database.BranchId, database.StaffUserId,
                new TopUpWalletRequest(database.OrganizationId, new MoneyDto("TJS", 5_000), "cash top-up", $"referral-{index}"),
                CancellationToken.None);
        }));

        Assert.All(results, result => Assert.True(result.Succeeded, result.Error));
        await using var verify = database.CreateDbContext();
        var bonuses = await verify.LedgerEntries
            .Where(entry => entry.EntryType == LedgerEntryTypeNames.ReferralBonus).ToListAsync();
        // Друзья получили свои, а пригласивший, чей лимит один друг, — только один раз.
        Assert.Equal(2, bonuses.Count(entry => invitees.Contains(entry.PlayerAccountId!.Value)));
        Assert.Single(bonuses, entry => entry.PlayerAccountId == referrer);
    }

    // ───────────────────────── 36: номера чеков ─────────────────────────

    [PostgresSessionFact]
    public async Task ReceiptNumbers_AllocatedInParallelTransactions_AreUnique()
    {
        await using var database = await SessionStartPostgresFixture.CreateAsync(Connection);
        await database.SeedAsync();

        var numbers = await Task.WhenAll(Enumerable.Range(0, 6).Select(async _ =>
        {
            await using var db = database.CreateDbContext();
            await using var transaction = await db.Database.BeginTransactionAsync();
            var number = await new ReceiptNumberGenerator(db).GenerateAsync(
                database.OrganizationId, database.BranchId, "session_checkout", database.Now, CancellationToken.None);
            // Окно между «посчитал номер» и «записал чек»: в нём и случалась коллизия.
            await Task.Delay(150);
            db.Receipts.Add(new ReceiptEntity
            {
                ReceiptId = Guid.NewGuid(), OrganizationId = database.OrganizationId, BranchId = database.BranchId,
                ReceiptNumber = number, ReceiptType = "session_checkout", CurrencyCode = "TJS", TotalMinorUnits = 100,
                CreatedAtUtc = database.Now
            });
            await db.SaveChangesAsync();
            await transaction.CommitAsync();
            return number;
        }));

        Assert.Equal(6, numbers.Distinct().Count());
    }

    // ───────────────────────── 1: расчёт сессии ─────────────────────────

    [PostgresSessionFact]
    public async Task Checkout_PosSaleAddedWhileTheBillIsComputed_IsNotSettledForFree()
    {
        await using var database = await SessionStartPostgresFixture.CreateAsync(Connection);
        await database.SeedAsync();
        await OpenShiftAsync(database);
        var sessionId = Guid.NewGuid();
        var firstSaleId = Guid.NewGuid();
        var lateSaleId = Guid.NewGuid();
        Guid shiftId;
        await using (var seed = database.CreateDbContext())
        {
            var tariffId = Guid.NewGuid();
            var tariffVersionId = Guid.NewGuid();
            seed.Tariffs.Add(new TariffEntity
            {
                TariffId = tariffId, OrganizationId = database.OrganizationId, BranchId = database.BranchId,
                Name = "Standard", IsActive = true, CreatedAtUtc = database.Now
            });
            seed.TariffVersions.Add(new TariffVersionEntity
            {
                TariffVersionId = tariffVersionId, TariffId = tariffId, OrganizationId = database.OrganizationId,
                BranchId = database.BranchId, VersionNumber = 1, CurrencyCode = "TJS", PricePerHourMinorUnits = 3000,
                MinimumBillableMinutes = 30, RoundingIncrementMinutes = 15, EffectiveFromUtc = database.Now.AddDays(-1),
                CreatedAtUtc = database.Now
            });
            seed.Sessions.Add(new SessionEntity
            {
                SessionId = sessionId, OrganizationId = database.OrganizationId, BranchId = database.BranchId,
                SeatId = database.SeatId, DeviceId = database.DeviceId, CreatedByStaffUserId = database.StaffUserId,
                PlayerKind = "guest", PlayerAccountId = database.PlayerAccountId,
                TariffRuleVersionId = tariffVersionId.ToString("D"), BillingMode = BillingModeNames.PostpaidDebt,
                State = SessionStateNames.Active, RequestedAtUtc = database.Now.AddMinutes(-40),
                StartedAtUtc = database.Now.AddMinutes(-40), UpdatedAtUtc = database.Now.AddMinutes(-40)
            });
            await seed.SaveChangesAsync();
            shiftId = await seed.Shifts.Select(shift => shift.ShiftId).SingleAsync();
        }

        await AddDraftSaleAsync(database, shiftId, sessionId, firstSaleId, 500);

        var time = new MovableTimeProvider(database.Now);
        await using var db = database.CreateDbContext();
        var shiftService = new EfShiftService(db, time);
        var billing = new LateSaleBilling(
            new SessionBillingService(
                db, new EfTariffService(db, time), shiftService,
                new LoyaltyAccrualService(db, AlwaysEnabledOrganizationEntitlements.Instance), time),
            () => AddDraftSaleAsync(database, shiftId, sessionId, lateSaleId, 700));
        var service = new EfSessionCheckoutService(
            db, billing, new LoyaltyAccrualService(db, AlwaysEnabledOrganizationEntitlements.Instance),
            new ReceiptNumberGenerator(db), new NoopDispatch(), shiftService, new EfBillingOutbox(db),
            new NoopLifecycleNotifier(), time);

        // 40 минут по 3000 в час с округлением до 15 минут: 45 минут, 2250; плюс первый заказ бара, 500.
        var result = await service.CheckoutAsync(
            sessionId, database.StaffUserId,
            new SessionCheckoutRequest(
                database.OrganizationId, [new PaymentPartDto(PaymentMethodNames.Cash, new MoneyDto("TJS", 2_750))], "checkout-race"),
            CancellationToken.None);

        Assert.True(result.Succeeded, result.Error);
        await using var verify = database.CreateDbContext();
        Assert.Equal(PosSaleStateNames.Paid, (await verify.PosSales.SingleAsync(sale => sale.PosSaleId == firstSaleId)).State);
        // Заказ, появившийся после расчёта счёта, в чек не попал и не мог закрыться оплаченным.
        Assert.Equal(PosSaleStateNames.Draft, (await verify.PosSales.SingleAsync(sale => sale.PosSaleId == lateSaleId)).State);
    }

    // ───────────────────────── 6, 7: турниры ─────────────────────────

    [PostgresSessionFact]
    public async Task TournamentRegistration_CancelledTwiceInParallel_RefundsTheFeeOnce()
    {
        await using var database = await SessionStartPostgresFixture.CreateAsync(Connection);
        await database.SeedAsync();
        var tournamentId = await CreateTournamentAsync(database, fee: 2_000, capacity: 10);
        await SeedLedgerAsync(database, LedgerEntryTypeNames.TopUp, LedgerAccountTypeNames.Wallet, 10_000);
        await using (var db = database.CreateDbContext())
        {
            var registered = await new EfTournamentService(db, new MovableTimeProvider(database.Now))
                .RegisterAsync(database.OrganizationId, database.PlayerAccountId, tournamentId, CancellationToken.None);
            Assert.True(registered.Succeeded, registered.Error);
        }

        await Task.WhenAll(Enumerable.Range(0, 4).Select(async _ =>
        {
            await using var db = database.CreateDbContext();
            await new EfTournamentService(db, new MovableTimeProvider(database.Now))
                .CancelRegistrationAsync(database.OrganizationId, database.PlayerAccountId, tournamentId, CancellationToken.None);
        }));

        await using var verify = database.CreateDbContext();
        Assert.Single(await verify.LedgerEntries
            .Where(entry => entry.EntryType == LedgerEntryTypeNames.TournamentEntryRefund).ToListAsync());
        var summary = await LedgerBalanceProjector.GetWalletSummaryAsync(verify, database.PlayerAccountId, CancellationToken.None);
        Assert.Equal(10_000, summary!.WalletBalance.MinorUnits);
    }

    [PostgresSessionFact]
    public async Task Tournament_CancelledTwiceInParallel_RefundsEachPlayerOnce()
    {
        await using var database = await SessionStartPostgresFixture.CreateAsync(Connection);
        await database.SeedAsync();
        var tournamentId = await CreateTournamentAsync(database, fee: 2_000, capacity: 10);
        var players = new List<Guid> { database.PlayerAccountId };
        await using (var seed = database.CreateDbContext())
        {
            for (var i = 0; i < 2; i++)
            {
                var playerId = Guid.NewGuid();
                players.Add(playerId);
                seed.PlayerAccounts.Add(new PlayerAccountEntity
                {
                    PlayerAccountId = playerId, OrganizationId = database.OrganizationId, HomeBranchId = database.BranchId,
                    DisplayName = $"P{i}", PhoneNumber = TestPhones.Next(), PreferredLocale = "ru", IsActive = true,
                    CreatedAtUtc = database.Now
                });
            }

            foreach (var playerId in players)
            {
                seed.LedgerEntries.Add(BillingEntryFactory.Create(
                    database.OrganizationId, database.BranchId, playerId, null, null,
                    LedgerEntryTypeNames.TopUp, LedgerAccountTypeNames.Wallet, 10_000, 0, "TJS", "top up", "seed",
                    null, database.StaffUserId, database.Now));
            }

            await seed.SaveChangesAsync();
        }

        foreach (var playerId in players)
        {
            await using var db = database.CreateDbContext();
            var registered = await new EfTournamentService(db, new MovableTimeProvider(database.Now))
                .RegisterAsync(database.OrganizationId, playerId, tournamentId, CancellationToken.None);
            Assert.True(registered.Succeeded, registered.Error);
        }

        var results = await Task.WhenAll(Enumerable.Range(0, 3).Select(async _ =>
        {
            await using var db = database.CreateDbContext();
            return await new EfTournamentService(db, new MovableTimeProvider(database.Now)).CancelAsync(
                database.OrganizationId, tournamentId, database.StaffUserId, "club cancelled", CancellationToken.None);
        }));

        Assert.Single(results, result => result.Succeeded);
        await using var verify = database.CreateDbContext();
        var refunds = await verify.LedgerEntries
            .Where(entry => entry.EntryType == LedgerEntryTypeNames.TournamentEntryRefund).ToListAsync();
        Assert.Equal(players.Count, refunds.Count);
        Assert.Equal(players.Count, refunds.Select(refund => refund.PlayerAccountId).Distinct().Count());
    }

    // ───────────────────────── 5: онлайн-бронь ─────────────────────────

    [PostgresSessionFact]
    public async Task OnlineReservation_CancelledTwiceInParallel_ReleasesTheHoldOnce()
    {
        await using var database = await SessionStartPostgresFixture.CreateAsync(Connection);
        await database.SeedAsync();
        var start = database.Now.AddDays(2);
        Guid tariffVersionId;
        await using (var seed = database.CreateDbContext())
        {
            var tariffId = Guid.NewGuid();
            tariffVersionId = Guid.NewGuid();
            seed.Tariffs.Add(new TariffEntity
            {
                TariffId = tariffId, OrganizationId = database.OrganizationId, BranchId = database.BranchId,
                Name = "Night", IsActive = true, CreatedAtUtc = database.Now
            });
            seed.TariffVersions.Add(new TariffVersionEntity
            {
                TariffVersionId = tariffVersionId, TariffId = tariffId, OrganizationId = database.OrganizationId,
                BranchId = database.BranchId, VersionNumber = 1, CurrencyCode = "TJS", PricePerHourMinorUnits = 1500,
                MinimumBillableMinutes = 0, RoundingIncrementMinutes = 1, EffectiveFromUtc = database.Now.AddYears(-1)
            });
            seed.BranchBookingSettings.Add(BranchBookingSettingsTestData.AcceptsAnyGuest(
                database.OrganizationId, database.BranchId, database.Now));
            await seed.SaveChangesAsync();
        }

        await SeedLedgerAsync(database, LedgerEntryTypeNames.TopUp, LedgerAccountTypeNames.Wallet, 50_000);
        Guid reservationId;
        await using (var db = database.CreateDbContext())
        {
            var created = await new EfReservationService(db, new MovableTimeProvider(database.Now)).CreateOnlineAsync(
                database.PlayerAccountId, database.OrganizationId, database.BranchId,
                new CreatePlayerReservationRequest(database.SeatId, start, start.AddHours(1), "self-service", tariffVersionId),
                CancellationToken.None);
            Assert.True(created.Succeeded, created.Error);
            reservationId = created.Response!.ReservationId;
        }

        await Task.WhenAll(Enumerable.Range(0, 4).Select(async _ =>
        {
            await using var db = database.CreateDbContext();
            await new EfReservationService(db, new MovableTimeProvider(database.Now))
                .CancelOnlineAsync(reservationId, database.PlayerAccountId, CancellationToken.None);
        }));

        await using var verify = database.CreateDbContext();
        Assert.Single(await verify.LedgerEntries
            .Where(entry => entry.EntryType == LedgerEntryTypeNames.Reversal).ToListAsync());
        var summary = await LedgerBalanceProjector.GetWalletSummaryAsync(verify, database.PlayerAccountId, CancellationToken.None);
        Assert.Equal(50_000, summary!.WalletBalance.MinorUnits);
    }

    // ───────────────────────── 10: одобрение денежных действий ─────────────────────────

    [PostgresSessionFact]
    public async Task MoneyAction_ApproveAndRejectInParallel_NeverPayOutARejectedRequest()
    {
        await using var database = await SessionStartPostgresFixture.CreateAsync(Connection);
        await database.SeedAsync();
        var requester = Guid.NewGuid();
        var requestIds = new List<Guid>();
        await using (var seed = database.CreateDbContext())
        {
            for (var i = 0; i < 6; i++)
            {
                var id = Guid.NewGuid();
                requestIds.Add(id);
                seed.MoneyActionRequests.Add(PendingRequest(database, id, requester, $"key-{i}"));
            }

            await seed.SaveChangesAsync();
        }

        var executor = new CountingExecutor();
        var outcomes = await Task.WhenAll(requestIds.SelectMany(id => new[] { true, false }.Select(async approve =>
        {
            await using var db = database.CreateDbContext();
            var service = new MoneyActionApprovalService(db, null!, executor, new MovableTimeProvider(database.Now));
            var decider = Guid.NewGuid();
            return approve
                ? await service.ApproveAsync(database.OrganizationId, database.BranchId, id, decider, "ok", CancellationToken.None)
                : await service.RejectAsync(database.OrganizationId, database.BranchId, id, decider, "no", CancellationToken.None);
        })));

        // Из каждой пары решений прошло ровно одно.
        Assert.Equal(requestIds.Count, outcomes.Count(outcome => outcome.Succeeded));
        await using var verify = database.CreateDbContext();
        var rows = await verify.MoneyActionRequests.ToListAsync();
        Assert.All(rows, row => Assert.NotEqual(MoneyActionRequestStateNames.Pending, row.State));
        // Деньги двигались ровно по одобренным заявкам и ни разу по отклонённым.
        Assert.Equal(rows.Count(row => row.State == MoneyActionRequestStateNames.Approved), executor.CallCount);
        Assert.All(rows.Where(row => row.State == MoneyActionRequestStateNames.Approved),
            row => Assert.NotNull(row.ResultingLedgerEntryId));
    }

    [PostgresSessionFact]
    public async Task MoneyAction_SameRequestSentInParallel_CreatesOnePendingRow()
    {
        await using var database = await SessionStartPostgresFixture.CreateAsync(Connection);
        await database.SeedAsync();

        var results = await Task.WhenAll(Enumerable.Range(0, 4).Select(async _ =>
        {
            await using var db = database.CreateDbContext();
            var service = new MoneyActionApprovalService(
                db, new RequireApprovalResolver(), new CountingExecutor(), new MovableTimeProvider(database.Now));
            return await service.RequestAsync(
                database.OrganizationId, database.BranchId, Guid.NewGuid(), database.StaffUserId, [],
                new MoneyActionCommand(
                    MoneyActionType.Refund, database.PlayerAccountId, Guid.NewGuid(), LedgerAccountTypeNames.Wallet,
                    -6_000, "TJS", 0, "duplicate charge", "money-action-once"),
                CancellationToken.None);
        }));

        Assert.All(results, result => Assert.Equal(MoneyActionRequestOutcome.PendingApproval, result.Outcome));
        Assert.Single(results.Select(result => result.MoneyActionRequestId).Distinct());
        await using var verify = database.CreateDbContext();
        Assert.Single(await verify.MoneyActionRequests.ToListAsync());
    }

    // ───────────────────────── помощники ─────────────────────────

    private static MoneyActionRequestEntity PendingRequest(
        SessionStartPostgresFixture database, Guid id, Guid requester, string key)
    {
        var command = new MoneyActionCommand(
            MoneyActionType.Refund, database.PlayerAccountId, Guid.NewGuid(), LedgerAccountTypeNames.Wallet,
            -6_000, "TJS", 0, "duplicate charge", key);
        return new MoneyActionRequestEntity
        {
            MoneyActionRequestId = id, OrganizationId = database.OrganizationId, BranchId = database.BranchId,
            ShiftId = Guid.NewGuid(), ActionType = "refund", RequestedByStaffUserId = requester,
            PayloadJson = System.Text.Json.JsonSerializer.Serialize(command), AmountMinorUnits = 6_000,
            CurrencyCode = "TJS", Reason = "duplicate charge", State = MoneyActionRequestStateNames.Pending,
            CreatedAtUtc = database.Now, ExpiresAtUtc = database.Now.AddHours(24)
        };
    }

    private static async Task<Guid> CreateTournamentAsync(SessionStartPostgresFixture database, long fee, int capacity)
    {
        await using var db = database.CreateDbContext();
        var organizer = new EfTournamentService(db, new MovableTimeProvider(database.Now));
        var created = await organizer.CreateAsync(
            database.OrganizationId, database.StaffUserId,
            new CreateTournamentRequest(database.BranchId, "Night cup", "five on five", "Counter-Strike",
                database.Now.AddDays(3), fee, capacity),
            CancellationToken.None);
        var tournamentId = created.Value!.TournamentId;
        await organizer.PublishAsync(database.OrganizationId, tournamentId, CancellationToken.None);
        return tournamentId;
    }

    private static async Task AddDraftSaleAsync(
        SessionStartPostgresFixture database, Guid shiftId, Guid sessionId, Guid saleId, long total)
    {
        await using var db = database.CreateDbContext();
        db.PosSales.Add(new PosSaleEntity
        {
            PosSaleId = saleId, OrganizationId = database.OrganizationId, BranchId = database.BranchId,
            ShiftId = shiftId, CreatedByStaffUserId = database.StaffUserId, PlayerAccountId = database.PlayerAccountId,
            SessionId = sessionId, State = PosSaleStateNames.Draft, CurrencyCode = "TJS", TotalMinorUnits = total,
            CreatedAtUtc = database.Now.AddMinutes(-5)
        });
        db.PosSaleLines.Add(new PosSaleLineEntity
        {
            PosSaleLineId = Guid.NewGuid(), PosSaleId = saleId, ProductId = Guid.NewGuid(), ProductName = "Tea",
            Quantity = 1, CurrencyCode = "TJS", UnitPriceMinorUnits = total, LineTotalMinorUnits = total,
            TracksStock = false, AllowNegativeStock = true
        });
        await db.SaveChangesAsync();
    }

    private static async Task SeedLedgerAsync(
        SessionStartPostgresFixture database, string entryType, string accountType, long amount)
    {
        await using var db = database.CreateDbContext();
        db.LedgerEntries.Add(BillingEntryFactory.Create(
            database.OrganizationId, database.BranchId, database.PlayerAccountId, null, null,
            entryType, accountType, amount, 0, "TJS", entryType, "seed", null, database.StaffUserId,
            database.Now.AddMinutes(-60)));
        await db.SaveChangesAsync();
    }

    private static EfBillingCommandService Billing(SessionStartPostgresFixture database, PlatformDbContext db)
    {
        var time = new MovableTimeProvider(database.Now);
        return new EfBillingCommandService(
            db,
            new EfShiftService(db, time),
            time,
            new LoyaltyAccrualService(db, AlwaysEnabledOrganizationEntitlements.Instance),
            new ReferralService(db, AlwaysEnabledOrganizationEntitlements.Instance, time),
            new AuditRecordStager(db, time, new StaffContextAccessor()));
    }

    private static async Task OpenShiftAsync(SessionStartPostgresFixture database)
    {
        await using var db = database.CreateDbContext();
        var opened = await new EfShiftService(db, new MovableTimeProvider(database.Now)).OpenShiftAsync(
            database.BranchId,
            database.StaffUserId,
            new OpenShiftRequest(database.OrganizationId, new MoneyDto("TJS", 0), "test", "open-shift"),
            CancellationToken.None);
        Assert.True(opened.Succeeded, opened.Error);
    }

    private sealed class CountingExecutor : IMoneyActionExecutor
    {
        private int callCount;

        public int CallCount => Volatile.Read(ref callCount);

        public Task<MoneyActionExecutionResult> ExecuteAsync(
            Guid organizationId, Guid branchId, Guid actorStaffUserId, MoneyActionType effectiveType,
            MoneyActionCommand command, CancellationToken cancellationToken)
        {
            Interlocked.Increment(ref callCount);
            return Task.FromResult(MoneyActionExecutionResult.Ok(Guid.NewGuid()));
        }
    }

    private sealed class RequireApprovalResolver : IMoneyActionPolicyResolver
    {
        public Task<MoneyActionAssessment> AssessAsync(
            Guid organizationId, Guid branchId, Guid actorStaffUserId, IReadOnlyCollection<string> actorRoleNames,
            MoneyActionType requestedActionType, string accountType, long signedAmountMinorUnits,
            CancellationToken cancellationToken)
        {
            var effective = MoneyActionGuard.Classify(requestedActionType, accountType, signedAmountMinorUnits);
            return Task.FromResult(new MoneyActionAssessment(
                effective, MoneyActionDecision.RequireApproval, new MoneyActionPolicy(5000, null, null),
                Math.Abs(signedAmountMinorUnits), 0));
        }
    }

    /// <summary>Счёт считается как обычно, а сразу после этого в чужом соединении появляется новый заказ бара.</summary>
    private sealed class LateSaleBilling(ISessionBillingService inner, Func<Task> afterComputeOnce) : ISessionBillingService
    {
        private bool fired;

        public async Task<SessionBillingValidationResult> ComputeCheckoutChargeAsync(
            Guid sessionId, DateTimeOffset now, CancellationToken cancellationToken)
        {
            var result = await inner.ComputeCheckoutChargeAsync(sessionId, now, cancellationToken);
            if (!fired)
            {
                fired = true;
                await afterComputeOnce();
            }

            return result;
        }

        public Task<SessionBillingValidationResult> ValidateStartAsync(
            Guid organizationId, Guid branchId, Guid? playerAccountId, string billingMode, Guid? tariffVersionId,
            Guid? playerPackageId, int durationMinutes, CancellationToken cancellationToken) =>
            inner.ValidateStartAsync(organizationId, branchId, playerAccountId, billingMode, tariffVersionId,
                playerPackageId, durationMinutes, cancellationToken);

        public Task<SessionBillingValidationResult> ValidateExtendAsync(
            Guid organizationId, Guid branchId, Guid? playerAccountId, string billingMode, Guid? tariffVersionId,
            Guid? playerPackageId, int additionalMinutes, CancellationToken cancellationToken) =>
            inner.ValidateExtendAsync(organizationId, branchId, playerAccountId, billingMode, tariffVersionId,
                playerPackageId, additionalMinutes, cancellationToken);

        public Task AppendStartLedgerEntriesAsync(
            Guid sessionId, Guid actorStaffUserId, SessionBillingValidationResult validation, Guid? playerAccountId,
            Guid? playerPackageId, string billingMode, DateTimeOffset now, CancellationToken cancellationToken) =>
            inner.AppendStartLedgerEntriesAsync(sessionId, actorStaffUserId, validation, playerAccountId,
                playerPackageId, billingMode, now, cancellationToken);

        public Task AppendExtendLedgerEntriesAsync(
            Guid sessionId, Guid actorStaffUserId, SessionBillingValidationResult validation, Guid? playerAccountId,
            Guid? playerPackageId, string billingMode, DateTimeOffset now, CancellationToken cancellationToken) =>
            inner.AppendExtendLedgerEntriesAsync(sessionId, actorStaffUserId, validation, playerAccountId,
                playerPackageId, billingMode, now, cancellationToken);

        public Task<SessionBillingValidationResult> ComputeCompValueAsync(
            Guid organizationId, Guid branchId, Guid tariffVersionId, int durationMinutes,
            CancellationToken cancellationToken) =>
            inner.ComputeCompValueAsync(organizationId, branchId, tariffVersionId, durationMinutes, cancellationToken);

        public Task AppendCheckoutLedgerEntriesAsync(
            Guid sessionId, Guid actorStaffUserId, SessionBillingValidationResult validation, Guid? playerAccountId,
            DateTimeOffset now, CancellationToken cancellationToken) =>
            inner.AppendCheckoutLedgerEntriesAsync(sessionId, actorStaffUserId, validation, playerAccountId, now,
                cancellationToken);
    }

    private sealed class NoopDispatch : AFK4.Platform.Api.Devices.IDeviceCommandDispatchService
    {
        public Task<AFK4.Shared.Contracts.Devices.DeviceCommandDto> EnqueueAsync(
            Guid deviceId, AFK4.Shared.Contracts.Devices.CreateDeviceCommandRequest request,
            CancellationToken cancellationToken) =>
            Task.FromResult(new AFK4.Shared.Contracts.Devices.DeviceCommandDto(
                Guid.NewGuid(), request.Type, DateTimeOffset.UnixEpoch, request.Payload));

        public Task NotifyAsync(
            Guid deviceId, AFK4.Shared.Contracts.Devices.DeviceCommandDto command, CancellationToken cancellationToken) =>
            Task.CompletedTask;

        public Task<AFK4.Shared.Contracts.Devices.DeviceCommandDto> DispatchAsync(
            Guid deviceId, AFK4.Shared.Contracts.Devices.CreateDeviceCommandRequest request,
            CancellationToken cancellationToken) =>
            EnqueueAsync(deviceId, request, cancellationToken);
    }

    private sealed class NoopLifecycleNotifier : ISessionLifecycleNotifier
    {
        public Task NotifyAsync(SessionLifecycleChangedDto change, CancellationToken cancellationToken) =>
            Task.CompletedTask;
    }
}
