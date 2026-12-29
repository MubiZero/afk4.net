using AFK4.Platform.Api.Data;
using AFK4.Platform.Api.Devices;
using AFK4.Platform.Api.Sessions;
using AFK4.Platform.Api.Platform.Entitlements;
using AFK4.Shared.Contracts.Billing;
using AFK4.Shared.Contracts.Devices;
using AFK4.Shared.Contracts.Sessions;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Options;

namespace AFK4.Platform.Api.Tests;

public sealed class EfSessionCommandServiceTests
{
    private static readonly Guid SeatId = Guid.Parse("11111111-1111-4111-8111-111111111111");
    private static readonly Guid TargetSeatId = Guid.Parse("22222222-2222-4222-8222-222222222222");
    private static readonly Guid TargetDeviceId = Guid.Parse("33333333-3333-4333-8333-333333333333");
    private static readonly Guid ZoneId = Guid.Parse("44444444-4444-4444-8444-444444444444");
    private static readonly Guid ActorStaffUserId = Guid.Parse("55555555-5555-4555-8555-555555555555");
    private static readonly DateTimeOffset Now = DateTimeOffset.Parse("2026-05-13T10:00:00Z");

    [Fact]
    public async Task StartGuestSessionAsync_CreatesActiveSessionLeaseEventIdempotencyAndUnlockCommand()
    {
        await using var db = CreateDbContext();
        await SeedLayoutAsync(db, includeTargetSeat: false);
        var dispatcher = new RecordingCommandDispatchService();
        var service = CreateService(db, dispatcher);
        var request = new StartGuestSessionRequest(
            TestIds.OrganizationId,
            SeatId,
            DurationMode: SessionDurationModes.Fixed,
            DurationMinutes: 60,
            TariffRuleVersionId: "manual-v1",
            IdempotencyKey: "start-seat-1-20260513-1000");

        var result = await service.StartGuestSessionAsync(TestIds.BranchId, ActorStaffUserId, request, SessionOriginNames.Operator, CancellationToken.None);

        Assert.True(result.Succeeded);
        Assert.NotNull(result.Response);
        Assert.Equal(SessionStateNames.Active, result.Response.Session.State);
        Assert.Equal("manual-v1", result.Response.Session.TariffRuleVersionId);
        Assert.NotNull(result.Response.Session.CurrentLease);

        var session = await db.Sessions.SingleAsync();
        Assert.Equal(result.Response.Session.SessionId, session.SessionId);
        Assert.Equal(SessionStateNames.Active, session.State);
        Assert.Equal(SeatId, session.SeatId);
        Assert.Equal(TestIds.DeviceId, session.DeviceId);
        Assert.Equal(ActorStaffUserId, session.CreatedByStaffUserId);

        var lease = await db.SessionLeases.SingleAsync();
        Assert.Equal(session.SessionId, lease.SessionId);
        Assert.Equal(1, lease.Sequence);
        Assert.Equal(session.CurrentLeaseId, lease.SessionLeaseId);

        var sessionEvent = await db.SessionEvents.SingleAsync();
        Assert.Equal(session.SessionId, sessionEvent.SessionId);
        Assert.Equal("session-started", sessionEvent.EventType);

        var idempotency = await db.SessionCommandIdempotency.SingleAsync();
        Assert.Equal("start", idempotency.Operation);
        Assert.False(string.IsNullOrWhiteSpace(idempotency.ResponseJson));

        var call = Assert.Single(dispatcher.Calls);
        Assert.Equal(TestIds.DeviceId, call.DeviceId);
        Assert.Equal("unlock", call.Request.Type);
        Assert.Equal(session.SessionId.ToString("D"), call.Request.Payload["sessionId"]);
        Assert.Equal("session-start", call.Request.Payload["reason"]);
        Assert.False(string.IsNullOrWhiteSpace(call.Request.Payload["sessionLease"]));
    }

    /// Занятое место — это состояние, а не кривой запрос. Тот же занятый ПК отвечает 409 с кодом
    /// `seat_occupied`, когда занятость находит уникальный индекс или отмена Serializable-транзакции
    /// (гонка двух стартов); проверка перед вставкой обязана отвечать так же, иначе стойка получает
    /// то 409 с кодом, то 400 без него в зависимости от того, кто успел закоммитить первым.
    [Fact]
    public async Task StartGuestSessionAsync_SeatAlreadyBusy_AnswersSeatOccupiedConflict()
    {
        await using var db = CreateDbContext();
        await SeedLayoutAsync(db, includeTargetSeat: false);
        var service = CreateService(db, new RecordingCommandDispatchService());
        StartGuestSessionRequest Request(string idempotencyKey) => new(
            TestIds.OrganizationId,
            SeatId,
            DurationMode: SessionDurationModes.Fixed,
            DurationMinutes: 60,
            TariffRuleVersionId: "manual-v1",
            IdempotencyKey: idempotencyKey);

        var first = await service.StartGuestSessionAsync(
            TestIds.BranchId, ActorStaffUserId, Request("start-first"), SessionOriginNames.Operator, CancellationToken.None);
        Assert.True(first.Succeeded);

        var second = await service.StartGuestSessionAsync(
            TestIds.BranchId, ActorStaffUserId, Request("start-second"), SessionOriginNames.Operator, CancellationToken.None);

        Assert.False(second.Succeeded);
        Assert.True(second.Conflict);
        Assert.Equal("seat_occupied", second.Code);
        Assert.Single(await db.Sessions.ToListAsync());
    }

    // Anti-fraud §5.4: a comp (free) session must be explicit and reasoned. The control fires only on
    // the IsComp flag — the existing manual/guest path (no flag) is untouched.
    [Fact]
    public async Task StartGuestSessionAsync_CompWithoutSufficientReason_ReturnsInvalidAndCreatesNothing()
    {
        await using var db = CreateDbContext();
        await SeedLayoutAsync(db, includeTargetSeat: false);
        var service = CreateService(db, new RecordingCommandDispatchService());
        var request = new StartGuestSessionRequest(
            TestIds.OrganizationId,
            SeatId,
            TariffRuleVersionId: "guest",
            IdempotencyKey: "start-comp-noreason",
            DurationMode: SessionDurationModes.Open,
            IsComp: true,
            CompReason: "short"); // < 8 chars

        var result = await service.StartGuestSessionAsync(TestIds.BranchId, ActorStaffUserId, request, SessionOriginNames.Operator, CancellationToken.None);

        Assert.False(result.Succeeded);
        Assert.Empty(await db.Sessions.ToListAsync());
    }

    [Fact]
    public async Task StartGuestSessionAsync_CompWithBillingMode_ReturnsInvalid()
    {
        await using var db = CreateDbContext();
        await SeedLayoutAsync(db, includeTargetSeat: false);
        var service = CreateService(db, new RecordingCommandDispatchService());
        var request = new StartGuestSessionRequest(
            TestIds.OrganizationId,
            SeatId,
            TariffRuleVersionId: "guest",
            IdempotencyKey: "start-comp-billingmode",
            DurationMode: SessionDurationModes.Open,
            BillingMode: BillingModeNames.PostpaidDebt,
            IsComp: true,
            CompReason: "birthday gift for loyal guest");

        var result = await service.StartGuestSessionAsync(TestIds.BranchId, ActorStaffUserId, request, SessionOriginNames.Operator, CancellationToken.None);

        Assert.False(result.Succeeded);
        Assert.Empty(await db.Sessions.ToListAsync());
    }

