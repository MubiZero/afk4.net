using AFK4.Platform.Api.Billing;
using AFK4.Platform.Api.Data;
using AFK4.Platform.Api.Loyalty;
using AFK4.Platform.Api.Outbox;
using AFK4.Platform.Api.Platform.Entitlements;
using AFK4.Platform.Api.Receipts;
using AFK4.Shared.Contracts.Common;
using AFK4.Shared.Contracts.Payments;
using AFK4.Platform.Api.Sessions;
using AFK4.Platform.Api.Shifts;
using AFK4.Shared.Contracts.Billing;
using AFK4.Shared.Contracts.Sessions;
using AFK4.Shared.Contracts.Shifts;
using Microsoft.EntityFrameworkCore;

namespace AFK4.Platform.Api.Tests.Sessions;

/// <summary>Зал на настоящем Postgres и с настоящим биллингом: восемь ПК, одна смена, один тариф.</summary>
public sealed class PostgresFloorSessionTests
{
    private const int Pcs = 8;

    // Кассиры и игроки жмут одновременно на разных ПК: раньше 121 продление из 160 отвечало 500 (40001).
    [PostgresSessionFact]
    public async Task ParallelCommandsOnDifferentPcs_AllSucceedAndChargeOnce()
    {
        await using var floor = await Floor.CreateAsync();
        var sessions = await floor.ParallelAsync((pc, service) => service.StartGuestSessionAsync(
            floor.Database.BranchId, floor.Database.StaffUserId,
            floor.Start(pc, SessionDurationModes.Fixed, 60, BillingModeNames.PrepaidWallet),
            SessionOriginNames.Operator, CancellationToken.None));

        for (var round = 0; round < 20; round++)
        {
            await floor.ParallelAsync((pc, service) => service.ExtendSessionAsync(
                sessions[pc].SessionId, floor.Database.StaffUserId,
                new ExtendSessionRequest(15, "", $"extend-{round}-{pc}"), CancellationToken.None));
        }

        for (var round = 0; round < 5; round++)
        {
            await floor.ParallelAsync((pc, service) => service.PauseSessionAsync(
                sessions[pc].SessionId, floor.Database.StaffUserId,
                new PauseSessionRequest("r", $"pause-{round}-{pc}"), CancellationToken.None));
            await floor.ParallelAsync((pc, service) => service.ResumeSessionAsync(
                sessions[pc].SessionId, floor.Database.StaffUserId,
                new ResumeSessionRequest("r", $"resume-{round}-{pc}"), CancellationToken.None));
        }

        await floor.ParallelAsync((pc, service) => service.EndSessionAsync(
            sessions[pc].SessionId, floor.Database.StaffUserId,
            new EndSessionRequest("r", $"end-{pc}"), CancellationToken.None));

        await using var db = floor.Database.CreateDbContext();
        var charges = await db.LedgerEntries.AsNoTracking()
            .Where(entry => entry.EntryType == LedgerEntryTypeNames.GameplayCharge && entry.AccountType == LedgerAccountTypeNames.Wallet)
            .GroupBy(entry => entry.SessionId)
            .Select(group => group.Count())
            .ToListAsync();
        Assert.Equal(Enumerable.Repeat(21, Pcs), charges);
    }

