using System.Net;
using System.Net.Http.Json;
using AFK4.Platform.Api.Audit;
using AFK4.Platform.Api.Data;
using AFK4.Platform.Api.Identity;
using AFK4.Platform.Api.Reports;
using AFK4.Shared.Contracts.Billing;
using AFK4.Shared.Contracts.Sessions;
using AFK4.Shared.Contracts.Shifts;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;

namespace AFK4.Platform.Api.Tests;

public sealed class SessionEndpointTests
{
    private static readonly Guid SeatId = Guid.Parse("11111111-1111-4111-8111-111111111111");
    private static readonly Guid TargetSeatId = Guid.Parse("22222222-2222-4222-8222-222222222222");
    private static readonly Guid TargetDeviceId = Guid.Parse("33333333-3333-4333-8333-333333333333");
    private static readonly Guid ZoneId = Guid.Parse("44444444-4444-4444-8444-444444444444");
    private static readonly DateTimeOffset Now = DateTimeOffset.Parse("2026-05-13T10:00:00Z");

    [Fact]
    public async Task StartSession_WithoutStaffToken_ReturnsUnauthorized()
    {
        await using var factory = new PlatformApiFactory();
        using var client = factory.CreateClient();

        var response = await client.PostAsJsonAsync(
            $"/api/organizations/{TestIds.OrganizationId:D}/branches/{TestIds.BranchId:D}/sessions/start",
            new StartGuestSessionRequest(TestIds.OrganizationId, SeatId, "manual-v1", "start-seat-1", SessionDurationModes.Fixed, 60));

        Assert.Equal(HttpStatusCode.Unauthorized, response.StatusCode);
    }

    [Fact]
    public async Task StartSession_WithCashierPermission_StartsGuestSessionAndWritesAudit()
    {
        await using var factory = new PlatformApiFactory();
        using var client = factory.CreateClient();
        await StaffAuthTestHelper.AuthorizeAsAsync(factory, client, OrganizationRoleNames.Operator);
        await SeedLayoutAsync(factory, includeTargetSeat: false);

        var response = await client.PostAsJsonAsync(
            $"/api/organizations/{TestIds.OrganizationId:D}/branches/{TestIds.BranchId:D}/sessions/start",
            new StartGuestSessionRequest(TestIds.OrganizationId, SeatId, "manual-v1", "start-seat-1", SessionDurationModes.Fixed, 60));
        var body = await response.Content.ReadFromJsonAsync<SessionCommandResponse>();

        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        Assert.NotNull(body);
        Assert.Equal(SessionStateNames.Active, body.Session.State);
        Assert.Equal(SeatId, body.Session.SeatId);
        Assert.Single(body.DeviceCommands);
        Assert.Equal("unlock", body.DeviceCommands[0].Type);

        await using var scope = factory.Services.CreateAsyncScope();
        var dbContext = scope.ServiceProvider.GetRequiredService<PlatformDbContext>();
        var audit = await dbContext.AuditRecords.SingleAsync();
        Assert.Equal(AuditActionNames.StartSession, audit.Action);
        Assert.Equal(AuditOutcome.Succeeded, audit.Outcome);
        Assert.Equal(body.Session.SessionId.ToString("D"), audit.TargetId);

        // Откуда взялась сессия, решает маршрут, а не запрос: иначе приложение назвалось бы стойкой.
        var session = await dbContext.Sessions.SingleAsync(row => row.SessionId == body.Session.SessionId);
        Assert.Equal(SessionOriginNames.Operator, session.Origin);
    }

    // Пауза и снятие ходят парой: ПК запирается и отпирается, а журнал знает обе.
    [Fact]
    public async Task PauseAndResumeSession_LockThenUnlockThePcAndWriteBothToTheJournal()
    {
        await using var factory = new PlatformApiFactory();
        using var client = factory.CreateClient();
        await StaffAuthTestHelper.AuthorizeAsAsync(factory, client, OrganizationRoleNames.Operator);
        await SeedLayoutAsync(factory, includeTargetSeat: false);
        var sessionId = (await StartSessionAsync(client)).Session.SessionId;

        var paused = await client.PostAsJsonAsync(
            $"/api/organizations/{TestIds.OrganizationId:D}/sessions/{sessionId:D}/pause",
            new PauseSessionRequest("Отошёл покурить", "pause-1"));
        var pausedBody = await paused.Content.ReadFromJsonAsync<SessionCommandResponse>();

        Assert.Equal(HttpStatusCode.OK, paused.StatusCode);
        Assert.Equal(SessionStateNames.Paused, pausedBody!.Session.State);
        Assert.Equal("lock", Assert.Single(pausedBody.DeviceCommands).Type);

        var resumed = await client.PostAsJsonAsync(
            $"/api/organizations/{TestIds.OrganizationId:D}/sessions/{sessionId:D}/resume",
            new ResumeSessionRequest("Вернулся", "resume-1"));
        var resumedBody = await resumed.Content.ReadFromJsonAsync<SessionCommandResponse>();

        Assert.Equal(HttpStatusCode.OK, resumed.StatusCode);
        Assert.Equal(SessionStateNames.Active, resumedBody!.Session.State);
        Assert.Equal("unlock", Assert.Single(resumedBody.DeviceCommands).Type);

        await using var scope = factory.Services.CreateAsyncScope();
        var dbContext = scope.ServiceProvider.GetRequiredService<PlatformDbContext>();
        Assert.Single(dbContext.AuditRecords.Where(record => record.Action == AuditActionNames.PauseSession));
        Assert.Single(dbContext.AuditRecords.Where(record => record.Action == AuditActionNames.ResumeSession));
    }