    [Fact]
    public async Task StartGuestSessionAsync_CompUnderThreshold_StartsValuedFreeSession()
    {
        await using var db = CreateDbContext();
        await SeedLayoutAsync(db, includeTargetSeat: false);
        var billing = new FakeSessionBillingService { CompValueMinorUnits = 3000 }; // < default 5000 threshold
        var service = CreateService(db, new RecordingCommandDispatchService(), billing);
        var request = CompRequest("start-comp-ok");

        var result = await service.StartGuestSessionAsync(TestIds.BranchId, ActorStaffUserId, request, SessionOriginNames.Operator, CancellationToken.None);

        Assert.True(result.Succeeded);
        Assert.NotNull(result.Response);
        Assert.Equal(3000, result.Response.CompValueMinorUnits);
        var session = await db.Sessions.SingleAsync();
        Assert.Equal(SessionStateNames.Active, session.State);
        Assert.True(session.IsComp);
        Assert.Equal(3000, session.CompValueMinorUnits);
    }

    [Fact]
    public async Task StartGuestSessionAsync_CompOverThresholdWithoutAuthority_ReturnsInvalidAndCreatesNothing()
    {
        await using var db = CreateDbContext();
        await SeedLayoutAsync(db, includeTargetSeat: false);
        var billing = new FakeSessionBillingService { CompValueMinorUnits = 9000 }; // > default 5000 threshold
        var service = CreateService(db, new RecordingCommandDispatchService(), billing);
        var request = CompRequest("start-comp-over");

        var result = await service.StartGuestSessionAsync(TestIds.BranchId, ActorStaffUserId, request, SessionOriginNames.Operator, CancellationToken.None);

        Assert.False(result.Succeeded);
        Assert.Empty(await db.Sessions.ToListAsync());
    }

    [Fact]
    public async Task StartGuestSessionAsync_CompOverThresholdWithApprovalAuthority_StartsSession()
    {
        await using var db = CreateDbContext();
        await SeedLayoutAsync(db, includeTargetSeat: false);
        var billing = new FakeSessionBillingService { CompValueMinorUnits = 9000 };
        var service = CreateService(db, new RecordingCommandDispatchService(), billing);
        var request = CompRequest("start-comp-over-ok");

        var result = await service.StartGuestSessionAsync(
            TestIds.BranchId, ActorStaffUserId, request, SessionOriginNames.Operator, CancellationToken.None, actorCanApproveComp: true);

        Assert.True(result.Succeeded);
        Assert.Equal(9000, (await db.Sessions.SingleAsync()).CompValueMinorUnits);
    }

    [Fact]
    public async Task StartGuestSessionAsync_OpenTabComp_ReturnsInvalid()
    {
        await using var db = CreateDbContext();
        await SeedLayoutAsync(db, includeTargetSeat: false);
        var service = CreateService(db, new RecordingCommandDispatchService());
        var request = new StartGuestSessionRequest(
            TestIds.OrganizationId,
            SeatId,
            TariffRuleVersionId: "guest",
            IdempotencyKey: "start-comp-opentab",
            DurationMode: SessionDurationModes.Open,
            TariffVersionId: Guid.NewGuid(),
            IsComp: true,
            CompReason: "birthday gift for loyal guest");

        var result = await service.StartGuestSessionAsync(TestIds.BranchId, ActorStaffUserId, request, SessionOriginNames.Operator, CancellationToken.None);

        Assert.False(result.Succeeded);
        Assert.Empty(await db.Sessions.ToListAsync());
    }

    [Fact]
    public async Task StartGuestSessionAsync_CompWithoutTariff_ReturnsInvalid()
    {
        await using var db = CreateDbContext();
        await SeedLayoutAsync(db, includeTargetSeat: false);
        var service = CreateService(db, new RecordingCommandDispatchService());
        var request = new StartGuestSessionRequest(
            TestIds.OrganizationId,
            SeatId,
            TariffRuleVersionId: "guest",
            IdempotencyKey: "start-comp-notariff",
            DurationMode: SessionDurationModes.Fixed,
            DurationMinutes: 60,
            IsComp: true,
            CompReason: "birthday gift for loyal guest");

        var result = await service.StartGuestSessionAsync(TestIds.BranchId, ActorStaffUserId, request, SessionOriginNames.Operator, CancellationToken.None);

        Assert.False(result.Succeeded);
        Assert.Empty(await db.Sessions.ToListAsync());
    }

    private static StartGuestSessionRequest CompRequest(string idempotencyKey) =>
        new(
            TestIds.OrganizationId,
            SeatId,
            TariffRuleVersionId: "guest",
            IdempotencyKey: idempotencyKey,
            DurationMode: SessionDurationModes.Fixed,
            DurationMinutes: 60,
            TariffVersionId: Guid.NewGuid(),
            IsComp: true,
            CompReason: "birthday gift for loyal guest");

    [Fact]
    public async Task StartGuestSessionAsync_RepeatedWithSameIdempotencyKeyAndRequestReturnsOriginalResponse()
    {
        await using var db = CreateDbContext();
        await SeedLayoutAsync(db, includeTargetSeat: false);
        var dispatcher = new RecordingCommandDispatchService();
        var service = CreateService(db, dispatcher);
        var request = new StartGuestSessionRequest(
            TestIds.OrganizationId,
            SeatId,
            DurationMode: SessionDurationModes.Fixed,
            DurationMinutes: 60,
            TariffRuleVersionId: "manual-v1",
            IdempotencyKey: "start-seat-1-20260513-1000");

        var first = await service.StartGuestSessionAsync(TestIds.BranchId, ActorStaffUserId, request, SessionOriginNames.Operator, CancellationToken.None);
        var second = await service.StartGuestSessionAsync(TestIds.BranchId, ActorStaffUserId, request, SessionOriginNames.Operator, CancellationToken.None);

        Assert.True(second.Succeeded);
        Assert.NotNull(first.Response);
        Assert.NotNull(second.Response);
        Assert.Equal(first.Response.Session.SessionId, second.Response.Session.SessionId);
        Assert.Equal(first.Response.DeviceCommands[0].CommandId, second.Response.DeviceCommands[0].CommandId);
        Assert.Single(dispatcher.Calls);
    }

    [Fact]
    public async Task StartGuestSessionAsync_ReusingIdempotencyKeyWithDifferentRequestReturnsConflict()
    {
        await using var db = CreateDbContext();
        await SeedLayoutAsync(db, includeTargetSeat: true);
        var dispatcher = new RecordingCommandDispatchService();
        var service = CreateService(db, dispatcher);
        var firstRequest = new StartGuestSessionRequest(
            TestIds.OrganizationId,
            SeatId,
            DurationMode: SessionDurationModes.Fixed,
            DurationMinutes: 60,
            TariffRuleVersionId: "manual-v1",
            IdempotencyKey: "start-seat-1-20260513-1000");
        var differentRequest = firstRequest with { SeatId = TargetSeatId };

        await service.StartGuestSessionAsync(TestIds.BranchId, ActorStaffUserId, firstRequest, SessionOriginNames.Operator, CancellationToken.None);
        var conflict = await service.StartGuestSessionAsync(TestIds.BranchId, ActorStaffUserId, differentRequest, SessionOriginNames.Operator, CancellationToken.None);

        Assert.True(conflict.Conflict);
        Assert.Null(conflict.Response);
        Assert.Single(dispatcher.Calls);
        Assert.Single(dispatcher.Enqueued);
        Assert.Empty(dispatcher.DispatchCalls);
    }