    // Конец вечера: несколько касс рассчитывают разные ПК разом. Каждый получает чек, долгов не остаётся.
    [PostgresSessionFact]
    public async Task ParallelCheckoutsOnDifferentPcs_AllSucceed()
    {
        await using var floor = await Floor.CreateAsync();
        var sessions = await floor.ParallelAsync((pc, service) => service.StartGuestSessionAsync(
            floor.Database.BranchId, floor.Database.StaffUserId,
            floor.Start(pc, SessionDurationModes.Open, null, BillingModeNames.PostpaidDebt),
            SessionOriginNames.Operator, CancellationToken.None));
        floor.Clock.Now = floor.Clock.Now.AddMinutes(60);

        var results = await Task.WhenAll(Enumerable.Range(0, Pcs)
            .Select(pc => Task.Run(() => floor.CheckoutCashAsync(sessions[pc].SessionId, 3000, $"checkout-{pc}"))));

        Assert.All(results, result => Assert.True(result.Succeeded, result.Code ?? result.Error));
        await using var db = floor.Database.CreateDbContext();
        Assert.Equal(Pcs, await db.Receipts.AsNoTracking().CountAsync());
        Assert.Equal(0, await db.LedgerEntries.AsNoTracking()
            .Where(entry => entry.AccountType == LedgerAccountTypeNames.Debt).SumAsync(entry => entry.AmountMinorUnits));
    }

    // Игрок сам закончил открытый счёт: раньше сессия закрывалась без начисления и без долга.
    [PostgresSessionFact]
    public async Task OpenTabEndedByThePlayer_WaitsForTheCashierWithTheAmountFrozen()
    {
        await using var floor = await Floor.CreateAsync();
        var session = await floor.RunAsync(service => service.StartGuestSessionAsync(
            floor.Database.BranchId, floor.Database.StaffUserId,
            floor.Start(0, SessionDurationModes.Open, null, BillingModeNames.PostpaidDebt),
            SessionOriginNames.Operator, CancellationToken.None));
        var id = session.Response!.Session.SessionId;
        floor.Clock.Now = floor.Clock.Now.AddMinutes(60);

        var ended = await floor.RunAsync(service => service.EndSessionAsync(
            id, SystemActorIds.PlayerSelfService, new EndSessionRequest("player ended the session", "self-end"),
            CancellationToken.None));
        var again = await floor.RunAsync(service => service.EndSessionAsync(
            id, SystemActorIds.PlayerSelfService, new EndSessionRequest("player ended the session", "self-end-2"),
            CancellationToken.None));

        Assert.True(ended.Succeeded && again.Succeeded, ended.Error ?? again.Error);
        floor.Clock.Now = floor.Clock.Now.AddHours(10);
        await floor.RunAutoProtectionAsync();

        await using (var db = floor.Database.CreateDbContext())
        {
            var stored = await db.Sessions.AsNoTracking().SingleAsync(candidate => candidate.SessionId == id);
            Assert.Equal((SessionStateNames.Paused, SessionPauseReasonNames.Checkout), (stored.State, stored.PauseReason));
            var charge = await floor.Billing(db).ComputeCheckoutChargeAsync(id, floor.Clock.Now, CancellationToken.None);
            Assert.Equal(3000, charge.AmountMinorUnits);
        }
    }

    // Гость без аккаунта, пауза дольше разрешённой: долг повесить не на кого, место ждёт расчёта.
    [PostgresSessionFact]
    public async Task GuestOpenTabWithAnExpiredPause_IsNotClosedForFree()
    {
        await using var floor = await Floor.CreateAsync();
        var session = await floor.RunAsync(service => service.StartGuestSessionAsync(
            floor.Database.BranchId, floor.Database.StaffUserId,
            floor.Start(0, SessionDurationModes.Open, null, "") with { PlayerAccountId = null },
            SessionOriginNames.Operator, CancellationToken.None));
        Assert.True(session.Succeeded, session.Error);
        var id = session.Response!.Session.SessionId;
        floor.Clock.Now = floor.Clock.Now.AddMinutes(60);
        await floor.RunAsync(service => service.PauseSessionAsync(
            id, floor.Database.StaffUserId, new PauseSessionRequest("r", "pause"), CancellationToken.None));
        floor.Clock.Now = floor.Clock.Now.AddHours(2);

        await floor.RunAutoProtectionAsync();
        await floor.RunAutoProtectionAsync();

        await using var db = floor.Database.CreateDbContext();
        var stored = await db.Sessions.AsNoTracking().SingleAsync(candidate => candidate.SessionId == id);
        Assert.Equal((SessionStateNames.Paused, SessionPauseReasonNames.Checkout), (stored.State, stored.PauseReason));
    }