    // Пауза правит время сессии, то есть деньги: у техника такого права нет, и отказ остаётся
    // в журнале.
    [Fact]
    public async Task PauseSession_WithTechnicianRole_ReturnsForbiddenAndWritesDeniedAudit()
    {
        await using var factory = new PlatformApiFactory();
        using var client = factory.CreateClient();
        await StaffAuthTestHelper.AuthorizeAsAsync(factory, client, OrganizationRoleNames.Technician);
        await SeedLayoutAsync(factory, includeTargetSeat: false);
        var sessionId = await SeedActiveSessionAsync(factory);

        var response = await client.PostAsJsonAsync(
            $"/api/organizations/{TestIds.OrganizationId:D}/sessions/{sessionId:D}/pause",
            new PauseSessionRequest("Нет прав", "pause-forbidden"));

        Assert.Equal(HttpStatusCode.Forbidden, response.StatusCode);

        await using var scope = factory.Services.CreateAsyncScope();
        var dbContext = scope.ServiceProvider.GetRequiredService<PlatformDbContext>();
        var audit = await dbContext.AuditRecords.SingleAsync(record => record.Action == AuditActionNames.PauseSession);
        Assert.Equal(AuditOutcome.Denied, audit.Outcome);
    }

    // Anti-fraud §5.4: an explicit comp routes to a first-class session.comp audit carrying its
    // reason and its assessed value, so the owner summary / Review screen surface it in money terms.
    [Fact]
    public async Task StartSession_AsComp_WritesSessionCompAuditWithReasonAndValue()
    {
        await using var factory = new PlatformApiFactory(useRealSessionBilling: true);
        using var client = factory.CreateClient();
        await StaffAuthTestHelper.AuthorizeAsAsync(factory, client, OrganizationRoleNames.Operator);
        await SeedLayoutAsync(factory, includeTargetSeat: false);
        var tariffVersion = await SeedBillingAsync(factory, Guid.Parse("bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb"));

        var response = await client.PostAsJsonAsync(
            $"/api/organizations/{TestIds.OrganizationId:D}/branches/{TestIds.BranchId:D}/sessions/start",
            new StartGuestSessionRequest(
                TestIds.OrganizationId,
                SeatId,
                TariffRuleVersionId: "guest",
                IdempotencyKey: "start-comp-endpoint",
                DurationMode: SessionDurationModes.Fixed,
                DurationMinutes: 60,
                TariffVersionId: tariffVersion.TariffVersionId,
                IsComp: true,
                CompReason: "birthday gift for loyal guest"));
        var body = await response.Content.ReadFromJsonAsync<SessionCommandResponse>();

        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        Assert.NotNull(body);
        Assert.Equal(3000, body.CompValueMinorUnits); // 60 min × 50/min

        await using var scope = factory.Services.CreateAsyncScope();
        var dbContext = scope.ServiceProvider.GetRequiredService<PlatformDbContext>();
        var audit = await dbContext.AuditRecords.SingleAsync();
        Assert.Equal(AuditActionNames.SessionComp, audit.Action);
        Assert.Equal(AuditOutcome.Succeeded, audit.Outcome);
        Assert.Equal(body.Session.SessionId.ToString("D"), audit.TargetId);
        Assert.Contains("birthday gift", audit.DetailsJson);
        Assert.Equal(3000, audit.AmountMinorUnits);
    }