    [Fact]
    public async Task EndSessionAsync_MovesActiveSessionToEndingAndDispatchesLockCommand()
    {
        await using var db = CreateDbContext();
        await SeedLayoutAsync(db, includeTargetSeat: false);
        var dispatcher = new RecordingCommandDispatchService();
        var service = CreateService(db, dispatcher);
        var start = await service.StartGuestSessionAsync(
            TestIds.BranchId,
            ActorStaffUserId,
        new StartGuestSessionRequest(TestIds.OrganizationId, SeatId, "manual-v1", "start-seat-1", SessionDurationModes.Fixed, 60),
            SessionOriginNames.Operator,
            CancellationToken.None);
        Assert.NotNull(start.Response);
        dispatcher.Clear();

        var result = await service.EndSessionAsync(
            start.Response.Session.SessionId,
            ActorStaffUserId,
            new EndSessionRequest("operator-end", "end-session-1"),
            CancellationToken.None);

        Assert.True(result.Succeeded);
        Assert.NotNull(result.Response);
        Assert.Equal(SessionStateNames.Ending, result.Response.Session.State);

        var session = await db.Sessions.SingleAsync();
        Assert.Equal(SessionStateNames.Ending, session.State);

        var call = Assert.Single(dispatcher.Calls);
        var enqueued = Assert.Single(dispatcher.Enqueued);
        Assert.Empty(dispatcher.DispatchCalls);
        Assert.Equal(call.DeviceId, enqueued.DeviceId);
        Assert.Equal(call.Request.Type, enqueued.Request.Type);
        Assert.Equal(TestIds.DeviceId, call.DeviceId);
        Assert.Equal("lock", call.Request.Type);
        Assert.Equal(session.SessionId.ToString("D"), call.Request.Payload["sessionId"]);
        Assert.Equal("operator-end", call.Request.Payload["reason"]);
    }

    [Fact]
    public async Task EndSessionAsync_WhenSessionAlreadyEnding_ReturnsCurrentEndingStateWithoutDispatchingAgain()
    {
        await using var db = CreateDbContext();
        await SeedLayoutAsync(db, includeTargetSeat: false);
        var dispatcher = new RecordingCommandDispatchService();
        var service = CreateService(db, dispatcher);
        var start = await service.StartGuestSessionAsync(
            TestIds.BranchId,
            ActorStaffUserId,
            new StartGuestSessionRequest(TestIds.OrganizationId, SeatId, "manual-v1", "start-seat-1", SessionDurationModes.Fixed, 60),
            SessionOriginNames.Operator,
            CancellationToken.None);
        Assert.NotNull(start.Response);

        var firstEnd = await service.EndSessionAsync(
            start.Response.Session.SessionId,
            ActorStaffUserId,
            new EndSessionRequest("operator-end", "end-session-1"),
            CancellationToken.None);
        Assert.True(firstEnd.Succeeded);
        dispatcher.Clear();

        var secondEnd = await service.EndSessionAsync(
            start.Response.Session.SessionId,
            ActorStaffUserId,
            new EndSessionRequest("operator-end", "end-session-2"),
            CancellationToken.None);

        Assert.True(secondEnd.Succeeded);
        Assert.NotNull(secondEnd.Response);
        Assert.Equal(SessionStateNames.Ending, secondEnd.Response.Session.State);
        Assert.Empty(secondEnd.Response.DeviceCommands);
        Assert.Empty(dispatcher.Calls);
        Assert.Empty(dispatcher.Enqueued);
        Assert.Empty(dispatcher.DispatchCalls);
    }

    [Fact]
    public async Task TransferSessionAsync_DispatchesLockToOldDeviceAndUnlockToNewDevice()
    {
        await using var db = CreateDbContext();
        await SeedLayoutAsync(db, includeTargetSeat: true);
        var dispatcher = new RecordingCommandDispatchService();
        var service = CreateService(db, dispatcher);
        var start = await service.StartGuestSessionAsync(
            TestIds.BranchId,
            ActorStaffUserId,
        new StartGuestSessionRequest(TestIds.OrganizationId, SeatId, "manual-v1", "start-seat-1", SessionDurationModes.Fixed, 60),
            SessionOriginNames.Operator,
            CancellationToken.None);
        Assert.NotNull(start.Response);
        dispatcher.Clear();

        var result = await service.TransferSessionAsync(
            start.Response.Session.SessionId,
            ActorStaffUserId,
            new TransferSessionRequest(TargetSeatId, "transfer-session-1"),
            CancellationToken.None);

        Assert.True(result.Succeeded);
        Assert.NotNull(result.Response);
        Assert.Equal(TargetSeatId, result.Response.Session.SeatId);
        Assert.Equal(TargetDeviceId, result.Response.Session.DeviceId);
        Assert.Equal(SessionStateNames.Active, result.Response.Session.State);

        var session = await db.Sessions.SingleAsync();
        Assert.Equal(TargetSeatId, session.SeatId);
        Assert.Equal(TargetDeviceId, session.DeviceId);

        Assert.Equal(2, dispatcher.Calls.Count);
        Assert.Equal(2, dispatcher.Enqueued.Count);
        Assert.Empty(dispatcher.DispatchCalls);
        Assert.Equal(TestIds.DeviceId, dispatcher.Calls[0].DeviceId);
        Assert.Equal("lock", dispatcher.Calls[0].Request.Type);
        Assert.Equal(TargetDeviceId, dispatcher.Calls[1].DeviceId);
        Assert.Equal("unlock", dispatcher.Calls[1].Request.Type);
        Assert.Equal(session.SessionId.ToString("D"), dispatcher.Calls[1].Request.Payload["sessionId"]);
        Assert.False(string.IsNullOrWhiteSpace(dispatcher.Calls[1].Request.Payload["sessionLease"]));
    }

    // Аренду открытого счёта подписывают старт, перенос и сердцебиение. Раньше старт и команды
    // брали плоские 15 минут, а сердцебиение окно клуба: клуб с окном 40 минут получал разный срок
    // в зависимости от того, какая команда выдала аренду последней.
    [Fact]
    public async Task OpenTabLeases_FromStartAndTransfer_UseTheBranchGraceWindow()
    {
        await using var db = CreateDbContext();
        await SeedLayoutAsync(db, includeTargetSeat: true);
        (await db.Branches.SingleAsync()).GraceLeaseMinutes = 40;
        await db.SaveChangesAsync();
        var service = CreateService(db, new RecordingCommandDispatchService());

        var start = await service.StartGuestSessionAsync(
            TestIds.BranchId,
            ActorStaffUserId,
            new StartGuestSessionRequest(TestIds.OrganizationId, SeatId, "manual-v1", "start-open", SessionDurationModes.Open),
            SessionOriginNames.Operator,
            CancellationToken.None);
        Assert.Equal(Now.AddMinutes(40), start.Response!.Session.CurrentLease!.ExpiresAtUtc);

        var transfer = await service.TransferSessionAsync(
            start.Response.Session.SessionId,
            ActorStaffUserId,
            new TransferSessionRequest(TargetSeatId, "transfer-open"),
            CancellationToken.None);
        Assert.Equal(Now.AddMinutes(40), transfer.Response!.Session.CurrentLease!.ExpiresAtUtc);
    }