    private sealed class Floor : IAsyncDisposable
    {
        private readonly Guid tariffVersionId = Guid.NewGuid();
        private readonly Guid[] seats = new Guid[Pcs];
        private readonly Guid[] players = new Guid[Pcs];

        public required SessionStartPostgresFixture Database { get; init; }
        public MovableTimeProvider Clock { get; private set; } = null!;

        public static async Task<Floor> CreateAsync()
        {
            var database = await SessionStartPostgresFixture.CreateAsync(
                Environment.GetEnvironmentVariable(PostgresSessionFactAttribute.EnvironmentVariable)!);
            await database.SeedAsync();
            var floor = new Floor { Database = database };
            floor.Clock = new MovableTimeProvider(database.Now);
            await floor.SeedAsync();
            return floor;
        }

        private async Task SeedAsync()
        {
            await using var db = Database.CreateDbContext();
            var tariffId = Guid.NewGuid();
            db.Tariffs.Add(new TariffEntity
            {
                TariffId = tariffId, OrganizationId = Database.OrganizationId, BranchId = Database.BranchId,
                Name = "Standard", IsActive = true, CreatedAtUtc = Database.Now
            });
            db.TariffVersions.Add(new TariffVersionEntity
            {
                TariffVersionId = tariffVersionId, TariffId = tariffId, OrganizationId = Database.OrganizationId,
                BranchId = Database.BranchId, VersionNumber = 1, CurrencyCode = "TJS", PricePerHourMinorUnits = 3000,
                MinimumBillableMinutes = 15, RoundingIncrementMinutes = 15,
                EffectiveFromUtc = Database.Now.AddDays(-1), CreatedAtUtc = Database.Now
            });
            db.Shifts.Add(new ShiftEntity
            {
                ShiftId = Guid.NewGuid(), OrganizationId = Database.OrganizationId, BranchId = Database.BranchId,
                OpenedByStaffUserId = Database.StaffUserId, State = ShiftStateNames.Open, CurrencyCode = "TJS",
                OpeningNote = "", ClosingNote = "", OpenedAtUtc = Database.Now
            });

            for (var pc = 0; pc < Pcs; pc++)
            {
                (seats[pc], players[pc]) = pc == 0 ? (Database.SeatId, Database.PlayerAccountId) : (Guid.NewGuid(), Guid.NewGuid());
                if (pc > 0)
                {
                    var deviceId = Guid.NewGuid();
                    db.Seats.Add(new SeatEntity
                    {
                        SeatId = seats[pc], OrganizationId = Database.OrganizationId, BranchId = Database.BranchId,
                        ZoneId = Database.ZoneId, Name = $"PC-{pc + 1:000}", SortOrder = pc + 1, CreatedAtUtc = Database.Now
                    });
                    db.Devices.Add(new DeviceEntity
                    {
                        DeviceId = deviceId, OrganizationId = Database.OrganizationId, BranchId = Database.BranchId,
                        MachineName = $"PC-{pc + 1:000}", DisplayName = $"PC-{pc + 1:000}", EnrolledAtUtc = Database.Now, IsOnline = true
                    });
                    db.DeviceSeatAssignments.Add(new DeviceSeatAssignmentEntity
                    {
                        DeviceSeatAssignmentId = Guid.NewGuid(), OrganizationId = Database.OrganizationId,
                        BranchId = Database.BranchId, SeatId = seats[pc], DeviceId = deviceId, AttachedAtUtc = Database.Now
                    });
                    db.PlayerAccounts.Add(new PlayerAccountEntity
                    {
                        PlayerAccountId = players[pc], OrganizationId = Database.OrganizationId, HomeBranchId = Database.BranchId,
                        DisplayName = $"Player {pc + 1}", IsActive = true, CreatedAtUtc = Database.Now
                    });
                }

                db.LedgerEntries.Add(new LedgerEntryEntity
                {
                    LedgerEntryId = Guid.NewGuid(), OrganizationId = Database.OrganizationId, BranchId = Database.BranchId,
                    PlayerAccountId = players[pc], EntryType = "top_up", AccountType = "wallet", AmountMinorUnits = 1_000_000,
                    CurrencyCode = "TJS", Description = "seed", Reason = "seed", CreatedByStaffUserId = Database.StaffUserId,
                    CreatedAtUtc = Database.Now
                });
            }

            await db.SaveChangesAsync();
        }