    [Fact]
    public async Task StartSession_WithRealPrepaidBilling_AppendsGameplayCharge()
    {
        await using var factory = new PlatformApiFactory(useRealSessionBilling: true);
        using var client = factory.CreateClient();
        await StaffAuthTestHelper.AuthorizeAsAsync(factory, client, OrganizationRoleNames.Operator);
        await SeedLayoutAsync(factory, includeTargetSeat: false);
        var playerAccountId = Guid.Parse("bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb");
        var tariffVersion = await SeedBillingAsync(factory, playerAccountId);
        await SeedOpenShiftAsync(factory);

        var response = await client.PostAsJsonAsync(
            $"/api/organizations/{TestIds.OrganizationId:D}/branches/{TestIds.BranchId:D}/sessions/start",
            new StartGuestSessionRequest(
                TestIds.OrganizationId,
                SeatId,
                DurationMode: SessionDurationModes.Fixed,
                DurationMinutes: 60,
                TariffRuleVersionId: "ignored-manual-v1",
                IdempotencyKey: "start-real-prepaid-001",
                PlayerAccountId: playerAccountId,
                BillingMode: BillingModeNames.PrepaidWallet,
                TariffVersionId: tariffVersion.TariffVersionId,
                PlayerPackageId: null));
        var body = await response.Content.ReadFromJsonAsync<SessionCommandResponse>();

        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        Assert.NotNull(body);

        await using var scope = factory.Services.CreateAsyncScope();
        var dbContext = scope.ServiceProvider.GetRequiredService<PlatformDbContext>();
        Assert.Contains(dbContext.LedgerEntries, entry =>
            entry.EntryType == LedgerEntryTypeNames.GameplayCharge &&
            entry.AccountType == LedgerAccountTypeNames.Wallet &&
            entry.AmountMinorUnits < 0 &&
            entry.SessionId == body.Session.SessionId);
    }

    // Решение владельца 30.09.2026: гость платит наличными у стойки. Старт берёт деньги в кассу смены,
    // а цена продления называется до нажатия — по маршруту, которым пользуется Панель.
    [Fact]
    public async Task StartSession_GuestPaysCash_TakesTheMoneyIntoTheShiftAndQuotesTheExtension()
    {
        await using var factory = new PlatformApiFactory(useRealSessionBilling: true);
        using var client = factory.CreateClient();
        await StaffAuthTestHelper.AuthorizeAsAsync(factory, client, OrganizationRoleNames.Operator);
        await SeedLayoutAsync(factory, includeTargetSeat: false);
        var tariffVersion = await SeedBillingAsync(factory, Guid.Parse("bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb"));
        await SeedOpenShiftAsync(factory);

        var response = await client.PostAsJsonAsync(
            $"/api/organizations/{TestIds.OrganizationId:D}/branches/{TestIds.BranchId:D}/sessions/start",
            new StartGuestSessionRequest(
                TestIds.OrganizationId,
                SeatId,
                TariffRuleVersionId: tariffVersion.TariffVersionId.ToString("D"),
                IdempotencyKey: "start-guest-cash-001",
                DurationMode: SessionDurationModes.Fixed,
                DurationMinutes: 60,
                BillingMode: BillingModeNames.PrepaidCash,
                TariffVersionId: tariffVersion.TariffVersionId,
                ExpectedChargeMinorUnits: 3000));
        var started = await response.Content.ReadFromJsonAsync<SessionCommandResponse>();

        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        Assert.NotNull(started);
        await using (var scope = factory.Services.CreateAsyncScope())
        {
            var dbContext = scope.ServiceProvider.GetRequiredService<PlatformDbContext>();
            var payment = Assert.Single(dbContext.Payments);
            Assert.Equal(3000, payment.AmountMinorUnits);
            Assert.Equal("cash", payment.PaymentMethod);
            Assert.Equal(started.Session.SessionId, payment.SessionId);
        }

        var quote = await client.GetAsync(
            $"/api/organizations/{TestIds.OrganizationId:D}/sessions/{started.Session.SessionId:D}/extend/quote?additionalMinutes=15");
        var quoted = await quote.Content.ReadFromJsonAsync<SessionExtendQuoteResponse>();

        Assert.Equal(HttpStatusCode.OK, quote.StatusCode);
        Assert.Equal(750, quoted!.Charge.MinorUnits);
    }