    // Без своей настройки у филиала действует общая из конфигурации, а не зашитые 15 минут.
    [Fact]
    public async Task OpenTabLease_WithoutBranchOverride_UsesTheConfiguredDefault()
    {
        await using var db = CreateDbContext();
        await SeedLayoutAsync(db, includeTargetSeat: false);
        var service = CreateService(db, new RecordingCommandDispatchService(), leaseOptions: new SessionLeaseOptions { LeaseMinutes = 25 });

        var start = await service.StartGuestSessionAsync(
            TestIds.BranchId,
            ActorStaffUserId,
            new StartGuestSessionRequest(TestIds.OrganizationId, SeatId, "manual-v1", "start-open", SessionDurationModes.Open),
            SessionOriginNames.Operator,
            CancellationToken.None);

        Assert.Equal(Now.AddMinutes(25), start.Response!.Session.CurrentLease!.ExpiresAtUtc);
    }

    [Fact]
    public async Task StartGuestSessionAsync_SetsInitialVersionToOne()
    {
        await using var db = CreateDbContext();
        await SeedLayoutAsync(db, includeTargetSeat: false);
        var service = CreateService(db, new RecordingCommandDispatchService());

        var result = await service.StartGuestSessionAsync(
            TestIds.BranchId,
            ActorStaffUserId,
            new StartGuestSessionRequest(TestIds.OrganizationId, SeatId, "manual-v1", "start-seat-1", SessionDurationModes.Fixed, 60),
            SessionOriginNames.Operator,
            CancellationToken.None);

        Assert.True(result.Succeeded);
        Assert.NotNull(result.Response);
        Assert.Equal(1, result.Response.Session.Version);
        var session = await db.Sessions.SingleAsync();
        Assert.Equal(1, session.Version);
    }

    [Fact]
    public async Task ExtendSessionAsync_WithStaleExpectedVersion_ReturnsStaleVersionConflictAndDoesNotMutate()
    {
        await using var db = CreateDbContext();
        await SeedLayoutAsync(db, includeTargetSeat: false);
        var dispatcher = new RecordingCommandDispatchService();
        var service = CreateService(db, dispatcher);
        var start = await service.StartGuestSessionAsync(
            TestIds.BranchId,
            ActorStaffUserId,
            new StartGuestSessionRequest(TestIds.OrganizationId, SeatId, "manual-v1", "start-seat-1", SessionDurationModes.Fixed, 60),
            SessionOriginNames.Operator,
            CancellationToken.None);
        Assert.NotNull(start.Response);
        dispatcher.Clear();

        var result = await service.ExtendSessionAsync(
            start.Response.Session.SessionId,
            ActorStaffUserId,
            new ExtendSessionRequest(30, "manual-v1", "extend-1", ExpectedVersion: 99),
            CancellationToken.None);

        Assert.False(result.Succeeded);
        Assert.True(result.Conflict);
        Assert.Equal("stale_version", result.Code);
        Assert.Equal(1, result.CurrentVersion);
        Assert.Null(result.Response);
        Assert.Empty(dispatcher.Calls);
        var session = await db.Sessions.SingleAsync();
        Assert.Equal(1, session.Version);
        Assert.Equal(SessionStateNames.Active, session.State);
    }

    [Fact]
    public async Task ExtendSessionAsync_WithCurrentExpectedVersion_SucceedsAndBumpsVersion()
    {
        await using var db = CreateDbContext();
        await SeedLayoutAsync(db, includeTargetSeat: false);
        var service = CreateService(db, new RecordingCommandDispatchService());
        var start = await service.StartGuestSessionAsync(
            TestIds.BranchId,
            ActorStaffUserId,
            new StartGuestSessionRequest(TestIds.OrganizationId, SeatId, "manual-v1", "start-seat-1", SessionDurationModes.Fixed, 60),
            SessionOriginNames.Operator,
            CancellationToken.None);
        Assert.NotNull(start.Response);

        var result = await service.ExtendSessionAsync(
            start.Response.Session.SessionId,
            ActorStaffUserId,
            new ExtendSessionRequest(30, "manual-v1", "extend-1", ExpectedVersion: 1),
            CancellationToken.None);

        Assert.True(result.Succeeded);
        Assert.NotNull(result.Response);
        Assert.Equal(2, result.Response.Session.Version);
        var session = await db.Sessions.SingleAsync();
        Assert.Equal(2, session.Version);
    }

    [Fact]
    public async Task ExtendSessionAsync_AfterAnAutoProtectionLock_UnlocksThePcWithTheNewLease()
    {
        // Автозащита заперла ПК по времени, оператор продлил. Lock теперь держится до unlock — сердцебиение
        // само его больше не снимает, — поэтому продление обязано отдать unlock, а не обновление аренды.
        await using var db = CreateDbContext();
        await SeedLayoutAsync(db, includeTargetSeat: false);
        var service = CreateService(db, new RecordingCommandDispatchService());
        var start = await service.StartGuestSessionAsync(
            TestIds.BranchId,
            ActorStaffUserId,
            new StartGuestSessionRequest(TestIds.OrganizationId, SeatId, "manual-v1", "start-seat-1", SessionDurationModes.Fixed, 60),
            SessionOriginNames.Operator,
            CancellationToken.None);
        Assert.NotNull(start.Response);
        (await db.Sessions.SingleAsync()).AutoLockedAtUtc = DateTimeOffset.UtcNow;
        await db.SaveChangesAsync();

        var result = await service.ExtendSessionAsync(
            start.Response.Session.SessionId,
            ActorStaffUserId,
            new ExtendSessionRequest(30, "manual-v1", "extend-1"),
            CancellationToken.None);

        var command = Assert.Single(result.Response!.DeviceCommands);
        Assert.Equal(DeviceCommandTypeNames.Unlock, command.Type);
        Assert.Contains("sessionLease", command.Payload.Keys);
    }

    [Fact]
    public async Task ExtendSessionAsync_WithoutAnAutoProtectionLock_OnlyRefreshesTheLease()
    {
        await using var db = CreateDbContext();
        await SeedLayoutAsync(db, includeTargetSeat: false);
        var service = CreateService(db, new RecordingCommandDispatchService());
        var start = await service.StartGuestSessionAsync(
            TestIds.BranchId,
            ActorStaffUserId,
            new StartGuestSessionRequest(TestIds.OrganizationId, SeatId, "manual-v1", "start-seat-1", SessionDurationModes.Fixed, 60),
            SessionOriginNames.Operator,
            CancellationToken.None);
        Assert.NotNull(start.Response);

        var result = await service.ExtendSessionAsync(
            start.Response.Session.SessionId,
            ActorStaffUserId,
            new ExtendSessionRequest(30, "manual-v1", "extend-1"),
            CancellationToken.None);

        Assert.Equal(DeviceCommandTypeNames.RefreshSessionLease, Assert.Single(result.Response!.DeviceCommands).Type);
    }