        public StartGuestSessionRequest Start(int pc, string mode, int? minutes, string billingMode) => new(
            Database.OrganizationId, seats[pc], tariffVersionId.ToString("D"), $"start-{pc}", mode, minutes,
            players[pc], billingMode, TariffVersionId: tariffVersionId);

        public SessionBillingService Billing(PlatformDbContext db) => new(
            db, new EfTariffService(db, Clock), new EfShiftService(db, Clock),
            new LoyaltyAccrualService(db, AlwaysEnabledOrganizationEntitlements.Instance), Clock);

        private EfSessionCommandService Commands(PlatformDbContext db)
        {
            var dispatcher = new SavingCommandDispatchService(db);
            var lifecycle = new RecordingLifecycleNotifier();
            var workflow = new EfSessionStartWorkflow(
                db, dispatcher, new FakeSessionLeaseSigner(), Clock, Billing(db), lifecycle, new EfPlanLimitGuard(db));
            return new EfSessionCommandService(
                db, dispatcher, new FakeSessionLeaseSigner(), Clock, Billing(db), lifecycle, workflow);
        }

        public async Task<SessionCommandServiceResult> RunAsync(Func<EfSessionCommandService, Task<SessionCommandServiceResult>> command)
        {
            await using var db = Database.CreateDbContext();
            return await command(Commands(db));
        }

        public async Task<SessionCheckoutResult> CheckoutCashAsync(Guid sessionId, long amount, string key)
        {
            await using var db = Database.CreateDbContext();
            var loyalty = new LoyaltyAccrualService(db, AlwaysEnabledOrganizationEntitlements.Instance);
            var checkout = new EfSessionCheckoutService(
                db, Billing(db), loyalty, new ReceiptNumberGenerator(db), new SavingCommandDispatchService(db),
                new EfShiftService(db, Clock), new EfBillingOutbox(db), new RecordingLifecycleNotifier(), Clock);
            return await checkout.CheckoutAsync(
                sessionId, Database.StaffUserId,
                new SessionCheckoutRequest(Database.OrganizationId, [new PaymentPartDto(PaymentMethodNames.Cash, new MoneyDto("TJS", amount))], key),
                CancellationToken.None);
        }

        public async Task<SessionDto[]> ParallelAsync(Func<int, EfSessionCommandService, Task<SessionCommandServiceResult>> command)
        {
            var results = await Task.WhenAll(Enumerable.Range(0, Pcs)
                .Select(pc => Task.Run(() => RunAsync(service => command(pc, service)))));
            Assert.All(results, result => Assert.True(result.Succeeded, result.Code ?? result.Error));
            return results.Select(result => result.Response!.Session).ToArray();
        }

        public async Task RunAutoProtectionAsync()
        {
            await using var db = Database.CreateDbContext();
            await new AutoProtectionRunner(
                db, Billing(db), new SavingCommandDispatchService(db), Commands(db), new AutoProtectionOptions(), Clock)
                .RunOnceAsync(CancellationToken.None);
        }

        public ValueTask DisposeAsync() => Database.DisposeAsync();
    }

    private sealed class MovableTimeProvider(DateTimeOffset now) : TimeProvider
    {
        public DateTimeOffset Now { get; set; } = now;
        public override DateTimeOffset GetUtcNow() => Now;
    }
}