    // «Завершить без оплаты» отпускало гостя одним нажатием: ни причины, ни суммы.
    [Theory]
    [InlineData(false)]
    // Списали, когда смена уже закрыта: сумма достаётся следующей смене, а не пропадает из отчётов.
    [InlineData(true)]
    public async Task EndSession_WithAnUnpaidOpenTab_NeedsAReasonAndWritesTheAmountToAuditAndShiftReport(bool betweenShifts)
    {
        await using var factory = new PlatformApiFactory(useRealSessionBilling: true);
        using var client = factory.CreateClient();
        await StaffAuthTestHelper.AuthorizeAsAsync(factory, client, OrganizationRoleNames.BranchManager);
        await SeedLayoutAsync(factory, includeTargetSeat: false);
        var tariffVersion = await SeedBillingAsync(factory, Guid.Parse("bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb"));
        await SeedOpenShiftAsync(factory);
        var sessionId = await SeedActiveSessionAsync(factory);
        await using (var scope = factory.Services.CreateAsyncScope())
        {
            var dbContext = scope.ServiceProvider.GetRequiredService<PlatformDbContext>();
            var session = await dbContext.Sessions.SingleAsync();
            session.TariffRuleVersionId = tariffVersion.TariffVersionId.ToString("D");
            session.StartedAtUtc = DateTimeOffset.UtcNow.AddMinutes(-60);
            session.EndsAtUtc = null;
            if (betweenShifts)
            {
                var closed = await dbContext.Shifts.SingleAsync();
                closed.State = ShiftStateNames.Closed;
                closed.OpenedAtUtc = DateTimeOffset.UtcNow.AddHours(-2);
                closed.ClosedAtUtc = DateTimeOffset.UtcNow.AddMinutes(-1);
            }

            await dbContext.SaveChangesAsync();
        }

        var url = $"/api/organizations/{TestIds.OrganizationId:D}/sessions/{sessionId:D}/end";
        var refused = await client.PostAsJsonAsync(url, new EndSessionRequest("operator", "end-unpaid-1"));
        Assert.Equal(HttpStatusCode.BadRequest, refused.StatusCode);
        Assert.Contains("\"code\":\"unpaid_reason_required\"", await refused.Content.ReadAsStringAsync());

        var ended = await client.PostAsJsonAsync(url, new EndSessionRequest("operator", "end-unpaid-2", UnpaidReason: "гость ушёл"));
        Assert.Equal(HttpStatusCode.OK, ended.StatusCode);
        // Повтор после обрыва не списывает долг в журнал второй раз.
        await client.PostAsJsonAsync(url, new EndSessionRequest("operator", "end-unpaid-2", UnpaidReason: "гость ушёл"));

        await using (var scope = factory.Services.CreateAsyncScope())
        {
            var dbContext = scope.ServiceProvider.GetRequiredService<PlatformDbContext>();
            var audits = await dbContext.AuditRecords.Where(record => record.Action == AuditActionNames.EndSession && record.AmountMinorUnits != null).ToListAsync();
            var audit = Assert.Single(audits);
            Assert.True(audit.AmountMinorUnits >= 3000);
            Assert.Contains("UnpaidReason", audit.DetailsJson);
            var shift = await dbContext.Shifts.SingleAsync();
            if (betweenShifts)
            {
                var next = (ShiftEntity)dbContext.Entry(shift).CurrentValues.ToObject();
                next.ShiftId = Guid.NewGuid();
                next.State = ShiftStateNames.Open;
                next.OpenedAtUtc = DateTimeOffset.UtcNow;
                next.ClosedAtUtc = null;
                dbContext.Shifts.Add(next);
                await dbContext.SaveChangesAsync();
                shift = next;
            }
            var reports = scope.ServiceProvider.GetRequiredService<IReportService>();
            var revenue = await reports.GetShiftRevenueAsync(TestIds.OrganizationId, TestIds.BranchId, shift.ShiftId, CancellationToken.None);
            Assert.Equal(audit.AmountMinorUnits, revenue!.Unpaid!.MinorUnits);
        }
    }

    [Fact]
    public async Task StartSession_GuestPaysCashWithoutAnOpenShift_AnswersWithTheMachineCode()
    {
        await using var factory = new PlatformApiFactory(useRealSessionBilling: true);
        using var client = factory.CreateClient();
        await StaffAuthTestHelper.AuthorizeAsAsync(factory, client, OrganizationRoleNames.Operator);
        await SeedLayoutAsync(factory, includeTargetSeat: false);
        var tariffVersion = await SeedBillingAsync(factory, Guid.Parse("bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb"));

        var response = await client.PostAsJsonAsync(
            $"/api/organizations/{TestIds.OrganizationId:D}/branches/{TestIds.BranchId:D}/sessions/start",
            new StartGuestSessionRequest(
                TestIds.OrganizationId,
                SeatId,
                TariffRuleVersionId: tariffVersion.TariffVersionId.ToString("D"),
                IdempotencyKey: "start-guest-cash-noshift",
                DurationMode: SessionDurationModes.Fixed,
                DurationMinutes: 60,
                BillingMode: BillingModeNames.PrepaidCash,
                TariffVersionId: tariffVersion.TariffVersionId));
        var body = await response.Content.ReadAsStringAsync();

        Assert.Equal(HttpStatusCode.BadRequest, response.StatusCode);
        Assert.Contains("\"code\":\"open_shift_required\"", body);
    }