    [Fact]
    public async Task StartGuestSessionAsync_PersistsTheBillingModeOnTheSession()
    {
        await using var db = CreateDbContext();
        await SeedLayoutAsync(db, includeTargetSeat: false);
        var service = CreateService(db, new RecordingCommandDispatchService());

        var start = await service.StartGuestSessionAsync(
            TestIds.BranchId,
            ActorStaffUserId,
            new StartGuestSessionRequest(
                TestIds.OrganizationId, SeatId, "manual-v1", "start-seat-1",
                SessionDurationModes.Open, null, Guid.NewGuid(), BillingModeNames.PostpaidDebt),
            SessionOriginNames.Operator,
            CancellationToken.None);

        Assert.NotNull(start.Response);
        var session = await db.Sessions.SingleAsync();
        Assert.Equal(BillingModeNames.PostpaidDebt, session.BillingMode);
    }

    [Fact]
    public async Task ExtendSessionAsync_WithoutBillingMode_InheritsTheSessionModeNotFreeGuest()
    {
        await using var db = CreateDbContext();
        await SeedLayoutAsync(db, includeTargetSeat: false);
        var billing = new FakeSessionBillingService();
        var service = CreateService(db, new RecordingCommandDispatchService(), billing);
        var start = await service.StartGuestSessionAsync(
            TestIds.BranchId,
            ActorStaffUserId,
            new StartGuestSessionRequest(
                TestIds.OrganizationId, SeatId, "manual-v1", "start-seat-1",
                SessionDurationModes.Fixed, 60, Guid.NewGuid(), BillingModeNames.PostpaidDebt),
            SessionOriginNames.Operator,
            CancellationToken.None);
        Assert.NotNull(start.Response);

        // Operator hits the panel's +30 button, which carries no billing mode in the request.
        var result = await service.ExtendSessionAsync(
            start.Response.Session.SessionId,
            ActorStaffUserId,
            new ExtendSessionRequest(30, "manual-v1", "extend-1", ExpectedVersion: 1),
            CancellationToken.None);

        Assert.True(result.Succeeded);
        // The footgun: an empty extend mode must NOT silently degrade a paid session to a free
        // guest top-up — it inherits the mode the session was started with.
        Assert.Equal(BillingModeNames.PostpaidDebt, billing.LastExtendBillingMode);
    }

    [Fact]
    public async Task EndSessionAsync_WithStaleExpectedVersion_ReturnsStaleVersionConflict()
    {
        await using var db = CreateDbContext();
        await SeedLayoutAsync(db, includeTargetSeat: false);
        var dispatcher = new RecordingCommandDispatchService();
        var service = CreateService(db, dispatcher);
        var start = await service.StartGuestSessionAsync(
            TestIds.BranchId,
            ActorStaffUserId,
            new StartGuestSessionRequest(TestIds.OrganizationId, SeatId, "manual-v1", "start-seat-1", SessionDurationModes.Fixed, 60),
            SessionOriginNames.Operator,
            CancellationToken.None);
        Assert.NotNull(start.Response);
        dispatcher.Clear();

        var result = await service.EndSessionAsync(
            start.Response.Session.SessionId,
            ActorStaffUserId,
            new EndSessionRequest("operator-end", "end-1", ExpectedVersion: 99),
            CancellationToken.None);

        Assert.True(result.Conflict);
        Assert.Equal("stale_version", result.Code);
        Assert.Equal(1, result.CurrentVersion);
        Assert.Empty(dispatcher.Calls);
        var session = await db.Sessions.SingleAsync();
        Assert.Equal(SessionStateNames.Active, session.State);
    }

    [Fact]
    public async Task TransferSessionAsync_WithStaleExpectedVersion_ReturnsStaleVersionConflict()
    {
        await using var db = CreateDbContext();
        await SeedLayoutAsync(db, includeTargetSeat: true);
        var dispatcher = new RecordingCommandDispatchService();
        var service = CreateService(db, dispatcher);
        var start = await service.StartGuestSessionAsync(
            TestIds.BranchId,
            ActorStaffUserId,
            new StartGuestSessionRequest(TestIds.OrganizationId, SeatId, "manual-v1", "start-seat-1", SessionDurationModes.Fixed, 60),
            SessionOriginNames.Operator,
            CancellationToken.None);
        Assert.NotNull(start.Response);
        dispatcher.Clear();

        var result = await service.TransferSessionAsync(
            start.Response.Session.SessionId,
            ActorStaffUserId,
            new TransferSessionRequest(TargetSeatId, "transfer-1", ExpectedVersion: 99),
            CancellationToken.None);

        Assert.True(result.Conflict);
        Assert.Equal("stale_version", result.Code);
        Assert.Equal(1, result.CurrentVersion);
        Assert.Empty(dispatcher.Calls);
        var session = await db.Sessions.SingleAsync();
        Assert.Equal(SeatId, session.SeatId);
    }

    [Fact]
    public async Task SessionMutations_BroadcastLifecycleEventsWithPostCommitVersion()
    {
        await using var db = CreateDbContext();
        await SeedLayoutAsync(db, includeTargetSeat: true);
        var notifier = new RecordingSessionLifecycleNotifier();
        var service = CreateService(db, new RecordingCommandDispatchService(), lifecycleNotifier: notifier);

        var start = await service.StartGuestSessionAsync(
            TestIds.BranchId,
            ActorStaffUserId,
            new StartGuestSessionRequest(TestIds.OrganizationId, SeatId, "manual-v1", "start-seat-1", SessionDurationModes.Fixed, 60),
            SessionOriginNames.Operator,
            CancellationToken.None);
        Assert.NotNull(start.Response);
        var sessionId = start.Response.Session.SessionId;

        var started = Assert.Single(notifier.Events);
        Assert.Equal(SessionLifecycleKinds.Started, started.Kind);
        Assert.Equal(SeatId, started.SeatId);
        Assert.Equal(sessionId, started.SessionId);
        Assert.Equal(TestIds.BranchId, started.BranchId);
        Assert.Equal(1, started.Version);

        notifier.Events.Clear();
        await service.ExtendSessionAsync(
            sessionId,
            ActorStaffUserId,
            new ExtendSessionRequest(30, "manual-v1", "extend-1"),
            CancellationToken.None);
        var extended = Assert.Single(notifier.Events);
        Assert.Equal(SessionLifecycleKinds.Extended, extended.Kind);
        Assert.Equal(2, extended.Version);

        notifier.Events.Clear();
        await service.TransferSessionAsync(
            sessionId,
            ActorStaffUserId,
            new TransferSessionRequest(TargetSeatId, "transfer-1"),
            CancellationToken.None);
        var transferred = Assert.Single(notifier.Events);
        Assert.Equal(SessionLifecycleKinds.Transferred, transferred.Kind);
        Assert.Equal(TargetSeatId, transferred.SeatId);
        Assert.Equal(3, transferred.Version);

        notifier.Events.Clear();
        await service.EndSessionAsync(
            sessionId,
            ActorStaffUserId,
            new EndSessionRequest("operator-end", "end-1"),
            CancellationToken.None);
        var ended = Assert.Single(notifier.Events);
        Assert.Equal(SessionLifecycleKinds.Ended, ended.Kind);
        Assert.Equal(4, ended.Version);
    }

