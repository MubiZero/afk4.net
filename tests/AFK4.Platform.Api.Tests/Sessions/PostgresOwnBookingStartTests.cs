using AFK4.Platform.Api.Data;
using AFK4.Platform.Api.Platform.Entitlements;
using AFK4.Platform.Api.Reservations;
using AFK4.Platform.Api.Sessions;
using AFK4.Shared.Contracts.Billing;
using AFK4.Shared.Contracts.Reservations;
using AFK4.Shared.Contracts.Sessions;
using Microsoft.EntityFrameworkCore;

namespace AFK4.Platform.Api.Tests.Sessions;

/// <summary>
/// Посадка по своей брони снимает удержание раньше проверки оплаты. На настоящем Postgres: отказ после
/// этого обязан откатить и снятие, иначе деньги уходят из-под брони без посадки.
/// </summary>
public sealed class PostgresOwnBookingStartTests
{
    [PostgresSessionFact]
    public async Task StartOfAPlayerWithAHeldBooking_ReleasesTheHold_AndSeatsTheBooking()
    {
        var (result, holds, releases, state) = await StartWithHeldBookingAsync(refuseAfterStage: false);

        Assert.True(result.Succeeded, result.Error);
        Assert.Equal((1, 1), (holds, releases));
        Assert.Equal(ReservationStateNames.Seated, state);
    }

    [PostgresSessionFact]
    public async Task RefusedStart_KeepsTheMoneyHeld_AndTheBookingWaiting()
    {
        var (result, holds, releases, state) = await StartWithHeldBookingAsync(refuseAfterStage: true);

        Assert.False(result.Succeeded);
        Assert.Equal((1, 0), (holds, releases));
        Assert.Equal(ReservationStateNames.Confirmed, state);
    }

    private static async Task<(SessionCommandServiceResult Result, int Holds, int Releases, string State)>
        StartWithHeldBookingAsync(bool refuseAfterStage)
    {
        await using var database = await SessionStartPostgresFixture.CreateAsync(
            Environment.GetEnvironmentVariable(PostgresSessionFactAttribute.EnvironmentVariable)!);
        await database.SeedAsync();
        var reservationId = Guid.NewGuid();
        await using (var seed = database.CreateDbContext())
        {
            var reservation = new ReservationEntity
            {
                ReservationId = reservationId,
                OrganizationId = database.OrganizationId,
                BranchId = database.BranchId,
                PlayerAccountId = database.PlayerAccountId,
                SeatId = database.SeatId,
                CustomerName = "Guest",
                StartsAtUtc = database.Now.AddMinutes(15),
                EndsAtUtc = database.Now.AddMinutes(75),
                State = ReservationStateNames.Confirmed,
                Source = ReservationSourceNames.Online,
                CancelReason = string.Empty,
                CreatedAtUtc = database.Now,
                UpdatedAtUtc = database.Now,
                EstimatedCostMinorUnits = 6000,
                CurrencyCode = "TJS",
                Version = 1
            };
            seed.Reservations.Add(reservation);
            seed.LedgerEntries.Add(ReservationHold.Create(reservation, 6000, "TJS", database.Now));
            await seed.SaveChangesAsync();
        }

        await using var db = database.CreateDbContext();
        var dispatcher = new SavingCommandDispatchService(db);
        var billing = new TrackingSessionBillingService(db, database.OrganizationId, database.BranchId);
        var lifecycle = new RecordingLifecycleNotifier();
        var timeProvider = new FixedTimeProvider(database.Now);
        ISessionStartWorkflow workflow = new EfSessionStartWorkflow(
            db, dispatcher, new FakeSessionLeaseSigner(), timeProvider, billing, lifecycle, new EfPlanLimitGuard(db));
        if (refuseAfterStage)
        {
            workflow = new RefusingWorkflow(workflow);
        }

        var service = new EfSessionCommandService(
            db, dispatcher, new FakeSessionLeaseSigner(), timeProvider, billing, lifecycle, workflow);

        var result = await service.StartGuestSessionAsync(
            database.BranchId,
            Guid.Empty,
            new StartGuestSessionRequest(
                database.OrganizationId,
                database.SeatId,
                TariffRuleVersionId: "own-booking",
                IdempotencyKey: "own-booking-start",
                DurationMode: SessionDurationModes.Fixed,
                DurationMinutes: 60,
                PlayerAccountId: database.PlayerAccountId,
                BillingMode: BillingModeNames.PrepaidWallet),
            SessionOriginNames.SelfService,
            CancellationToken.None);

        await using var verification = database.CreateDbContext();
        var entries = await verification.LedgerEntries.AsNoTracking().ToListAsync();
        var holds = entries.Count(entry => entry.EntryType == LedgerEntryTypeNames.ReservationHold);
        var releases = entries.Count(entry => entry.EntryType == LedgerEntryTypeNames.Reversal);
        var state = (await verification.Reservations.AsNoTracking()
            .SingleAsync(candidate => candidate.ReservationId == reservationId)).State;
        return (result, holds, releases, state);
    }

    // Отказ, который пришёл уже после снятия удержания: что бы его ни вызвало, деньги остаются под бронью.
    private sealed class RefusingWorkflow(ISessionStartWorkflow inner) : ISessionStartWorkflow
    {
        public async Task<SessionStartStage> StageAsync(
            Guid branchId,
            Guid actorStaffUserId,
            StartGuestSessionRequest request,
            bool actorCanApproveComp,
            string origin,
            CancellationToken cancellationToken)
        {
            var stage = await inner.StageAsync(
                branchId, actorStaffUserId, request, actorCanApproveComp, origin, cancellationToken);
            return stage with { Result = SessionCommandServiceResult.Invalid("refused") };
        }

        public Task NotifyCommittedAsync(SessionStartStage stage, CancellationToken cancellationToken) =>
            inner.NotifyCommittedAsync(stage, cancellationToken);
    }
}