    [Fact]
    public async Task StartSession_WithTechnicianRole_ReturnsForbiddenAndWritesDeniedAudit()
    {
        await using var factory = new PlatformApiFactory();
        using var client = factory.CreateClient();
        await StaffAuthTestHelper.AuthorizeAsAsync(factory, client, OrganizationRoleNames.Technician);

        var response = await client.PostAsJsonAsync(
            $"/api/organizations/{TestIds.OrganizationId:D}/branches/{TestIds.BranchId:D}/sessions/start",
            new StartGuestSessionRequest(TestIds.OrganizationId, SeatId, "manual-v1", "start-seat-1", SessionDurationModes.Fixed, 60));

        Assert.Equal(HttpStatusCode.Forbidden, response.StatusCode);

        await using var scope = factory.Services.CreateAsyncScope();
        var dbContext = scope.ServiceProvider.GetRequiredService<PlatformDbContext>();
        var audit = await dbContext.AuditRecords.SingleAsync();
        Assert.Equal(AuditActionNames.StartSession, audit.Action);
        Assert.Equal(AuditOutcome.Denied, audit.Outcome);
    }

    [Fact]
    public async Task StartSession_DuplicateIdempotencyKeyWithSameRequestReturnsSameSessionAndCommand()
    {
        await using var factory = new PlatformApiFactory();
        using var client = factory.CreateClient();
        await StaffAuthTestHelper.AuthorizeAsAsync(factory, client, OrganizationRoleNames.Operator);
        await SeedLayoutAsync(factory, includeTargetSeat: false);
        var request = new StartGuestSessionRequest(TestIds.OrganizationId, SeatId, "manual-v1", "start-seat-1", SessionDurationModes.Fixed, 60);

        var firstResponse = await client.PostAsJsonAsync($"/api/organizations/{TestIds.OrganizationId:D}/branches/{TestIds.BranchId:D}/sessions/start", request);
        var secondResponse = await client.PostAsJsonAsync($"/api/organizations/{TestIds.OrganizationId:D}/branches/{TestIds.BranchId:D}/sessions/start", request);
        var first = await firstResponse.Content.ReadFromJsonAsync<SessionCommandResponse>();
        var second = await secondResponse.Content.ReadFromJsonAsync<SessionCommandResponse>();

        Assert.Equal(HttpStatusCode.OK, firstResponse.StatusCode);
        Assert.Equal(HttpStatusCode.OK, secondResponse.StatusCode);
        Assert.NotNull(first);
        Assert.NotNull(second);
        Assert.Equal(first.Session.SessionId, second.Session.SessionId);
        Assert.Equal(first.DeviceCommands[0].CommandId, second.DeviceCommands[0].CommandId);
    }

    [Fact]
    public async Task StartSession_ReusingIdempotencyKeyWithDifferentSeatReturnsConflict()
    {
        await using var factory = new PlatformApiFactory();
        using var client = factory.CreateClient();
        await StaffAuthTestHelper.AuthorizeAsAsync(factory, client, OrganizationRoleNames.Operator);
        await SeedLayoutAsync(factory, includeTargetSeat: true);

        var firstResponse = await client.PostAsJsonAsync(
            $"/api/organizations/{TestIds.OrganizationId:D}/branches/{TestIds.BranchId:D}/sessions/start",
            new StartGuestSessionRequest(TestIds.OrganizationId, SeatId, "manual-v1", "start-seat-1", SessionDurationModes.Fixed, 60));
        var conflict = await client.PostAsJsonAsync(
            $"/api/organizations/{TestIds.OrganizationId:D}/branches/{TestIds.BranchId:D}/sessions/start",
            new StartGuestSessionRequest(TestIds.OrganizationId, TargetSeatId, "manual-v1", "start-seat-1", SessionDurationModes.Fixed, 60));

        Assert.Equal(HttpStatusCode.OK, firstResponse.StatusCode);
        Assert.Equal(HttpStatusCode.Conflict, conflict.StatusCode);
    }

    [Fact]
    public async Task ExtendSession_WithCashierPermission_ReturnsRefreshedLeaseCommand()
    {
        await using var factory = new PlatformApiFactory();
        using var client = factory.CreateClient();
        await StaffAuthTestHelper.AuthorizeAsAsync(factory, client, OrganizationRoleNames.Operator);
        await SeedLayoutAsync(factory, includeTargetSeat: false);
        var started = await StartSessionAsync(client);

        var response = await client.PostAsJsonAsync(
            $"/api/organizations/{TestIds.OrganizationId:D}/sessions/{started.Session.SessionId:D}/extend",
            new ExtendSessionRequest(AdditionalMinutes: 30, TariffRuleVersionId: "manual-v2", IdempotencyKey: "extend-session-1"));
        var body = await response.Content.ReadFromJsonAsync<SessionCommandResponse>();

        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        Assert.NotNull(body);
        Assert.Equal("manual-v2", body.Session.TariffRuleVersionId);
        Assert.Single(body.DeviceCommands);
        Assert.Equal("refresh-session-lease", body.DeviceCommands[0].Type);
    }