    [Fact]
    public async Task StaleMutation_EmitsNoLifecycleEvent()
    {
        await using var db = CreateDbContext();
        await SeedLayoutAsync(db, includeTargetSeat: false);
        var notifier = new RecordingSessionLifecycleNotifier();
        var service = CreateService(db, new RecordingCommandDispatchService(), lifecycleNotifier: notifier);
        var start = await service.StartGuestSessionAsync(
            TestIds.BranchId,
            ActorStaffUserId,
            new StartGuestSessionRequest(TestIds.OrganizationId, SeatId, "manual-v1", "start-seat-1", SessionDurationModes.Fixed, 60),
            SessionOriginNames.Operator,
            CancellationToken.None);
        Assert.NotNull(start.Response);
        notifier.Events.Clear();

        var stale = await service.ExtendSessionAsync(
            start.Response.Session.SessionId,
            ActorStaffUserId,
            new ExtendSessionRequest(30, "manual-v1", "extend-1", ExpectedVersion: 99),
            CancellationToken.None);

        Assert.True(stale.Conflict);
        Assert.Empty(notifier.Events);
    }

    private static PlatformDbContext CreateDbContext()
    {
        var options = new DbContextOptionsBuilder<PlatformDbContext>()
            .UseInMemoryDatabase(Guid.NewGuid().ToString("N"))
            .Options;

        return new PlatformDbContext(options);
    }

    // ── Пауза ────────────────────────────────────────────────────────────────────────────

    // Пауза запирает ПК: пауза, на которой можно продолжать играть, — подарок за счёт клуба.
    [Fact]
    public async Task PauseSessionAsync_StopsTheClockAndLocksThePc()
    {
        await using var db = CreateDbContext();
        await SeedLayoutAsync(db, includeTargetSeat: false);
        var dispatcher = new RecordingCommandDispatchService();
        var clock = new MovableTimeProvider(Now);
        var service = CreateService(db, dispatcher, clock: clock);
        var sessionId = await StartFixedSessionAsync(service);
        dispatcher.Calls.Clear();

        clock.Now = Now.AddMinutes(10);
        var result = await service.PauseSessionAsync(
            sessionId, ActorStaffUserId, new PauseSessionRequest("player stepped out", "pause-1"), CancellationToken.None);

        Assert.True(result.Succeeded);
        var session = await db.Sessions.SingleAsync();
        Assert.Equal(SessionStateNames.Paused, session.State);
        Assert.Equal(Now.AddMinutes(10), session.PausedAtUtc);

        var call = Assert.Single(dispatcher.Calls);
        Assert.Equal("lock", call.Request.Type);
        Assert.Equal("session-pause", call.Request.Payload["reason"]);
        // Пауза только закрывает экран: игры и входы гостя остаются.
        Assert.Equal("true", call.Request.Payload[DeviceCommandPayloadNames.KeepSession]);
    }

    // Ради этого всё и делается: оплаченное время возвращается — конец сессии уезжает ровно на
    // столько, сколько она простояла.
    [Fact]
    public async Task ResumeSessionAsync_GivesBackThePausedMinutesAndUnlocksThePc()
    {
        await using var db = CreateDbContext();
        await SeedLayoutAsync(db, includeTargetSeat: false);
        var dispatcher = new RecordingCommandDispatchService();
        var clock = new MovableTimeProvider(Now);
        var service = CreateService(db, dispatcher, clock: clock);
        var sessionId = await StartFixedSessionAsync(service);
        var endsAtUtc = (await db.Sessions.SingleAsync()).EndsAtUtc;

        clock.Now = Now.AddMinutes(10);
        await service.PauseSessionAsync(sessionId, ActorStaffUserId, new PauseSessionRequest("out", "pause-1"), CancellationToken.None);
        dispatcher.Calls.Clear();

        clock.Now = Now.AddMinutes(25);
        var result = await service.ResumeSessionAsync(
            sessionId, ActorStaffUserId, new ResumeSessionRequest("back", "resume-1"), CancellationToken.None);

        Assert.True(result.Succeeded);
        var session = await db.Sessions.SingleAsync();
        Assert.Equal(SessionStateNames.Active, session.State);
        Assert.Null(session.PausedAtUtc);
        Assert.Equal(900, session.TotalPausedSeconds);
        Assert.Equal(endsAtUtc!.Value.AddMinutes(15), session.EndsAtUtc);

        var call = Assert.Single(dispatcher.Calls);
        Assert.Equal("unlock", call.Request.Type);
        Assert.Equal("session-resume", call.Request.Payload["reason"]);
    }

    // Продление добавляет минуты, а ПК остаётся закрытым: на паузе, под блокировкой администратора и
    // под его блокировкой, поверх которой легла автозащита. Блокировку одной автозащиты продление снимает.
    [Theory]
    [InlineData("pause", null)]
    [InlineData("operator", null)]
    [InlineData("operator-then-time-up", null)]
    [InlineData("time-up", "unlock")]
    [InlineData("unlocked-again", "refresh-session-lease")]
    public async Task ExtendSessionAsync_DoesNotReopenAPcThatIsHeldClosed(string hold, string? expectedCommand)
    {
        await using var db = CreateDbContext();
        await SeedLayoutAsync(db, includeTargetSeat: false);
        var dispatcher = new RecordingCommandDispatchService();
        var service = CreateService(db, dispatcher);
        var sessionId = await StartFixedSessionAsync(service);
        var session = await db.Sessions.SingleAsync();
        if (hold == "pause")
        {
            await service.PauseSessionAsync(sessionId, ActorStaffUserId, new PauseSessionRequest("out", "pause-1"), CancellationToken.None);
        }

        var minute = 0;
        void Command(string type, string payload) => db.DeviceCommands.Add(new DeviceCommandEntity
        {
            CommandId = Guid.NewGuid(),
            DeviceId = session.DeviceId,
            Type = type,
            PayloadJson = payload,
            Status = DeviceCommandStatusNames.Completed,
            CreatedAtUtc = Now.AddMinutes(++minute),
            UpdatedAtUtc = Now.AddMinutes(minute)
        });

        if (hold is "operator" or "operator-then-time-up" or "unlocked-again")
        {
            Command("lock", "{}");
        }

        if (hold is "operator-then-time-up" or "time-up")
        {
            Command("lock", $$"""{"sessionId":"{{sessionId:D}}","reason":"auto-time-up"}""");
            session.AutoLockedAtUtc = Now;
        }

        if (hold == "unlocked-again")
        {
            Command("unlock", "{}");
        }

        await db.SaveChangesAsync();
        dispatcher.Clear();
        var endsAtUtc = session.EndsAtUtc;

        var result = await service.ExtendSessionAsync(
            sessionId, ActorStaffUserId, new ExtendSessionRequest(15, "manual-v1", "extend-held"), CancellationToken.None);

        Assert.True(result.Succeeded, result.Error);
        Assert.Equal(endsAtUtc!.Value.AddMinutes(15), (await db.Sessions.SingleAsync()).EndsAtUtc);
        Assert.Equal(expectedCommand, result.Response!.DeviceCommands.SingleOrDefault()?.Type);
        Assert.Equal(expectedCommand is null ? 0 : 1, dispatcher.Calls.Count);
    }

    [Fact]
    public async Task PauseSessionAsync_ASessionThatIsAlreadyPaused_IsRefused()
    {
        await using var db = CreateDbContext();
        await SeedLayoutAsync(db, includeTargetSeat: false);
        var clock = new MovableTimeProvider(Now);
        var service = CreateService(db, new RecordingCommandDispatchService(), clock: clock);
        var sessionId = await StartFixedSessionAsync(service);
        await service.PauseSessionAsync(sessionId, ActorStaffUserId, new PauseSessionRequest("out", "pause-1"), CancellationToken.None);

        var second = await service.PauseSessionAsync(
            sessionId, ActorStaffUserId, new PauseSessionRequest("out again", "pause-2"), CancellationToken.None);

        Assert.False(second.Succeeded);
        // Карта пола могла не успеть перерисоваться после первой паузы — код должен назвать
        // причину, а не только «данные не приняты».
        Assert.Equal(SessionErrorCodeNames.NotPausable, second.Code);
    }