    [Fact]
    public async Task TransferSession_WithCashierPermission_ReturnsTransferredSession()
    {
        await using var factory = new PlatformApiFactory();
        using var client = factory.CreateClient();
        await StaffAuthTestHelper.AuthorizeAsAsync(factory, client, OrganizationRoleNames.Operator);
        await SeedLayoutAsync(factory, includeTargetSeat: true);
        var started = await StartSessionAsync(client);

        var response = await client.PostAsJsonAsync(
            $"/api/organizations/{TestIds.OrganizationId:D}/sessions/{started.Session.SessionId:D}/transfer",
            new TransferSessionRequest(TargetSeatId, "transfer-session-1"));
        var body = await response.Content.ReadFromJsonAsync<SessionCommandResponse>();

        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        Assert.NotNull(body);
        Assert.Equal(TargetSeatId, body.Session.SeatId);
        Assert.Equal(TargetDeviceId, body.Session.DeviceId);
        Assert.Equal(2, body.DeviceCommands.Count);
        Assert.Equal("lock", body.DeviceCommands[0].Type);
        Assert.Equal("unlock", body.DeviceCommands[1].Type);
    }

    [Fact]
    public async Task EndSession_WithCashierPermission_ReturnsEndingSession()
    {
        await using var factory = new PlatformApiFactory();
        using var client = factory.CreateClient();
        await StaffAuthTestHelper.AuthorizeAsAsync(factory, client, OrganizationRoleNames.Operator);
        await SeedLayoutAsync(factory, includeTargetSeat: false);
        var started = await StartSessionAsync(client);

        var response = await client.PostAsJsonAsync(
            $"/api/organizations/{TestIds.OrganizationId:D}/sessions/{started.Session.SessionId:D}/end",
            new EndSessionRequest("operator-end", "end-session-1"));
        var body = await response.Content.ReadFromJsonAsync<SessionCommandResponse>();

        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        Assert.NotNull(body);
        Assert.Equal(SessionStateNames.Ending, body.Session.State);
        Assert.Single(body.DeviceCommands);
        Assert.Equal("lock", body.DeviceCommands[0].Type);

        var repeatResponse = await client.PostAsJsonAsync(
            $"/api/organizations/{TestIds.OrganizationId:D}/sessions/{started.Session.SessionId:D}/end",
            new EndSessionRequest("operator-end", "end-session-2"));
        var repeatBody = await repeatResponse.Content.ReadFromJsonAsync<SessionCommandResponse>();

        Assert.Equal(HttpStatusCode.OK, repeatResponse.StatusCode);
        Assert.NotNull(repeatBody);
        Assert.Equal(SessionStateNames.Ending, repeatBody.Session.State);
        Assert.Single(repeatBody.DeviceCommands);
        Assert.Equal(body.DeviceCommands[0].CommandId, repeatBody.DeviceCommands[0].CommandId);
    }

    private static async Task<SessionCommandResponse> StartSessionAsync(HttpClient client)
    {
        var response = await client.PostAsJsonAsync(
            $"/api/organizations/{TestIds.OrganizationId:D}/branches/{TestIds.BranchId:D}/sessions/start",
            new StartGuestSessionRequest(TestIds.OrganizationId, SeatId, "manual-v1", $"start-seat-1-{Guid.NewGuid():N}", SessionDurationModes.Fixed, 60));
        var body = await response.Content.ReadFromJsonAsync<SessionCommandResponse>();

        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        Assert.NotNull(body);

        return body;
    }

    // Сессия чужого клуба и несуществующая сессия должны отвечать одинаково (404): иначе по коду
    // ответа сотрудник одного клуба перебирал бы идентификаторы чужих. И чужой филиал не должен
    // оседать в журнале сотрудника.
    [Fact]
    public async Task SessionOfAnotherOrganization_LooksLikeAMissingOne_AndLeavesNoAuditTrail()
    {
        await using var factory = new PlatformApiFactory();
        using var client = factory.CreateClient();
        await StaffAuthTestHelper.AuthorizeAsAsync(factory, client, OrganizationRoleNames.OrganizationOwner);
        var foreignSessionId = Guid.NewGuid();
        await using (var scope = factory.Services.CreateAsyncScope())
        {
            var dbContext = scope.ServiceProvider.GetRequiredService<PlatformDbContext>();
            dbContext.Sessions.Add(new SessionEntity
            {
                SessionId = foreignSessionId,
                OrganizationId = Guid.NewGuid(),
                BranchId = Guid.NewGuid(),
                SeatId = SeatId,
                DeviceId = Guid.NewGuid(),
                CreatedByStaffUserId = Guid.NewGuid(),
                PlayerKind = "guest",
                TariffRuleVersionId = "manual-v1",
                State = SessionStateNames.Active,
                RequestedAtUtc = Now,
                StartedAtUtc = Now,
                EndsAtUtc = Now.AddHours(1),
                UpdatedAtUtc = Now
            });
            await dbContext.SaveChangesAsync();
        }

        var baseUrl = $"/api/organizations/{TestIds.OrganizationId:D}/sessions";
        foreach (var sessionId in new[] { foreignSessionId, Guid.NewGuid() })
        {
            var quote = await client.GetAsync($"{baseUrl}/{sessionId:D}/checkout/quote");
            var extendQuote = await client.GetAsync($"{baseUrl}/{sessionId:D}/extend/quote?additionalMinutes=30");
            var pause = await client.PostAsJsonAsync($"{baseUrl}/{sessionId:D}/pause", new PauseSessionRequest("Перерыв", "pause-x"));
            var checkout = await client.PostAsJsonAsync($"{baseUrl}/{sessionId:D}/checkout", new SessionCheckoutRequest(TestIds.OrganizationId, [], "checkout-x"));

            Assert.Equal(HttpStatusCode.NotFound, quote.StatusCode);
            Assert.Equal(HttpStatusCode.NotFound, extendQuote.StatusCode);
            Assert.Equal(HttpStatusCode.NotFound, pause.StatusCode);
            Assert.Equal(HttpStatusCode.NotFound, checkout.StatusCode);
        }

        await using var verifyScope = factory.Services.CreateAsyncScope();
        Assert.Empty(await verifyScope.ServiceProvider.GetRequiredService<PlatformDbContext>().AuditRecords.ToListAsync());
    }

    [Fact]
    public async Task SessionRoutes_WithoutStaffToken_AnswerUnauthorizedBeforeTouchingTheSession()
    {
        await using var factory = new PlatformApiFactory();
        using var client = factory.CreateClient();
        var sessionId = await SeedActiveSessionAsync(factory);

        var quote = await client.GetAsync($"/api/organizations/{TestIds.OrganizationId:D}/sessions/{sessionId:D}/checkout/quote");
        var missing = await client.GetAsync($"/api/organizations/{TestIds.OrganizationId:D}/sessions/{Guid.NewGuid():D}/checkout/quote");

        Assert.Equal(HttpStatusCode.Unauthorized, quote.StatusCode);
        Assert.Equal(HttpStatusCode.Unauthorized, missing.StatusCode);
    }

    private static async Task<Guid> SeedActiveSessionAsync(PlatformApiFactory factory)
    {
        await using var scope = factory.Services.CreateAsyncScope();
        var dbContext = scope.ServiceProvider.GetRequiredService<PlatformDbContext>();
        var sessionId = Guid.NewGuid();
        var startedAtUtc = DateTimeOffset.Parse("2026-09-16T10:00:00Z");
        dbContext.Sessions.Add(new SessionEntity
        {
            SessionId = sessionId,
            OrganizationId = TestIds.OrganizationId,
            BranchId = TestIds.BranchId,
            SeatId = SeatId,
            DeviceId = TestIds.DeviceId,
            CreatedByStaffUserId = Guid.NewGuid(),
            PlayerKind = "guest",
            TariffRuleVersionId = "manual-v1",
            State = SessionStateNames.Active,
            RequestedAtUtc = startedAtUtc,
            StartedAtUtc = startedAtUtc,
            EndsAtUtc = startedAtUtc.AddHours(1),
            UpdatedAtUtc = startedAtUtc
        });
        await dbContext.SaveChangesAsync();
        return sessionId;
    }