    [Fact]
    public async Task ResumeSessionAsync_ASessionThatIsNotPaused_IsRefused()
    {
        await using var db = CreateDbContext();
        await SeedLayoutAsync(db, includeTargetSeat: false);
        var service = CreateService(db, new RecordingCommandDispatchService());
        var sessionId = await StartFixedSessionAsync(service);

        var result = await service.ResumeSessionAsync(
            sessionId, ActorStaffUserId, new ResumeSessionRequest("back", "resume-1"), CancellationToken.None);

        Assert.False(result.Succeeded);
        Assert.Equal(SessionErrorCodeNames.NotResumable, result.Code);
    }

    // Второй нажатый "Завершить" после того, как сессию уже полностью закрыли (не "ending", а
    // "ended") — стойка могла не успеть перерисовать карту.
    [Fact]
    public async Task EndSessionAsync_AlreadyEnded_ReturnsNotEndableCode()
    {
        await using var db = CreateDbContext();
        await SeedLayoutAsync(db, includeTargetSeat: false);
        var service = CreateService(db, new RecordingCommandDispatchService());
        var sessionId = await StartFixedSessionAsync(service);
        var session = await db.Sessions.SingleAsync(candidate => candidate.SessionId == sessionId);
        session.State = SessionStateNames.Ended;
        await db.SaveChangesAsync();

        var result = await service.EndSessionAsync(
            sessionId, ActorStaffUserId, new EndSessionRequest("operator-end", "end-again-1"), CancellationToken.None);

        Assert.False(result.Succeeded);
        Assert.Equal(SessionErrorCodeNames.NotEndable, result.Code);
    }

    [Fact]
    public async Task ExtendSessionAsync_AlreadyEnded_ReturnsNotExtendableCode()
    {
        await using var db = CreateDbContext();
        await SeedLayoutAsync(db, includeTargetSeat: false);
        var service = CreateService(db, new RecordingCommandDispatchService());
        var sessionId = await StartFixedSessionAsync(service);
        var session = await db.Sessions.SingleAsync(candidate => candidate.SessionId == sessionId);
        session.State = SessionStateNames.Ended;
        await db.SaveChangesAsync();

        var result = await service.ExtendSessionAsync(
            sessionId, ActorStaffUserId, new ExtendSessionRequest(15, "manual-v1", "extend-1"), CancellationToken.None);

        Assert.False(result.Succeeded);
        Assert.Equal(SessionErrorCodeNames.NotExtendable, result.Code);
    }

    [Fact]
    public async Task TransferSessionAsync_AlreadyEnded_ReturnsNotTransferableCode()
    {
        await using var db = CreateDbContext();
        await SeedLayoutAsync(db, includeTargetSeat: true);
        var service = CreateService(db, new RecordingCommandDispatchService());
        var sessionId = await StartFixedSessionAsync(service);
        var session = await db.Sessions.SingleAsync(candidate => candidate.SessionId == sessionId);
        session.State = SessionStateNames.Ended;
        await db.SaveChangesAsync();

        var result = await service.TransferSessionAsync(
            sessionId, ActorStaffUserId, new TransferSessionRequest(TargetSeatId, "transfer-1"), CancellationToken.None);

        Assert.False(result.Succeeded);
        Assert.Equal(SessionErrorCodeNames.NotTransferable, result.Code);
    }

    // Карта пола показывала место свободным долю секунды назад — сосед успел посадить туда
    // гостя раньше, чем этот перенос дошёл до сервера.
    [Fact]
    public async Task TransferSessionAsync_TargetSeatAlreadyHasSession_ReturnsSeatUnavailableCode()
    {
        await using var db = CreateDbContext();
        await SeedLayoutAsync(db, includeTargetSeat: true);
        var service = CreateService(db, new RecordingCommandDispatchService());
        var sessionId = await StartFixedSessionAsync(service);
        var targetStart = await service.StartGuestSessionAsync(
            TestIds.BranchId,
            ActorStaffUserId,
            new StartGuestSessionRequest(TestIds.OrganizationId, TargetSeatId, "manual-v1", "start-target-1", SessionDurationModes.Fixed, 60),
            SessionOriginNames.Operator,
            CancellationToken.None);
        Assert.True(targetStart.Succeeded);

        var result = await service.TransferSessionAsync(
            sessionId, ActorStaffUserId, new TransferSessionRequest(TargetSeatId, "transfer-2"), CancellationToken.None);

        Assert.False(result.Succeeded);
        Assert.Equal("seat_unavailable", result.Code);
    }

    // Повторный запрос с тем же ключом не ставит вторую паузу и не двигает время ещё раз.
    [Fact]
    public async Task PauseSessionAsync_ReplayedWithTheSameKey_ChangesNothingTwice()
    {
        await using var db = CreateDbContext();
        await SeedLayoutAsync(db, includeTargetSeat: false);
        var clock = new MovableTimeProvider(Now);
        var service = CreateService(db, new RecordingCommandDispatchService(), clock: clock);
        var sessionId = await StartFixedSessionAsync(service);

        clock.Now = Now.AddMinutes(10);
        var first = await service.PauseSessionAsync(sessionId, ActorStaffUserId, new PauseSessionRequest("out", "pause-1"), CancellationToken.None);
        clock.Now = Now.AddMinutes(12);
        var replay = await service.PauseSessionAsync(sessionId, ActorStaffUserId, new PauseSessionRequest("out", "pause-1"), CancellationToken.None);

        Assert.True(first.Succeeded);
        Assert.True(replay.Succeeded);
        var session = await db.Sessions.SingleAsync();
        Assert.Equal(Now.AddMinutes(10), session.PausedAtUtc);
    }

    // «+30 мин» на открытом счёте ставил ему конец «сейчас + 30» и стирал всё набежавшее.
    [Fact]
    public async Task ExtendSessionAsync_OnAnOpenTab_IsRefusedAndKeepsTheTab()
    {
        await using var db = CreateDbContext();
        await SeedLayoutAsync(db, includeTargetSeat: false);
        var service = CreateService(db, new RecordingCommandDispatchService());
        var sessionId = await StartFixedSessionAsync(service);
        var tab = await db.Sessions.SingleAsync();
        tab.EndsAtUtc = null;
        await db.SaveChangesAsync();

        var result = await service.ExtendSessionAsync(
            sessionId, ActorStaffUserId, new ExtendSessionRequest(30, "manual-v2", "extend-open"), CancellationToken.None);

        Assert.False(result.Succeeded);
        Assert.Equal(SessionErrorCodeNames.NotExtendable, result.Code);
        var session = await db.Sessions.SingleAsync();
        Assert.Null(session.EndsAtUtc);
        Assert.Equal("manual-v1", session.TariffRuleVersionId);
    }