    private static async Task SeedLayoutAsync(PlatformApiFactory factory, bool includeTargetSeat)
    {
        await using var scope = factory.Services.CreateAsyncScope();
        var dbContext = scope.ServiceProvider.GetRequiredService<PlatformDbContext>();

        dbContext.Zones.Add(new ZoneEntity
        {
            ZoneId = ZoneId,
            OrganizationId = TestIds.OrganizationId,
            BranchId = TestIds.BranchId,
            Name = "Main Hall",
            SortOrder = 1,
            CreatedAtUtc = Now
        });
        dbContext.Seats.Add(new SeatEntity
        {
            SeatId = SeatId,
            OrganizationId = TestIds.OrganizationId,
            BranchId = TestIds.BranchId,
            ZoneId = ZoneId,
            Name = "PC-001",
            SortOrder = 1,
            CreatedAtUtc = Now
        });
        dbContext.Devices.Add(new DeviceEntity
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
        dbContext.DeviceSeatAssignments.Add(new DeviceSeatAssignmentEntity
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
            dbContext.Seats.Add(new SeatEntity
            {
                SeatId = TargetSeatId,
                OrganizationId = TestIds.OrganizationId,
                BranchId = TestIds.BranchId,
                ZoneId = ZoneId,
                Name = "PC-002",
                SortOrder = 2,
                CreatedAtUtc = Now
            });
            dbContext.Devices.Add(new DeviceEntity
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
            dbContext.DeviceSeatAssignments.Add(new DeviceSeatAssignmentEntity
            {
                DeviceSeatAssignmentId = Guid.NewGuid(),
                OrganizationId = TestIds.OrganizationId,
                BranchId = TestIds.BranchId,
                SeatId = TargetSeatId,
                DeviceId = TargetDeviceId,
                AttachedAtUtc = Now
            });
        }

        await dbContext.SaveChangesAsync();
    }

    private static async Task<TariffVersionEntity> SeedBillingAsync(
        PlatformApiFactory factory,
        Guid playerAccountId)
    {
        await using var scope = factory.Services.CreateAsyncScope();
        var dbContext = scope.ServiceProvider.GetRequiredService<PlatformDbContext>();
        dbContext.PlayerAccounts.Add(new PlayerAccountEntity
        {
            PlayerAccountId = playerAccountId,
            OrganizationId = TestIds.OrganizationId,
            HomeBranchId = TestIds.BranchId,
            DisplayName = "Player One",
            PhoneNumber = "+992000000001",
            IsActive = true,
            CreatedAtUtc = Now
        });
        dbContext.LedgerEntries.Add(new LedgerEntryEntity
        {
            LedgerEntryId = Guid.NewGuid(),
            OrganizationId = TestIds.OrganizationId,
            BranchId = TestIds.BranchId,
            PlayerAccountId = playerAccountId,
            SessionId = null,
            PlayerPackageId = null,
            EntryType = LedgerEntryTypeNames.TopUp,
            AccountType = LedgerAccountTypeNames.Wallet,
            AmountMinorUnits = 5000,
            QuantitySeconds = 0,
            CurrencyCode = "TJS",
            Description = LedgerEntryTypeNames.TopUp,
            Reason = "test seed",
            ReversesLedgerEntryId = null,
            CreatedByStaffUserId = TestIds.TechnicianStaffUserId,
            CreatedAtUtc = Now
        });
        var tariff = new TariffEntity
        {
            TariffId = Guid.NewGuid(),
            OrganizationId = TestIds.OrganizationId,
            BranchId = TestIds.BranchId,
            Name = "Standard",
            IsActive = true,
            CreatedAtUtc = Now
        };
        var tariffVersion = new TariffVersionEntity
        {
            TariffVersionId = Guid.NewGuid(),
            TariffId = tariff.TariffId,
            OrganizationId = TestIds.OrganizationId,
            BranchId = TestIds.BranchId,
            VersionNumber = 1,
            CurrencyCode = "TJS",
            PricePerHourMinorUnits = 3000,
            MinimumBillableMinutes = 30,
            RoundingIncrementMinutes = 15,
            EffectiveFromUtc = Now.AddMinutes(-1),
            RetiredAtUtc = null,
            CreatedAtUtc = Now
        };
        dbContext.Tariffs.Add(tariff);
        dbContext.TariffVersions.Add(tariffVersion);
        await dbContext.SaveChangesAsync();

        return tariffVersion;
    }

    private static async Task SeedOpenShiftAsync(PlatformApiFactory factory)
    {
        await using var scope = factory.Services.CreateAsyncScope();
        var dbContext = scope.ServiceProvider.GetRequiredService<PlatformDbContext>();
        dbContext.Shifts.Add(new ShiftEntity
        {
            ShiftId = Guid.NewGuid(),
            OrganizationId = TestIds.OrganizationId,
            BranchId = TestIds.BranchId,
            OpenedByStaffUserId = TestIds.TechnicianStaffUserId,
            State = ShiftStateNames.Open,
            CurrencyCode = "TJS",
            StartingCashMinorUnits = 50000,
            CountedCashMinorUnits = 0,
            ExpectedCashMinorUnits = 0,
            DifferenceMinorUnits = 0,
            OpeningNote = "test shift",
            ClosingNote = string.Empty,
            OpenedAtUtc = Now
        });
        await dbContext.SaveChangesAsync();
    }
}