    private static async Task<Guid> StartFixedSessionAsync(EfSessionCommandService service)
    {
        var result = await service.StartGuestSessionAsync(
            TestIds.BranchId,
            ActorStaffUserId,
            new StartGuestSessionRequest(
                TestIds.OrganizationId,
                SeatId,
                DurationMode: SessionDurationModes.Fixed,
                DurationMinutes: 60,
                TariffRuleVersionId: "manual-v1",
                IdempotencyKey: $"start-{Guid.NewGuid():N}"),
            SessionOriginNames.Operator,
            CancellationToken.None);

        Assert.True(result.Succeeded);
        return result.Response!.Session.SessionId;
    }

    private static EfSessionCommandService CreateService(
        PlatformDbContext db,
        RecordingCommandDispatchService dispatcher,
        FakeSessionBillingService? billing = null,
        RecordingSessionLifecycleNotifier? lifecycleNotifier = null,
        TimeProvider? clock = null,
        SessionLeaseOptions? leaseOptions = null)
    {
        var leaseSigner = new FakeSessionLeaseSigner();
        var options = Options.Create(leaseOptions ?? new SessionLeaseOptions());
        var timeProvider = clock ?? new FixedTimeProvider(Now);
        var billingService = billing ?? new FakeSessionBillingService();
        var notifier = lifecycleNotifier ?? new RecordingSessionLifecycleNotifier();
        return new EfSessionCommandService(
            db,
            dispatcher,
            leaseSigner,
            timeProvider,
            billingService,
            notifier,
            new EfSessionStartWorkflow(db, dispatcher, leaseSigner, timeProvider, billingService, notifier,
                new EfPlanLimitGuard(db), options),
            leaseOptions: options);
    }

    private static async Task SeedLayoutAsync(PlatformDbContext db, bool includeTargetSeat)
    {
        db.Organizations.Add(new OrganizationEntity
        {
            OrganizationId = TestIds.OrganizationId,
            Name = "Demo Org",
            CreatedAtUtc = Now
        });
        db.Branches.Add(new BranchEntity
        {
            BranchId = TestIds.BranchId,
            OrganizationId = TestIds.OrganizationId,
            Name = "Demo Branch",
            CreatedAtUtc = Now
        });
        db.Zones.Add(new ZoneEntity
        {
            ZoneId = ZoneId,
            OrganizationId = TestIds.OrganizationId,
            BranchId = TestIds.BranchId,
            Name = "Main Hall",
            SortOrder = 1,
            CreatedAtUtc = Now
        });
        db.Seats.Add(new SeatEntity
        {
            SeatId = SeatId,
            OrganizationId = TestIds.OrganizationId,
            BranchId = TestIds.BranchId,
            ZoneId = ZoneId,
            Name = "PC-001",
            SortOrder = 1,
            CreatedAtUtc = Now
        });
        db.Devices.Add(new DeviceEntity
        {
            DeviceId = TestIds.DeviceId,
            OrganizationId = TestIds.OrganizationId,
            BranchId = TestIds.BranchId,
            MachineName = "PC-001",
            AgentVersion = "0.1.0",
            ShellVersion = "0.1.0",
            EnrolledAtUtc = Now,
            IsOnline = true,
            IsLocked = true
        });
        db.DeviceSeatAssignments.Add(new DeviceSeatAssignmentEntity
        {
            DeviceSeatAssignmentId = Guid.NewGuid(),
            OrganizationId = TestIds.OrganizationId,
            BranchId = TestIds.BranchId,
            SeatId = SeatId,
            DeviceId = TestIds.DeviceId,
            AttachedAtUtc = Now
        });

        if (includeTargetSeat)
        {
            db.Seats.Add(new SeatEntity
            {
                SeatId = TargetSeatId,
                OrganizationId = TestIds.OrganizationId,
                BranchId = TestIds.BranchId,
                ZoneId = ZoneId,
                Name = "PC-002",
                SortOrder = 2,
                CreatedAtUtc = Now
            });
            db.Devices.Add(new DeviceEntity
            {
                DeviceId = TargetDeviceId,
                OrganizationId = TestIds.OrganizationId,
                BranchId = TestIds.BranchId,
                MachineName = "PC-002",
                AgentVersion = "0.1.0",
                ShellVersion = "0.1.0",
                EnrolledAtUtc = Now,
                IsOnline = true,
                IsLocked = true
            });
            db.DeviceSeatAssignments.Add(new DeviceSeatAssignmentEntity
            {
                DeviceSeatAssignmentId = Guid.NewGuid(),
                OrganizationId = TestIds.OrganizationId,
                BranchId = TestIds.BranchId,
                SeatId = TargetSeatId,
                DeviceId = TargetDeviceId,
                AttachedAtUtc = Now
            });
        }

        await db.SaveChangesAsync();
    }

    private sealed class RecordingCommandDispatchService : IDeviceCommandDispatchService
    {
        public List<(Guid DeviceId, CreateDeviceCommandRequest Request)> DispatchCalls { get; } = [];

        public List<(Guid DeviceId, CreateDeviceCommandRequest Request)> Enqueued { get; } = [];

        public List<(Guid DeviceId, CreateDeviceCommandRequest Request)> Calls { get; } = [];

        public Task<DeviceCommandDto> EnqueueAsync(
            Guid deviceId,
            CreateDeviceCommandRequest request,
            CancellationToken cancellationToken)
        {
            Enqueued.Add((deviceId, request));

            return Task.FromResult(new DeviceCommandDto(
                CommandId: Guid.NewGuid(),
                Type: request.Type,
                CreatedAtUtc: Now,
                Payload: request.Payload));
        }

        public Task NotifyAsync(
            Guid deviceId,
            DeviceCommandDto command,
            CancellationToken cancellationToken)
        {
            Calls.Add((deviceId, new CreateDeviceCommandRequest(command.Type, command.Payload)));

            return Task.CompletedTask;
        }

        public void Clear()
        {
            DispatchCalls.Clear();
            Enqueued.Clear();
            Calls.Clear();
        }

        public Task<DeviceCommandDto> DispatchAsync(
            Guid deviceId,
            CreateDeviceCommandRequest request,
            CancellationToken cancellationToken)
        {
            DispatchCalls.Add((deviceId, request));
            Calls.Add((deviceId, request));

            return Task.FromResult(new DeviceCommandDto(
                CommandId: Guid.NewGuid(),
                Type: request.Type,
                CreatedAtUtc: Now,
                Payload: request.Payload));
        }
    }

    private sealed class FakeSessionLeaseSigner : ISessionLeaseSigner
    {
        public SessionLeaseDto Sign(
            Guid SessionId,
            Guid OrganizationId,
            Guid BranchId,
            Guid SeatId,
            Guid DeviceId,
            string State,
            int Sequence,
            DateTimeOffset IssuedAtUtc,
            DateTimeOffset ExpiresAtUtc)
        {
            return new SessionLeaseDto(
                SessionId,
                OrganizationId,
                BranchId,
                SeatId,
                DeviceId,
                State,
                Sequence,
                IssuedAtUtc,
                ExpiresAtUtc,
                SessionLeaseSigning.Algorithm,
                $"fake-signature-{Sequence}");
        }
    }

    private sealed class FixedTimeProvider(DateTimeOffset now) : TimeProvider
    {
        public override DateTimeOffset GetUtcNow()
        {
            return now;
        }
    }

    /// <summary>Часы, которые можно подвинуть: пауза измеряется временем, а не намерением.</summary>
    private sealed class MovableTimeProvider(DateTimeOffset now) : TimeProvider
    {
        public DateTimeOffset Now { get; set; } = now;

        public override DateTimeOffset GetUtcNow() => Now;
    }
}
