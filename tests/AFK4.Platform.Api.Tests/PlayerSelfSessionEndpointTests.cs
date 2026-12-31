using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Text.Json;
using AFK4.Platform.Api.Data;
using AFK4.Platform.Api.Devices;
using AFK4.Platform.Api.Reservations;
using AFK4.Shared.Contracts.Pos;
using AFK4.Shared.Contracts.Reservations;
using AFK4.Shared.Contracts.Billing;
using AFK4.Shared.Contracts.Devices;
using AFK4.Platform.Api.Platform.Analytics;
using AFK4.Shared.Contracts.Install;
using AFK4.Shared.Contracts.Packages;
using AFK4.Shared.Contracts.Players;
using AFK4.Shared.Contracts.Sessions;
using AFK4.Shared.Contracts.Shifts;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;

namespace AFK4.Platform.Api.Tests;

public class PlayerSelfSessionEndpointTests
{
    private static readonly DateTimeOffset Now = DateTimeOffset.UtcNow;

    private sealed record SelfStartContext(
        Guid OrgId, Guid BranchId, Guid PlayerId, string Phone,
        Guid DeviceId, Guid SeatId, string TariffRuleVersionId);

    /// <summary>
    /// Seeds: player + PIN credential + wallet ledger entry + seat + approved device
    /// + active DeviceSeatAssignment + TariffVersion.
    /// The tariff: 1000 minor/min, min=1 min. At 60 min the charge = 60_000 minor.
    /// walletMinorUnits=100_000 comfortably covers it; 100 does not.
    /// </summary>
    /// <summary>
    /// Код, который сейчас показал бы монитор этой машины. Тест им и представляется: человек,
    /// стоящий перед экраном, набирает то же самое.
    /// </summary>
    private static async Task<string> SeatingCodeAsync(PlatformApiFactory factory, SelfStartContext ctx)
    {
        await using var scope = factory.Services.CreateAsyncScope();
        var db = scope.ServiceProvider.GetRequiredService<PlatformDbContext>();
        var issued = await new EfSeatingCodeService(db, TimeProvider.System)
            .IssueAsync(ctx.OrgId, ctx.DeviceId, CancellationToken.None);
        return issued!.Code;
    }

    private static async Task<SelfStartContext> SeedSelfStartContextAsync(
        PlatformApiFactory factory, long walletMinorUnits, int minimumBillableMinutes = 1)
    {
        await using var scope = factory.Services.CreateAsyncScope();
        var db = scope.ServiceProvider.GetRequiredService<PlatformDbContext>();

        var orgId = Guid.NewGuid();
        var branchId = Guid.NewGuid();
        var playerId = Guid.NewGuid();
        var phone = TestPhones.Next();
        var deviceId = Guid.NewGuid();
        var seatId = Guid.NewGuid();
        var tariffVersionId = Guid.NewGuid();

        // Player account
        db.PlayerAccounts.Add(new PlayerAccountEntity
        {
            PlayerAccountId = playerId,
            OrganizationId = orgId,
            HomeBranchId = branchId,
            DisplayName = "Self-Start Player",
            PhoneNumber = phone,
            PreferredLocale = "ru",
            MarketingOptIn = false,
            IsActive = true,
            CreatedAtUtc = Now
        });

        // Wallet ledger entry (top-up)
        if (walletMinorUnits > 0)
        {
            db.LedgerEntries.Add(new LedgerEntryEntity
            {
                LedgerEntryId = Guid.NewGuid(),
                OrganizationId = orgId,
                BranchId = branchId,
                PlayerAccountId = playerId,
                EntryType = "top_up",
                AccountType = "wallet",
                AmountMinorUnits = walletMinorUnits,
                CurrencyCode = "TJS",
                Description = "test top_up",
                Reason = "test seed",
                CreatedByStaffUserId = Guid.NewGuid(),
                CreatedAtUtc = Now
            });
        }

        // Seat
        db.Seats.Add(new SeatEntity
        {
            SeatId = seatId,
            OrganizationId = orgId,
            BranchId = branchId,
            ZoneId = Guid.NewGuid(),
            Name = "PC-Self",
            SortOrder = 10,
            CreatedAtUtc = Now
        });

        // Approved device
        db.Devices.Add(new DeviceEntity
        {
            DeviceId = deviceId,
            OrganizationId = orgId,
            BranchId = branchId,
            MachineName = "PC-SELF-01",
            DisplayName = "Self-Start PC",
            DevicePublicKey = "test-key",
            Role = "gaming_pc",
            EnrollmentState = DeviceEnrollmentStateNames.Approved,
            AgentVersion = "1.0.0",
            ShellVersion = "1.0.0",
            EnrolledAtUtc = Now.AddDays(-30)
        });

        // Active seat assignment
        db.DeviceSeatAssignments.Add(new DeviceSeatAssignmentEntity
        {
            DeviceSeatAssignmentId = Guid.NewGuid(),
            OrganizationId = orgId,
            BranchId = branchId,
            SeatId = seatId,
            DeviceId = deviceId,
            AttachedAtUtc = Now.AddDays(-1),
            DetachedAtUtc = null
        });

        // Tariff version: 1000 minor/min, no minimum, no rounding
        // => 60 min => 60_000 minor. 100_000 covers it, 100 does not.
        db.TariffVersions.Add(new TariffVersionEntity
        {
            TariffVersionId = tariffVersionId,
            TariffId = Guid.NewGuid(),
            OrganizationId = orgId,
            BranchId = branchId,
            VersionNumber = 1,
            CurrencyCode = "TJS",
            PricePerHourMinorUnits = 60000,
            MinimumBillableMinutes = minimumBillableMinutes,
            RoundingIncrementMinutes = 1,
            EffectiveFromUtc = Now.AddYears(-1),
            CreatedAtUtc = Now.AddYears(-1)
        });

        // Open shift is required by session billing validation
        db.Shifts.Add(new ShiftEntity
        {
            ShiftId = Guid.NewGuid(),
            OrganizationId = orgId,
            BranchId = branchId,
            OpenedByStaffUserId = Guid.NewGuid(),
            State = ShiftStateNames.Open,
            CurrencyCode = "TJS",
            StartingCashMinorUnits = 0,
            CountedCashMinorUnits = 0,
            ExpectedCashMinorUnits = 0,
            DifferenceMinorUnits = 0,
            OpeningNote = "test shift",
            ClosingNote = string.Empty,
            OpenedAtUtc = Now.AddHours(-1)
        });

        await db.SaveChangesAsync();
        await PlayerPinTestData.AttachPersonWithPinAsync(factory, playerId, phone, "1234");

        return new SelfStartContext(
            orgId, branchId, playerId, phone,
            deviceId, seatId, tariffVersionId.ToString("D"));
    }

    private static async Task AuthenticateAsync(HttpClient client, Guid orgId, string phone, string pin)
    {
        var signIn = await client.PostAsJsonAsync(
            "/api/public/player/sign-in",
            new PlayerSignInRequest(orgId, phone, pin));
        signIn.EnsureSuccessStatusCode();
        var tokens = await signIn.Content.ReadFromJsonAsync<PlayerSignInResponse>();
        client.DefaultRequestHeaders.Authorization =
            new AuthenticationHeaderValue("Bearer", tokens!.AccessToken);
    }

    /// <summary>
    /// Код с чужого монитора или снятый час назад — не «почти годный». Иначе фотография экрана
    /// работает вечно, и вся затея с кодом теряет смысл.
    /// </summary>
    [Fact]
    public async Task SelfStart_WithADeadCode_IsRefused()
    {
        await using var factory = new PlatformApiFactory(useRealSessionBilling: true);
        var ctx = await SeedSelfStartContextAsync(factory, walletMinorUnits: 100_000);
        using var client = factory.CreateClient();
        await AuthenticateAsync(client, ctx.OrgId, ctx.Phone, "1234");

        var code = await SeatingCodeAsync(factory, ctx);
        await ExpireSeatingCodesAsync(factory);

        var response = await client.PostAsJsonAsync("/api/me/sessions/start",
            new PlayerSelfStartRequest(code, ctx.TariffRuleVersionId, 60, Guid.NewGuid().ToString("N")));

        Assert.Equal(HttpStatusCode.BadRequest, response.StatusCode);
        Assert.Contains("seating_code_invalid", await response.Content.ReadAsStringAsync(), StringComparison.Ordinal);

        await using var scope = factory.Services.CreateAsyncScope();
        var db = scope.ServiceProvider.GetRequiredService<PlatformDbContext>();
        Assert.False(await db.Sessions.AnyAsync(session => session.PlayerAccountId == ctx.PlayerId));
    }

    /// <summary>
    /// Код одноразовый: сели — и подсмотревший его через плечо уже не воспользуется им, даже
    /// если сессия кончится раньше, чем код истёк бы сам.
    /// </summary>
    [Fact]
    public async Task SelfStart_ConsumesTheCode()
    {
        await using var factory = new PlatformApiFactory(useRealSessionBilling: true);
        var ctx = await SeedSelfStartContextAsync(factory, walletMinorUnits: 100_000);
        using var client = factory.CreateClient();
        await AuthenticateAsync(client, ctx.OrgId, ctx.Phone, "1234");
        var code = await SeatingCodeAsync(factory, ctx);

        var response = await client.PostAsJsonAsync("/api/me/sessions/start",
            new PlayerSelfStartRequest(code, ctx.TariffRuleVersionId, 60, Guid.NewGuid().ToString("N")));

        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        await using var scope = factory.Services.CreateAsyncScope();
        var db = scope.ServiceProvider.GetRequiredService<PlatformDbContext>();
        Assert.Null(await new EfSeatingCodeService(db, TimeProvider.System)
            .FindDeviceAsync(ctx.OrgId, code, CancellationToken.None));
    }

    /// <summary>
    /// Отказ по деньгам код не сжигает: человек пополнит счёт или выберет меньше времени и
    /// попробует тем же кодом, не дожидаясь нового.
    /// </summary>
    [Fact]
    public async Task SelfStart_RefusedForMoney_KeepsTheCode()
    {
        await using var factory = new PlatformApiFactory(useRealSessionBilling: true);
        var ctx = await SeedSelfStartContextAsync(factory, walletMinorUnits: 100);
        using var client = factory.CreateClient();
        await AuthenticateAsync(client, ctx.OrgId, ctx.Phone, "1234");
        var code = await SeatingCodeAsync(factory, ctx);

        var response = await client.PostAsJsonAsync("/api/me/sessions/start",
            new PlayerSelfStartRequest(code, ctx.TariffRuleVersionId, 60, Guid.NewGuid().ToString("N")));

        Assert.Equal(HttpStatusCode.Conflict, response.StatusCode);
        await using var scope = factory.Services.CreateAsyncScope();
        var db = scope.ServiceProvider.GetRequiredService<PlatformDbContext>();
        Assert.Equal(ctx.DeviceId, await new EfSeatingCodeService(db, TimeProvider.System)
            .FindDeviceAsync(ctx.OrgId, code, CancellationToken.None));
    }

    /// <summary>
    /// Ответ потерялся в сети, приложение повторило старт с тем же ключом. Код уже погашен
    /// удачным стартом — повтор всё равно получает свою сессию, а не «код неверен» и не вторую.
    /// </summary>
    [Fact]
    public async Task SelfStart_RepeatedWithTheSameKey_ReturnsTheSameSession()
    {
        await using var factory = new PlatformApiFactory(useRealSessionBilling: true);
        var ctx = await SeedSelfStartContextAsync(factory, walletMinorUnits: 100_000);
        using var client = factory.CreateClient();
        await AuthenticateAsync(client, ctx.OrgId, ctx.Phone, "1234");
        var request = new PlayerSelfStartRequest(
            await SeatingCodeAsync(factory, ctx), ctx.TariffRuleVersionId, 60, Guid.NewGuid().ToString("N"));

        var first = await client.PostAsJsonAsync("/api/me/sessions/start", request);
        var repeat = await client.PostAsJsonAsync("/api/me/sessions/start", request);

        Assert.Equal(HttpStatusCode.OK, first.StatusCode);
        Assert.Equal(HttpStatusCode.OK, repeat.StatusCode);
        var firstSession = (await first.Content.ReadFromJsonAsync<SessionCommandResponse>())!.Session.SessionId;
        var repeatSession = (await repeat.Content.ReadFromJsonAsync<SessionCommandResponse>())!.Session.SessionId;
        Assert.Equal(firstSession, repeatSession);

        await using var scope = factory.Services.CreateAsyncScope();
        var db = scope.ServiceProvider.GetRequiredService<PlatformDbContext>();
        Assert.Equal(1, await db.Sessions.CountAsync(session => session.PlayerAccountId == ctx.PlayerId));
        // Денег списано один раз: повтор не прошёл второй раз мимо кассы.
        Assert.Equal(100_000 - 60_000, await WalletBalanceAsync(factory, ctx.PlayerId));
    }

    /// <summary>
    /// Тот же ключ с другим телом — не повтор. Раньше повтор отдавал прошлую сессию, хотя человек уже
    /// просил на другое время, и приложение показывало ему не то, что он купил.
    /// </summary>
    [Fact]
    public async Task SelfStart_SameKeyWithAnotherBody_IsAConflict_AndStartsNothingNew()
    {
        await using var factory = new PlatformApiFactory(useRealSessionBilling: true);
        var ctx = await SeedSelfStartContextAsync(factory, walletMinorUnits: 100_000);
        using var client = factory.CreateClient();
        await AuthenticateAsync(client, ctx.OrgId, ctx.Phone, "1234");
        var key = Guid.NewGuid().ToString("N");
        var first = await client.PostAsJsonAsync(
            "/api/me/sessions/start",
            new PlayerSelfStartRequest(await SeatingCodeAsync(factory, ctx), ctx.TariffRuleVersionId, 60, key));
        Assert.Equal(HttpStatusCode.OK, first.StatusCode);

        var other = await client.PostAsJsonAsync(
            "/api/me/sessions/start",
            new PlayerSelfStartRequest(await SeatingCodeAsync(factory, ctx), ctx.TariffRuleVersionId, 30, key));

        Assert.Equal(HttpStatusCode.Conflict, other.StatusCode);
        Assert.Contains("idempotency_conflict", await other.Content.ReadAsStringAsync());
        await using var scope = factory.Services.CreateAsyncScope();
        var db = scope.ServiceProvider.GetRequiredService<PlatformDbContext>();
        Assert.Equal(1, await db.Sessions.CountAsync(session => session.PlayerAccountId == ctx.PlayerId));
    }

    /// <summary>Код живёт минуты — состарить его в тесте дешевле, чем ждать.</summary>
    private static async Task ExpireSeatingCodesAsync(PlatformApiFactory factory)
    {
        await using var scope = factory.Services.CreateAsyncScope();
        var db = scope.ServiceProvider.GetRequiredService<PlatformDbContext>();
        foreach (var code in await db.DeviceSeatingCodes.ToListAsync())
        {
            code.ExpiresAtUtc = DateTimeOffset.UtcNow.AddMinutes(-1);
        }

        await db.SaveChangesAsync();
    }

    [Fact]
    public async Task SelfStart_WithSufficientWallet_StartsSession()
    {
        await using var factory = new PlatformApiFactory(useRealSessionBilling: true);
        var ctx = await SeedSelfStartContextAsync(factory, walletMinorUnits: 100_000);
        using var client = factory.CreateClient();
        await AuthenticateAsync(client, ctx.OrgId, ctx.Phone, "1234");

        var response = await client.PostAsJsonAsync("/api/me/sessions/start",
            new PlayerSelfStartRequest(await SeatingCodeAsync(factory, ctx), ctx.TariffRuleVersionId, 60, Guid.NewGuid().ToString("N")));

        Assert.Equal(HttpStatusCode.OK, response.StatusCode);

        await using var scope = factory.Services.CreateAsyncScope();
        var db = scope.ServiceProvider.GetRequiredService<PlatformDbContext>();
        var session = await db.Sessions.SingleAsync(s => s.PlayerAccountId == ctx.PlayerId);
        Assert.Equal("active", session.State);
        Assert.Equal(ctx.SeatId, session.SeatId);
        // Человек сел сам — и назвать это посадкой оператора нельзя: у смены и у отчётов
        // «кто посадил» разные ответы на эти два случая.
        Assert.Equal(SessionOriginNames.SelfService, session.Origin);
    }

    [Fact]
    public async Task SelfStart_WithInsufficientWallet_Returns409InsufficientBalance()
    {
        await using var factory = new PlatformApiFactory(useRealSessionBilling: true);
        var ctx = await SeedSelfStartContextAsync(factory, walletMinorUnits: 100);
        using var client = factory.CreateClient();
        await AuthenticateAsync(client, ctx.OrgId, ctx.Phone, "1234");

        var response = await client.PostAsJsonAsync("/api/me/sessions/start",
            new PlayerSelfStartRequest(await SeatingCodeAsync(factory, ctx), ctx.TariffRuleVersionId, 60, Guid.NewGuid().ToString("N")));

        Assert.Equal(HttpStatusCode.Conflict, response.StatusCode);
        var body = await response.Content.ReadFromJsonAsync<JsonElement>();
        Assert.Equal("insufficient_balance", body.GetProperty("error").GetString());
    }

    [Fact]
    public async Task SelfStart_WithoutToken_IsUnauthorized()
    {
        await using var factory = new PlatformApiFactory();
        using var client = factory.CreateClient();

        var response = await client.PostAsJsonAsync("/api/me/sessions/start",
            new PlayerSelfStartRequest("000000", Guid.NewGuid().ToString("D"), 60, Guid.NewGuid().ToString("N")));

        Assert.Equal(HttpStatusCode.Unauthorized, response.StatusCode);
    }

    [Fact]
    public async Task SelfExtend_OwnedActiveSession_WithWallet_Extends()
    {
        await using var factory = new PlatformApiFactory(useRealSessionBilling: true);
        var ctx = await SeedSelfStartContextAsync(factory, walletMinorUnits: 1_000_000);
        using var client = factory.CreateClient();
        await AuthenticateAsync(client, ctx.OrgId, ctx.Phone, "1234");

        var start = await client.PostAsJsonAsync("/api/me/sessions/start",
            new PlayerSelfStartRequest(await SeatingCodeAsync(factory, ctx), ctx.TariffRuleVersionId, 60, Guid.NewGuid().ToString("N")));
        start.EnsureSuccessStatusCode();
        Guid sessionId;
        await using (var scope = factory.Services.CreateAsyncScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<PlatformDbContext>();
            sessionId = (await db.Sessions.SingleAsync(s => s.PlayerAccountId == ctx.PlayerId)).SessionId;
        }

        var response = await client.PostAsJsonAsync($"/api/me/sessions/{sessionId}/extend",
            new PlayerSelfExtendRequest(30, Guid.NewGuid().ToString("N")));

        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
    }

    /// <summary>
    /// Ответ на продление потерялся, приложение повторило с тем же ключом. Денег было ровно на
    /// одно продление — повтор получает свой ответ, а не «не хватает денег», и второй раз не платит.
    /// </summary>
    [Fact]
    public async Task SelfExtend_RepeatedWithTheSameKey_ReturnsTheSameAnswer()
    {
        await using var factory = new PlatformApiFactory(useRealSessionBilling: true);
        var ctx = await SeedSelfStartContextAsync(factory, walletMinorUnits: 120_000);
        using var client = factory.CreateClient();
        await AuthenticateAsync(client, ctx.OrgId, ctx.Phone, "1234");
        var sessionId = await StartHourSessionAsync(factory, client, ctx);
        var extend = new PlayerSelfExtendRequest(60, Guid.NewGuid().ToString("N"));

        var first = await client.PostAsJsonAsync($"/api/me/sessions/{sessionId}/extend", extend);
        var repeat = await client.PostAsJsonAsync($"/api/me/sessions/{sessionId}/extend", extend);

        Assert.Equal(HttpStatusCode.OK, first.StatusCode);
        Assert.Equal(HttpStatusCode.OK, repeat.StatusCode);
        Assert.Equal(0, await WalletBalanceAsync(factory, ctx.PlayerId));
    }

    [Fact]
    public async Task SelfExtend_SameKeyWithAnotherBody_IsAConflict_AndChargesNothingMore()
    {
        await using var factory = new PlatformApiFactory(useRealSessionBilling: true);
        var ctx = await SeedSelfStartContextAsync(factory, walletMinorUnits: 200_000);
        using var client = factory.CreateClient();
        await AuthenticateAsync(client, ctx.OrgId, ctx.Phone, "1234");
        var sessionId = await StartHourSessionAsync(factory, client, ctx);
        var key = Guid.NewGuid().ToString("N");
        var first = await client.PostAsJsonAsync($"/api/me/sessions/{sessionId}/extend", new PlayerSelfExtendRequest(60, key));
        Assert.Equal(HttpStatusCode.OK, first.StatusCode);
        var balanceAfterFirst = await WalletBalanceAsync(factory, ctx.PlayerId);

        var other = await client.PostAsJsonAsync($"/api/me/sessions/{sessionId}/extend", new PlayerSelfExtendRequest(30, key));

        Assert.Equal(HttpStatusCode.Conflict, other.StatusCode);
        Assert.Contains("idempotency_conflict", await other.Content.ReadAsStringAsync());
        Assert.Equal(balanceAfterFirst, await WalletBalanceAsync(factory, ctx.PlayerId));
    }

    /// <summary>
    /// Минимум тарифа — это минимум сессии: его платят на старте. Продление докупает минуты к уже
    /// оплаченной сессии, и «+30 мин» на тарифе с минимумом в час стоят полчаса, а не час.
    /// </summary>
    [Fact]
    public async Task SelfExtend_OnATariffWithAMinimum_ChargesOnlyTheAddedMinutes()
    {
        await using var factory = new PlatformApiFactory(useRealSessionBilling: true);
        var ctx = await SeedSelfStartContextAsync(factory, walletMinorUnits: 90_000, minimumBillableMinutes: 60);
        using var client = factory.CreateClient();
        await AuthenticateAsync(client, ctx.OrgId, ctx.Phone, "1234");
        var sessionId = await StartHourSessionAsync(factory, client, ctx);

        var offers = await client.GetFromJsonAsync<PlayerExtendOffersDto>($"/api/me/sessions/{sessionId}/extend-offers");
        var response = await client.PostAsJsonAsync($"/api/me/sessions/{sessionId}/extend",
            new PlayerSelfExtendRequest(30, Guid.NewGuid().ToString("N")));

        Assert.Equal(30_000, offers!.Options.Single(option => option.Minutes == 30).Amount.MinorUnits);
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        Assert.Equal(0, await WalletBalanceAsync(factory, ctx.PlayerId));
    }

    [Fact]
    public async Task SelfExtend_ForeignSession_Returns404()
    {
        await using var factory = new PlatformApiFactory(useRealSessionBilling: true);
        var ctx = await SeedSelfStartContextAsync(factory, walletMinorUnits: 1_000_000);
        using var client = factory.CreateClient();
        await AuthenticateAsync(client, ctx.OrgId, ctx.Phone, "1234");

        var response = await client.PostAsJsonAsync($"/api/me/sessions/{Guid.NewGuid()}/extend",
            new PlayerSelfExtendRequest(30, Guid.NewGuid().ToString("N")));

        Assert.Equal(HttpStatusCode.NotFound, response.StatusCode);
    }

    // ── Брони этого места ─────────────────────────────────────────────────────────────────

    /// <summary>
    /// Бронь на это место с началом через <paramref name="startsInMinutes"/> минут. С
    /// <paramref name="heldMinorUnits"/> под неё придержаны деньги, как у брони из приложения.
    /// </summary>
    private static async Task<Guid> BookSeatAsync(
        PlatformApiFactory factory, SelfStartContext ctx, Guid seatId, Guid? playerAccountId,
        int startsInMinutes, long heldMinorUnits = 0)
    {
        await using var scope = factory.Services.CreateAsyncScope();
        var db = scope.ServiceProvider.GetRequiredService<PlatformDbContext>();
        var now = DateTimeOffset.UtcNow;
        var reservation = new ReservationEntity
        {
            ReservationId = Guid.NewGuid(),
            OrganizationId = ctx.OrgId,
            BranchId = ctx.BranchId,
            PlayerAccountId = playerAccountId,
            SeatId = seatId,
            CustomerName = "Мадина С.",
            StartsAtUtc = now.AddMinutes(startsInMinutes),
            EndsAtUtc = now.AddMinutes(startsInMinutes + 60),
            State = ReservationStateNames.Confirmed,
            Source = ReservationSourceNames.Online,
            CancelReason = string.Empty,
            CreatedAtUtc = now,
            UpdatedAtUtc = now,
            EstimatedCostMinorUnits = heldMinorUnits > 0 ? heldMinorUnits : null,
            CurrencyCode = heldMinorUnits > 0 ? "TJS" : null,
            Version = 1
        };
        db.Reservations.Add(reservation);
        if (heldMinorUnits > 0)
        {
            db.LedgerEntries.Add(ReservationHold.Create(reservation, heldMinorUnits, "TJS", now));
        }

        await db.SaveChangesAsync();
        return reservation.ReservationId;
    }

    private static async Task<HttpResponseMessage> SelfStartAsync(
        PlatformApiFactory factory, HttpClient client, SelfStartContext ctx, int minutes) =>
        await client.PostAsJsonAsync("/api/me/sessions/start",
            new PlayerSelfStartRequest(
                await SeatingCodeAsync(factory, ctx), ctx.TariffRuleVersionId, minutes, Guid.NewGuid().ToString("N")));

    [Fact]
    public async Task SelfStart_OnASeatBookedByAnotherGuest_OffersOnlyTimeUntilTheBooking()
    {
        await using var factory = new PlatformApiFactory(useRealSessionBilling: true);
        var ctx = await SeedSelfStartContextAsync(factory, walletMinorUnits: 1_000_000);
        using var client = factory.CreateClient();
        await AuthenticateAsync(client, ctx.OrgId, ctx.Phone, "1234");
        await BookSeatAsync(factory, ctx, ctx.SeatId, Guid.NewGuid(), startsInMinutes: 130);
        await using (var scope = factory.Services.CreateAsyncScope())
        {
            // Цены на телефоне берутся из тарифа: версия без самого тарифа в список не попадает.
            var db = scope.ServiceProvider.GetRequiredService<PlatformDbContext>();
            var version = await db.TariffVersions.SingleAsync(candidate => candidate.BranchId == ctx.BranchId);
            db.Tariffs.Add(new TariffEntity
            {
                TariffId = version.TariffId,
                OrganizationId = ctx.OrgId,
                BranchId = ctx.BranchId,
                Name = "Standard",
                CreatedAtUtc = Now
            });
            await db.SaveChangesAsync();
        }

        var offers = await client.GetFromJsonAsync<PlayerStartOffersDto>(
            $"/api/me/this-pc/start-offers?seatingCode={await SeatingCodeAsync(factory, ctx)}");
        var tooLong = await SelfStartAsync(factory, client, ctx, 180);
        var fits = await SelfStartAsync(factory, client, ctx, 120);

        Assert.NotNull(offers!.ReservedFromUtc);
        Assert.Equal([60, 120], offers.Tariffs.SelectMany(tariff => tariff.Options).Select(option => option.Minutes));
        Assert.Equal(HttpStatusCode.Conflict, tooLong.StatusCode);
        Assert.Contains("seat_reserved", await tooLong.Content.ReadAsStringAsync());
        Assert.Equal(HttpStatusCode.OK, fits.StatusCode);
    }

    /// <summary>
    /// Бронь, до которой не дотягивается ни один вариант, ничего не ограничивает: «ПК забронирован с 18:00»
    /// о брони через трое суток читалось бы как «сегодня».
    /// </summary>
    [Fact]
    public async Task Offers_DoNotMentionABookingThatLimitsNothing()
    {
        await using var factory = new PlatformApiFactory(useRealSessionBilling: true);
        var ctx = await SeedSelfStartContextAsync(factory, walletMinorUnits: 1_000_000);
        using var client = factory.CreateClient();
        await AuthenticateAsync(client, ctx.OrgId, ctx.Phone, "1234");
        await AddTariffCardAsync(factory, ctx, "Standard");
        await BookSeatAsync(factory, ctx, ctx.SeatId, Guid.NewGuid(), startsInMinutes: 3 * 24 * 60);

        var start = await client.GetFromJsonAsync<PlayerStartOffersDto>(
            $"/api/me/this-pc/start-offers?seatingCode={await SeatingCodeAsync(factory, ctx)}");
        var sessionId = await StartHourSessionAsync(factory, client, ctx);
        var extend = await client.GetFromJsonAsync<PlayerExtendOffersDto>($"/api/me/sessions/{sessionId}/extend-offers");

        Assert.Null(start!.ReservedFromUtc);
        Assert.Null(extend!.ReservedFromUtc);
        Assert.NotEmpty(extend.Options);
    }

    [Fact]
    public async Task SelfStart_TenMinutesBeforeAnotherGuestsBooking_IsRefused_AndChargesNothing()
    {
        await using var factory = new PlatformApiFactory(useRealSessionBilling: true);
        var ctx = await SeedSelfStartContextAsync(factory, walletMinorUnits: 100_000);
        using var client = factory.CreateClient();
        await AuthenticateAsync(client, ctx.OrgId, ctx.Phone, "1234");
        await BookSeatAsync(factory, ctx, ctx.SeatId, playerAccountId: null, startsInMinutes: 10);

        var response = await SelfStartAsync(factory, client, ctx, 60);

        Assert.Equal(HttpStatusCode.Conflict, response.StatusCode);
        Assert.Contains("seat_reserved", await response.Content.ReadAsStringAsync());
        Assert.Equal(100_000, await WalletBalanceAsync(factory, ctx.PlayerId));
    }

    [Fact]
    public async Task SelfExtend_IntoAnotherGuestsBooking_IsRefused_AndNotOffered()
    {
        await using var factory = new PlatformApiFactory(useRealSessionBilling: true);
        var ctx = await SeedSelfStartContextAsync(factory, walletMinorUnits: 1_000_000);
        using var client = factory.CreateClient();
        await AuthenticateAsync(client, ctx.OrgId, ctx.Phone, "1234");
        var sessionId = await StartHourSessionAsync(factory, client, ctx);
        // Сессия кончится через час; бронь через 100 минут оставляет место только «+30».
        await BookSeatAsync(factory, ctx, ctx.SeatId, Guid.NewGuid(), startsInMinutes: 100);

        var offers = await client.GetFromJsonAsync<PlayerExtendOffersDto>($"/api/me/sessions/{sessionId}/extend-offers");
        var tooLong = await client.PostAsJsonAsync($"/api/me/sessions/{sessionId}/extend",
            new PlayerSelfExtendRequest(60, Guid.NewGuid().ToString("N")));
        var fits = await client.PostAsJsonAsync($"/api/me/sessions/{sessionId}/extend",
            new PlayerSelfExtendRequest(30, Guid.NewGuid().ToString("N")));
        var after = await client.GetFromJsonAsync<PlayerExtendOffersDto>($"/api/me/sessions/{sessionId}/extend-offers");

        Assert.Equal([30], offers!.Options.Select(option => option.Minutes));
        Assert.Equal(HttpStatusCode.Conflict, tooLong.StatusCode);
        Assert.Contains("seat_reserved", await tooLong.Content.ReadAsStringAsync());
        Assert.Equal(HttpStatusCode.OK, fits.StatusCode);
        Assert.Empty(after!.Options);
        Assert.Equal(PlayerOfferUnavailableReasonNames.SeatReserved, after.UnavailableReason);
    }

    /// <summary>
    /// Решение владельца 2026-12-29: под блокировкой администратора игрок время не докупает, деньги целы. Блокировка
    /// автозащиты («время вышло») продлению не мешает, а после «Разблокировать» всё как раньше.
    /// </summary>
    [Fact]
    public async Task SelfExtend_WhileStaffHoldThePcLocked_IsRefused_AndChargesNothing()
    {
        await using var factory = new PlatformApiFactory(useRealSessionBilling: true);
        var ctx = await SeedSelfStartContextAsync(factory, walletMinorUnits: 1_000_000);
        using var client = factory.CreateClient();
        await AuthenticateAsync(client, ctx.OrgId, ctx.Phone, "1234");
        var sessionId = await StartHourSessionAsync(factory, client, ctx);
        var before = await WalletBalanceAsync(factory, ctx.PlayerId);
        Task<HttpResponseMessage> ExtendAsync() => client.PostAsJsonAsync($"/api/me/sessions/{sessionId}/extend",
            new PlayerSelfExtendRequest(30, Guid.NewGuid().ToString("N")));

        await AddLockCommandAsync(factory, sessionId, DeviceCommandTypeNames.Lock, "{}", secondsLater: 1);
        var refused = await ExtendAsync();
        var offers = await client.GetFromJsonAsync<PlayerExtendOffersDto>($"/api/me/sessions/{sessionId}/extend-offers");
        var dashboard = await client.GetFromJsonAsync<PlayerDashboardDto>("/api/me/dashboard");

        Assert.Equal(HttpStatusCode.Conflict, refused.StatusCode);
        Assert.Contains(SessionErrorCodeNames.LockedByStaff, await refused.Content.ReadAsStringAsync());
        Assert.Equal(before, await WalletBalanceAsync(factory, ctx.PlayerId));
        Assert.Empty(offers!.Options);
        Assert.Equal(PlayerOfferUnavailableReasonNames.LockedByStaff, offers.UnavailableReason);
        Assert.Equal(PlayerOfferUnavailableReasonNames.LockedByStaff, dashboard!.ActiveSession!.ExtendUnavailableReason);

        await AddLockCommandAsync(factory, sessionId, DeviceCommandTypeNames.Unlock, "{}", secondsLater: 2);
        await AddLockCommandAsync(factory, sessionId, DeviceCommandTypeNames.Lock, "{\"reason\":\"auto-time-up\"}", secondsLater: 3);
        Assert.Equal(HttpStatusCode.OK, (await ExtendAsync()).StatusCode);
    }

    private static async Task AddLockCommandAsync(
        PlatformApiFactory factory, Guid sessionId, string type, string payloadJson, int secondsLater)
    {
        await using var scope = factory.Services.CreateAsyncScope();
        var db = scope.ServiceProvider.GetRequiredService<PlatformDbContext>();
        var at = DateTimeOffset.UtcNow.AddSeconds(secondsLater);
        db.DeviceCommands.Add(new DeviceCommandEntity
        {
            CommandId = Guid.NewGuid(),
            DeviceId = (await db.Sessions.SingleAsync(session => session.SessionId == sessionId)).DeviceId,
            Type = type, PayloadJson = payloadJson, Status = DeviceCommandStatusNames.Completed,
            CreatedAtUtc = at, UpdatedAtUtc = at
        });
        await db.SaveChangesAsync();
    }

    /// <summary>
    /// Пришёл по своей брони раньше и сел сам: придержанное идёт в оплату, бронь становится «пришёл» и
    /// переезжает на тот ПК, за который сели. Неявкой она уже не станет.
    /// </summary>
    [Fact]
    public async Task SelfStart_WithOwnBooking_PaysWithTheHeldMoney_AndSeatsTheBooking()
    {
        await using var factory = new PlatformApiFactory(useRealSessionBilling: true);
        var ctx = await SeedSelfStartContextAsync(factory, walletMinorUnits: 100_000);
        using var client = factory.CreateClient();
        await AuthenticateAsync(client, ctx.OrgId, ctx.Phone, "1234");
        var reservationId = await BookSeatAsync(
            factory, ctx, Guid.NewGuid(), ctx.PlayerId, startsInMinutes: 15, heldMinorUnits: 60_000);

        var offers = await client.GetFromJsonAsync<PlayerStartOffersDto>(
            $"/api/me/this-pc/start-offers?seatingCode={await SeatingCodeAsync(factory, ctx)}");
        var response = await SelfStartAsync(factory, client, ctx, 60);

        Assert.Equal(100_000, offers!.Balance.MinorUnits);
        Assert.NotNull(offers.OwnReservationStartsAtUtc);
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        Assert.Equal(40_000, await WalletBalanceAsync(factory, ctx.PlayerId));
        await using var scope = factory.Services.CreateAsyncScope();
        var db = scope.ServiceProvider.GetRequiredService<PlatformDbContext>();
        var reservation = await db.Reservations.SingleAsync(candidate => candidate.ReservationId == reservationId);
        var session = await db.Sessions.SingleAsync(candidate => candidate.PlayerAccountId == ctx.PlayerId);
        Assert.Equal(ReservationStateNames.Seated, reservation.State);
        Assert.Equal(session.SessionId, reservation.StartedSessionId);
        Assert.Equal(ctx.SeatId, reservation.SeatId);
        Assert.Equal(SessionOriginNames.Reservation, session.Origin);
    }

    /// <summary>Отыграл по брони и ушёл — список броней перестаёт говорить «вы за местом».</summary>
    [Fact]
    public async Task Reservations_AfterTheSessionEnded_AreMarkedPlayed()
    {
        await using var factory = new PlatformApiFactory(useRealSessionBilling: true);
        var ctx = await SeedSelfStartContextAsync(factory, walletMinorUnits: 100_000);
        using var client = factory.CreateClient();
        await AuthenticateAsync(client, ctx.OrgId, ctx.Phone, "1234");
        await BookSeatAsync(factory, ctx, ctx.SeatId, ctx.PlayerId, startsInMinutes: 15, heldMinorUnits: 60_000);
        (await SelfStartAsync(factory, client, ctx, 60)).EnsureSuccessStatusCode();

        var playing = await client.GetFromJsonAsync<List<PlayerReservationDto>>("/api/me/reservations");
        await using (var scope = factory.Services.CreateAsyncScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<PlatformDbContext>();
            var session = await db.Sessions.SingleAsync(candidate => candidate.PlayerAccountId == ctx.PlayerId);
            session.State = SessionStateNames.Ended;
            await db.SaveChangesAsync();
        }

        var after = await client.GetFromJsonAsync<List<PlayerReservationDto>>("/api/me/reservations");

        Assert.False(Assert.Single(playing!).Played);
        Assert.True(Assert.Single(after!).Played);
    }

    /// <summary>Приход отмечен на стойке без запуска сессии: бронь сыграна, когда кончилось её время.</summary>
    [Fact]
    public async Task Reservations_SeatedWithoutASession_ArePlayedOnceTheirTimeIsOver()
    {
        await using var factory = new PlatformApiFactory(useRealSessionBilling: true);
        var ctx = await SeedSelfStartContextAsync(factory, walletMinorUnits: 100_000);
        using var client = factory.CreateClient();
        await AuthenticateAsync(client, ctx.OrgId, ctx.Phone, "1234");
        var current = await BookSeatAsync(factory, ctx, ctx.SeatId, ctx.PlayerId, startsInMinutes: -10);
        var over = await BookSeatAsync(factory, ctx, ctx.SeatId, ctx.PlayerId, startsInMinutes: -600);
        await using (var scope = factory.Services.CreateAsyncScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<PlatformDbContext>();
            foreach (var reservation in await db.Reservations.ToListAsync())
            {
                reservation.State = ReservationStateNames.Seated;
            }

            await db.SaveChangesAsync();
        }

        var mine = await client.GetFromJsonAsync<List<PlayerReservationDto>>("/api/me/reservations");

        Assert.False(mine!.Single(reservation => reservation.ReservationId == current).Played);
        Assert.True(mine!.Single(reservation => reservation.ReservationId == over).Played);
    }

    /// <summary>Начал с телефона — ПК впускает его сам: встать и продлить можно, не набирая ПИН-код.</summary>
    [Fact]
    public async Task SelfStart_FromThePhone_AsksThePcToSignThePlayerIn()
    {
        await using var factory = new PlatformApiFactory(useRealSessionBilling: true);
        var ctx = await SeedSelfStartContextAsync(factory, walletMinorUnits: 100_000);
        using var client = factory.CreateClient();
        await AuthenticateAsync(client, ctx.OrgId, ctx.Phone, "1234");
        var request = new PlayerSelfStartRequest(
            await SeatingCodeAsync(factory, ctx), ctx.TariffRuleVersionId, 60, Guid.NewGuid().ToString("N"));

        (await client.PostAsJsonAsync("/api/me/sessions/start", request)).EnsureSuccessStatusCode();
        (await client.PostAsJsonAsync("/api/me/sessions/start", request)).EnsureSuccessStatusCode();

        await using var scope = factory.Services.CreateAsyncScope();
        var db = scope.ServiceProvider.GetRequiredService<PlatformDbContext>();
        var claim = await db.PlayerSignInClaims.SingleAsync(candidate => candidate.DeviceId == ctx.DeviceId);
        Assert.Equal(ctx.PlayerId, claim.PlayerAccountId);
    }

    /// <summary>Вопрос «Закончить сессию?» не обещает свободное место, когда за бар не заплачено.</summary>
    [Fact]
    public async Task EndQuote_WithAnUnpaidBarOrder_SaysItWaitsForTheCounter()
    {
        await using var factory = new PlatformApiFactory(useRealSessionBilling: true);
        var ctx = await SeedSelfStartContextAsync(factory, walletMinorUnits: 100_000);
        using var client = factory.CreateClient();
        await AuthenticateAsync(client, ctx.OrgId, ctx.Phone, "1234");
        var sessionId = await StartHourSessionAsync(factory, client, ctx);
        var paid = await client.GetFromJsonAsync<PlayerEndQuoteDto>($"/api/me/sessions/{sessionId}/end-quote");
        await using (var scope = factory.Services.CreateAsyncScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<PlatformDbContext>();
            db.PosSales.Add(new PosSaleEntity
            {
                PosSaleId = Guid.NewGuid(),
                OrganizationId = ctx.OrgId,
                BranchId = ctx.BranchId,
                SessionId = sessionId,
                State = PosSaleStateNames.PendingPayment,
                CurrencyCode = "TJS",
                TotalMinorUnits = 1_500,
                CreatedAtUtc = DateTimeOffset.UtcNow
            });
            await db.SaveChangesAsync();
        }

        var unpaid = await client.GetFromJsonAsync<PlayerEndQuoteDto>($"/api/me/sessions/{sessionId}/end-quote");

        Assert.False(paid!.AwaitingCheckout);
        Assert.True(unpaid!.AwaitingCheckout);
    }

    // ── Игрок сам встаёт из-за ПК ─────────────────────────────────────────────────────────
    //
    // Предоплаченная сессия списывается ЦЕЛИКОМ при старте, поэтому ранний выход — это возврат
    // переплаты, а не доплата. Тариф здесь 1000 дирамов за минуту при минимуме в минуту, так что
    // час стоит 60 000, а «встал сразу» стоит минимум — одну минуту.

    /// <summary>Отказ продления несёт код: по нему телефон и ПК называют причину своими словами.</summary>
    [Fact]
    public async Task SelfExtend_WithTheShiftClosed_AnswersWithTheCode()
    {
        await using var factory = new PlatformApiFactory(useRealSessionBilling: true);
        var ctx = await SeedSelfStartContextAsync(factory, walletMinorUnits: 100_000);
        using var client = factory.CreateClient();
        await AuthenticateAsync(client, ctx.OrgId, ctx.Phone, "1234");
        var sessionId = await StartHourSessionAsync(factory, client, ctx);
        await using (var scope = factory.Services.CreateAsyncScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<PlatformDbContext>();
            (await db.Shifts.SingleAsync(shift => shift.State == ShiftStateNames.Open)).State = ShiftStateNames.Closed;
            await db.SaveChangesAsync();
        }

        var response = await client.PostAsJsonAsync($"/api/me/sessions/{sessionId}/extend",
            new PlayerSelfExtendRequest(30, Guid.NewGuid().ToString("N")));

        Assert.Equal(HttpStatusCode.BadRequest, response.StatusCode);
        var body = await response.Content.ReadFromJsonAsync<JsonElement>();
        Assert.Equal(ShiftErrorCodeNames.OpenShiftRequired, body.GetProperty("code").GetString());
    }

    private static async Task<Guid> StartHourSessionAsync(PlatformApiFactory factory, HttpClient client, SelfStartContext ctx)
    {
        var start = await client.PostAsJsonAsync("/api/me/sessions/start",
            new PlayerSelfStartRequest(await SeatingCodeAsync(factory, ctx), ctx.TariffRuleVersionId, 60, Guid.NewGuid().ToString("N")));
        start.EnsureSuccessStatusCode();

        await using var scope = factory.Services.CreateAsyncScope();
        var db = scope.ServiceProvider.GetRequiredService<PlatformDbContext>();
        return (await db.Sessions.SingleAsync(s => s.PlayerAccountId == ctx.PlayerId)).SessionId;
    }

    private static async Task<long> WalletBalanceAsync(PlatformApiFactory factory, Guid playerId)
    {
        await using var scope = factory.Services.CreateAsyncScope();
        var db = scope.ServiceProvider.GetRequiredService<PlatformDbContext>();
        return await db.LedgerEntries
            .Where(entry => entry.PlayerAccountId == playerId
                            && entry.AccountType == AFK4.Shared.Contracts.Billing.LedgerAccountTypeNames.Wallet)
            .SumAsync(entry => entry.AmountMinorUnits);
    }

    /// Включает кешбэк за игровое время в этом клубе: без него возврат нечего разматывать, и
    /// дыра «оплатить восемь часов, встать через пять минут, оставить себе кешбэк за восемь»
    /// осталась бы непроверенной.
    private static async Task EnableSessionCashbackAsync(PlatformApiFactory factory, Guid orgId, int basisPoints)
    {
        await using var scope = factory.Services.CreateAsyncScope();
        var db = scope.ServiceProvider.GetRequiredService<PlatformDbContext>();
        // Кешбэк проходит через лестницу фич, а она начинается с существования организации:
        // без строки Organizations ответ «нет», и настройки лояльности читаться не будут вовсе.
        if (!await db.Organizations.AnyAsync(organization => organization.OrganizationId == orgId))
        {
            db.Organizations.Add(new OrganizationEntity
            {
                OrganizationId = orgId,
                Name = "Self-End Club",
                CreatedAtUtc = Now
            });
        }

        db.OrganizationFeatureOverrides.Add(new OrganizationFeatureOverrideEntity
        {
            OrganizationFeatureOverrideId = Guid.NewGuid(),
            OrganizationId = orgId,
            FeatureKey = AFK4.Shared.Contracts.Platform.Features.PlatformFeatureNames.Loyalty,
            IsEnabled = true,
            Reason = "тест: включаем кешбэк за игровое время",
            SetByPlatformAdminUserId = Guid.Empty,
            SetAtUtc = Now
        });

        db.OrganizationLoyaltySettings.Add(new OrganizationLoyaltySettingsEntity
        {
            OrganizationId = orgId,
            SessionEnabled = true,
            SessionPercentBasisPoints = basisPoints,
            UpdatedAtUtc = Now
        });
        await db.SaveChangesAsync();
    }

    private static async Task<long> SumByTypeAsync(PlatformApiFactory factory, Guid sessionId, string entryType)
    {
        await using var scope = factory.Services.CreateAsyncScope();
        var db = scope.ServiceProvider.GetRequiredService<PlatformDbContext>();
        return await db.LedgerEntries
            .Where(entry => entry.SessionId == sessionId && entry.EntryType == entryType)
            .SumAsync(entry => entry.AmountMinorUnits);
    }

    // Кешбэк начисляется при старте на ВСЮ предоплаченную сумму. Вернуть деньги и оставить
    // кешбэк за неигранные часы — это дыра, а не щедрость.
    [Fact]
    public async Task SelfEnd_UnwindsCashbackInProportionToTheRefund()
    {
        await using var factory = new PlatformApiFactory(useRealSessionBilling: true);
        var ctx = await SeedSelfStartContextAsync(factory, walletMinorUnits: 1_000_000);
        await EnableSessionCashbackAsync(factory, ctx.OrgId, basisPoints: 1000); // 10%
        using var client = factory.CreateClient();
        await AuthenticateAsync(client, ctx.OrgId, ctx.Phone, "1234");

        var sessionId = await StartHourSessionAsync(factory, client, ctx);

        // Час стоит 60 000, кешбэк 10% = 6 000.
        Assert.Equal(6_000, await SumByTypeAsync(factory, sessionId, AFK4.Shared.Contracts.Billing.LedgerEntryTypeNames.Cashback));

        (await client.PostAsJsonAsync($"/api/me/sessions/{sessionId}/end",
            new PlayerSelfEndSessionRequest(Guid.NewGuid().ToString("N")))).EnsureSuccessStatusCode();

        // Вернулось 59 000 из 60 000, значит снимается 59/60 кешбэка = 5 900.
        Assert.Equal(59_000, await SumByTypeAsync(factory, sessionId, AFK4.Shared.Contracts.Billing.LedgerEntryTypeNames.Refund));
        Assert.Equal(-5_900, await SumByTypeAsync(factory, sessionId, AFK4.Shared.Contracts.Billing.LedgerEntryTypeNames.Reversal));
    }

    // Клуб без кешбэка: разматывать нечего, и лишней записи в леджере появиться не должно.
    [Fact]
    public async Task SelfEnd_WithoutCashback_WritesNoReversal()
    {
        await using var factory = new PlatformApiFactory(useRealSessionBilling: true);
        var ctx = await SeedSelfStartContextAsync(factory, walletMinorUnits: 1_000_000);
        using var client = factory.CreateClient();
        await AuthenticateAsync(client, ctx.OrgId, ctx.Phone, "1234");

        var sessionId = await StartHourSessionAsync(factory, client, ctx);
        (await client.PostAsJsonAsync($"/api/me/sessions/{sessionId}/end",
            new PlayerSelfEndSessionRequest(Guid.NewGuid().ToString("N")))).EnsureSuccessStatusCode();

        Assert.Equal(0, await SumByTypeAsync(factory, sessionId, AFK4.Shared.Contracts.Billing.LedgerEntryTypeNames.Reversal));
    }

    // Не оплачено — сессия не закрылась, и игрок обязан это услышать, а не «закончена».
    [Fact]
    public async Task SelfEnd_WithAnUnpaidBarOrder_SaysItAwaitsTheDesk()
    {
        await using var factory = new PlatformApiFactory(useRealSessionBilling: true);
        var ctx = await SeedSelfStartContextAsync(factory, walletMinorUnits: 1_000_000);
        using var client = factory.CreateClient();
        await AuthenticateAsync(client, ctx.OrgId, ctx.Phone, "1234");
        var sessionId = await StartHourSessionAsync(factory, client, ctx);
        await using (var scope = factory.Services.CreateAsyncScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<PlatformDbContext>();
            var session = await db.Sessions.SingleAsync(s => s.SessionId == sessionId);
            db.PosSales.Add(new PosSaleEntity
            {
                PosSaleId = Guid.NewGuid(), OrganizationId = session.OrganizationId, BranchId = session.BranchId,
                SessionId = sessionId, ShiftId = Guid.NewGuid(), CurrencyCode = "TJS", TotalMinorUnits = 1200,
                State = AFK4.Shared.Contracts.Pos.PosSaleStateNames.PendingPayment, CreatedAtUtc = Now
            });
            await db.SaveChangesAsync();
        }

        var response = await client.PostAsJsonAsync($"/api/me/sessions/{sessionId}/end",
            new PlayerSelfEndSessionRequest(Guid.NewGuid().ToString("N")));

        response.EnsureSuccessStatusCode();
        Assert.True((await response.Content.ReadFromJsonAsync<PlayerSelfEndSessionResponse>())!.AwaitingCheckout);
    }

    [Fact]
    public async Task SelfEnd_RefundsTheUnplayedTime()
    {
        await using var factory = new PlatformApiFactory(useRealSessionBilling: true);
        var ctx = await SeedSelfStartContextAsync(factory, walletMinorUnits: 1_000_000);
        using var client = factory.CreateClient();
        await AuthenticateAsync(client, ctx.OrgId, ctx.Phone, "1234");

        var sessionId = await StartHourSessionAsync(factory, client, ctx);
        var afterStart = await WalletBalanceAsync(factory, ctx.PlayerId);

        var response = await client.PostAsJsonAsync($"/api/me/sessions/{sessionId}/end",
            new PlayerSelfEndSessionRequest(Guid.NewGuid().ToString("N")));

        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        var body = await response.Content.ReadFromJsonAsync<PlayerSelfEndSessionResponse>();
        Assert.NotNull(body);

        // Встал сразу — списывается минимальная тарифицируемая длительность, остальное вернулось.
        Assert.Equal(1, body!.BilledMinutes);
        Assert.Equal(59_000, body.Refunded.MinorUnits);
        Assert.Equal(afterStart + 59_000, await WalletBalanceAsync(factory, ctx.PlayerId));
    }

    /// <summary>
    /// Пауза не игра. Её ставит администратор (#279), и раньше расчёт брал «сейчас минус старт» —
    /// игрок платил за время, когда ПК стоял запертым.
    /// </summary>
    [Fact]
    public async Task SelfEnd_DoesNotChargeForTimeOnPause()
    {
        await using var factory = new PlatformApiFactory(useRealSessionBilling: true);
        var ctx = await SeedSelfStartContextAsync(factory, walletMinorUnits: 1_000_000);
        using var client = factory.CreateClient();
        await AuthenticateAsync(client, ctx.OrgId, ctx.Phone, "1234");
        var sessionId = await StartHourSessionAsync(factory, client, ctx);
        // Полчаса назад сел, двадцать минут из них ПК стоял на паузе: сыграно десять.
        await ShiftSessionAsync(factory, sessionId, startedMinutesAgo: 30, pausedMinutes: 20);

        var response = await client.PostAsJsonAsync($"/api/me/sessions/{sessionId}/end",
            new PlayerSelfEndSessionRequest(Guid.NewGuid().ToString("N")));

        var body = await response.Content.ReadFromJsonAsync<PlayerSelfEndSessionResponse>();
        Assert.Equal(10, body!.BilledMinutes);
        Assert.Equal(50_000, body.Refunded.MinorUnits);
    }

    /// <summary>Ответ потерялся в плохой сети: повтор с тем же ключом получает записанный ответ, а не
    /// «сессии нет», и денег второй раз не возвращает.</summary>
    [Fact]
    public async Task SelfEnd_RepeatedWithTheSameKey_AnswersWhatWasRecorded()
    {
        await using var factory = new PlatformApiFactory(useRealSessionBilling: true);
        var ctx = await SeedSelfStartContextAsync(factory, walletMinorUnits: 1_000_000);
        using var client = factory.CreateClient();
        await AuthenticateAsync(client, ctx.OrgId, ctx.Phone, "1234");
        var sessionId = await StartHourSessionAsync(factory, client, ctx);
        await ShiftSessionAsync(factory, sessionId, startedMinutesAgo: 30, pausedMinutes: 20);
        var request = new PlayerSelfEndSessionRequest(Guid.NewGuid().ToString("N"));

        var first = await client.PostAsJsonAsync($"/api/me/sessions/{sessionId}/end", request);
        first.EnsureSuccessStatusCode();
        var wallet = await WalletBalanceAsync(factory, ctx.PlayerId);
        var repeat = await client.PostAsJsonAsync($"/api/me/sessions/{sessionId}/end", request);

        Assert.Equal(HttpStatusCode.OK, repeat.StatusCode);
        Assert.Equal(
            await first.Content.ReadFromJsonAsync<PlayerSelfEndSessionResponse>(),
            await repeat.Content.ReadFromJsonAsync<PlayerSelfEndSessionResponse>());
        Assert.Equal(wallet, await WalletBalanceAsync(factory, ctx.PlayerId));

        // Другой ключ по закрытой сессии — по-прежнему «такой нет».
        var another = await client.PostAsJsonAsync($"/api/me/sessions/{sessionId}/end",
            new PlayerSelfEndSessionRequest(Guid.NewGuid().ToString("N")));
        Assert.Equal(HttpStatusCode.NotFound, another.StatusCode);
    }

    /// <summary>Экран обещает ровно то, что вернёт выход, — и ничего не пишет, пока не нажали.</summary>
    [Fact]
    public async Task EndQuote_PromisesWhatTheExitWillReturn_AndMovesNoMoney()
    {
        await using var factory = new PlatformApiFactory(useRealSessionBilling: true);
        var ctx = await SeedSelfStartContextAsync(factory, walletMinorUnits: 1_000_000);
        using var client = factory.CreateClient();
        await AuthenticateAsync(client, ctx.OrgId, ctx.Phone, "1234");
        var sessionId = await StartHourSessionAsync(factory, client, ctx);
        await ShiftSessionAsync(factory, sessionId, startedMinutesAgo: 30, pausedMinutes: 20);
        var beforeQuote = await WalletBalanceAsync(factory, ctx.PlayerId);

        var quote = await client.GetFromJsonAsync<PlayerEndQuoteDto>($"/api/me/sessions/{sessionId}/end-quote");

        Assert.Equal(10, quote!.BilledMinutes);
        Assert.Equal(50_000, quote.Refund.MinorUnits);
        Assert.Equal(beforeQuote, await WalletBalanceAsync(factory, ctx.PlayerId));

        var end = await client.PostAsJsonAsync($"/api/me/sessions/{sessionId}/end",
            new PlayerSelfEndSessionRequest(Guid.NewGuid().ToString("N")));
        var ended = await end.Content.ReadFromJsonAsync<PlayerSelfEndSessionResponse>();
        Assert.Equal(quote.Refund.MinorUnits, ended!.Refunded.MinorUnits);
    }

    [Fact]
    public async Task EndQuote_ForeignSession_Returns404()
    {
        await using var factory = new PlatformApiFactory(useRealSessionBilling: true);
        var ctx = await SeedSelfStartContextAsync(factory, walletMinorUnits: 1_000_000);
        using var client = factory.CreateClient();
        await AuthenticateAsync(client, ctx.OrgId, ctx.Phone, "1234");

        var response = await client.GetAsync($"/api/me/sessions/{Guid.NewGuid()}/end-quote");

        Assert.Equal(HttpStatusCode.NotFound, response.StatusCode);
    }

    /// <summary>
    /// Приёмка 30.09.2026: возвраты досрочного ухода писались без смены, а списания — со сменой, и
    /// отчёт смены («Заработано») показывал 663 против 164 в Сводке за тот же день: смена считала
    /// выручку, из которой возврат не вычитался вовсе. Возврат ложится в открытую смену — ту, где
    /// его отдали, — и отчёт смены вычитает возвраты за игру так же, как Сводка.
    /// </summary>
    [Fact]
    public async Task SelfEnd_PutsTheRefundInTheOpenShift_AndTheShiftReportAgreesWithTheSummary()
    {
        await using var factory = new PlatformApiFactory(useRealSessionBilling: true);
        var ctx = await SeedSelfStartContextAsync(factory, walletMinorUnits: 1_000_000);
        await SeedBranchAsync(factory, ctx);
        using var client = factory.CreateClient();
        await AuthenticateAsync(client, ctx.OrgId, ctx.Phone, "1234");
        var sessionId = await StartHourSessionAsync(factory, client, ctx);

        (await client.PostAsJsonAsync($"/api/me/sessions/{sessionId}/end",
            new PlayerSelfEndSessionRequest(Guid.NewGuid().ToString("N")))).EnsureSuccessStatusCode();

        await using var scope = factory.Services.CreateAsyncScope();
        var db = scope.ServiceProvider.GetRequiredService<PlatformDbContext>();
        var openShift = await db.Shifts.SingleAsync(shift => shift.State == ShiftStateNames.Open);
        var earlyEnd = await db.LedgerEntries.Where(entry => entry.SessionId == sessionId
            && (entry.EntryType == AFK4.Shared.Contracts.Billing.LedgerEntryTypeNames.Refund
                || entry.EntryType == AFK4.Shared.Contracts.Billing.LedgerEntryTypeNames.Reversal)).ToListAsync();
        Assert.NotEmpty(earlyEnd);
        Assert.All(earlyEnd, entry => Assert.Equal(openShift.ShiftId, entry.ShiftId));

        // Час за 60 000, вернулось 59 000: сыграна одна минута — 1 000.
        var reports = new AFK4.Platform.Api.Reports.EfReportService(db);
        var shiftRevenue = await reports.GetCurrentShiftRevenueAsync(ctx.OrgId, ctx.BranchId, CancellationToken.None);
        var today = DateOnly.FromDateTime(DateTime.UtcNow);
        var summary = await new AFK4.Platform.Api.Reports.OrganizationAdminReportService(db, reports)
            .GetSummaryAsync(ctx.OrgId, ctx.BranchId, today.AddDays(-1), today.AddDays(1), CancellationToken.None);
        Assert.Equal(1_000, shiftRevenue!.Earned.Time.MinorUnits);
        Assert.Equal(shiftRevenue.Earned.Time.MinorUnits, summary.Figures.GameplayRevenue.MinorUnits);
    }

    /// <summary>
    /// Сессия из кошелька, закрытая кнопкой «Закончить», раньше оставалась без чека: в истории визитов
    /// ноль, строка выписки никуда не ведёт. Теперь чек один, на то, что игрок в итоге заплатил, и
    /// повторное нажатие второго чека не выбивает.
    /// </summary>
    [Fact]
    public async Task SelfEnd_OfAWalletSession_WritesOneVisitReceiptForWhatWasPaid()
    {
        await using var factory = new PlatformApiFactory(useRealSessionBilling: true);
        var ctx = await SeedSelfStartContextAsync(factory, walletMinorUnits: 1_000_000);
        using var client = factory.CreateClient();
        await AuthenticateAsync(client, ctx.OrgId, ctx.Phone, "1234");
        var sessionId = await StartHourSessionAsync(factory, client, ctx);

        (await client.PostAsJsonAsync($"/api/me/sessions/{sessionId}/end",
            new PlayerSelfEndSessionRequest(Guid.NewGuid().ToString("N")))).EnsureSuccessStatusCode();
        // Второе нажатие сессию уже не закрывает и чека не добавляет.
        await client.PostAsJsonAsync($"/api/me/sessions/{sessionId}/end",
            new PlayerSelfEndSessionRequest(Guid.NewGuid().ToString("N")));

        await using var scope = factory.Services.CreateAsyncScope();
        var db = scope.ServiceProvider.GetRequiredService<PlatformDbContext>();
        var receipt = await db.Receipts.SingleAsync(candidate => candidate.SessionId == sessionId);
        // Час за 60 000, вернулось 59 000: заплачено за одну минуту.
        Assert.Equal(1_000, receipt.TotalMinorUnits);
        Assert.Equal(AFK4.Platform.Api.Sessions.SessionVisitReceipt.ReceiptType, receipt.ReceiptType);
    }

    [Fact]
    public async Task SelfEnd_AfterTheChargeShiftWasClosed_PutsTheRefundInTheNewOpenShift()
    {
        // Закрытая смена — подписанный документ: возврат не дописывается в неё задним числом.
        await using var factory = new PlatformApiFactory(useRealSessionBilling: true);
        var ctx = await SeedSelfStartContextAsync(factory, walletMinorUnits: 1_000_000);
        using var client = factory.CreateClient();
        await AuthenticateAsync(client, ctx.OrgId, ctx.Phone, "1234");
        var sessionId = await StartHourSessionAsync(factory, client, ctx);
        var newShiftId = await ReplaceOpenShiftAsync(factory, reopen: true);

        (await client.PostAsJsonAsync($"/api/me/sessions/{sessionId}/end",
            new PlayerSelfEndSessionRequest(Guid.NewGuid().ToString("N")))).EnsureSuccessStatusCode();

        Assert.Equal(newShiftId, await RefundShiftIdAsync(factory, sessionId));
    }

    [Fact]
    public async Task SelfEnd_WithNoOpenShift_StillRefundsAndKeepsTheRefundInTheShiftOfTheCharge()
    {
        // Игрок встаёт ночью, смена закрыта: возврат денег не ждёт кассира, а в отчёте остаётся рядом
        // со своим списанием, а не пропадает из смен вовсе.
        await using var factory = new PlatformApiFactory(useRealSessionBilling: true);
        var ctx = await SeedSelfStartContextAsync(factory, walletMinorUnits: 1_000_000);
        using var client = factory.CreateClient();
        await AuthenticateAsync(client, ctx.OrgId, ctx.Phone, "1234");
        var sessionId = await StartHourSessionAsync(factory, client, ctx);
        var chargeShiftId = await ReplaceOpenShiftAsync(factory, reopen: false);
        var afterStart = await WalletBalanceAsync(factory, ctx.PlayerId);

        var response = await client.PostAsJsonAsync($"/api/me/sessions/{sessionId}/end",
            new PlayerSelfEndSessionRequest(Guid.NewGuid().ToString("N")));

        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        Assert.Equal(afterStart + 59_000, await WalletBalanceAsync(factory, ctx.PlayerId));
        Assert.Equal(chargeShiftId, await RefundShiftIdAsync(factory, sessionId));
    }

    private static async Task SeedBranchAsync(PlatformApiFactory factory, SelfStartContext ctx)
    {
        await using var scope = factory.Services.CreateAsyncScope();
        var db = scope.ServiceProvider.GetRequiredService<PlatformDbContext>();
        db.Branches.Add(new BranchEntity
        {
            BranchId = ctx.BranchId,
            OrganizationId = ctx.OrgId,
            Name = "Central",
            PreferredTimeZone = "Asia/Dushanbe",
            CreatedAtUtc = Now.AddYears(-1)
        });
        await db.SaveChangesAsync();
    }

    /// <summary>Закрывает смену, в которой списано за старт; при reopen — открывает следующую. Возвращает нужную смену.</summary>
    private static async Task<Guid> ReplaceOpenShiftAsync(PlatformApiFactory factory, bool reopen)
    {
        await using var scope = factory.Services.CreateAsyncScope();
        var db = scope.ServiceProvider.GetRequiredService<PlatformDbContext>();
        var closed = await db.Shifts.SingleAsync(shift => shift.State == ShiftStateNames.Open);
        closed.State = ShiftStateNames.Closed;
        closed.ClosedAtUtc = DateTimeOffset.UtcNow;
        if (!reopen)
        {
            await db.SaveChangesAsync();
            return closed.ShiftId;
        }

        var next = new ShiftEntity
        {
            ShiftId = Guid.NewGuid(),
            OrganizationId = closed.OrganizationId,
            BranchId = closed.BranchId,
            OpenedByStaffUserId = closed.OpenedByStaffUserId,
            State = ShiftStateNames.Open,
            CurrencyCode = "TJS",
            OpeningNote = "next shift",
            ClosingNote = string.Empty,
            OpenedAtUtc = DateTimeOffset.UtcNow
        };
        db.Shifts.Add(next);
        await db.SaveChangesAsync();
        return next.ShiftId;
    }

    private static async Task<Guid?> RefundShiftIdAsync(PlatformApiFactory factory, Guid sessionId)
    {
        await using var scope = factory.Services.CreateAsyncScope();
        var db = scope.ServiceProvider.GetRequiredService<PlatformDbContext>();
        return await db.LedgerEntries
            .Where(entry => entry.SessionId == sessionId
                && entry.EntryType == AFK4.Shared.Contracts.Billing.LedgerEntryTypeNames.Refund)
            .Select(entry => entry.ShiftId)
            .SingleAsync();
    }

    private static async Task ShiftSessionAsync(PlatformApiFactory factory, Guid sessionId, int startedMinutesAgo, int pausedMinutes)
    {
        await using var scope = factory.Services.CreateAsyncScope();
        var db = scope.ServiceProvider.GetRequiredService<PlatformDbContext>();
        var session = await db.Sessions.SingleAsync(candidate => candidate.SessionId == sessionId);
        // Чуть меньше названного: часы идут, пока тест дойдёт до выхода, а тариф округляет минуты
        // вверх — без запаса «десять минут» превратились бы в одиннадцать.
        session.StartedAtUtc = DateTimeOffset.UtcNow.AddMinutes(-startedMinutesAgo).AddSeconds(30);
        session.TotalPausedSeconds = pausedMinutes * 60;
        await db.SaveChangesAsync();
    }

    [Fact]
    public async Task ExtendOffers_MoveTheEndFromTheCurrentEnd()
    {
        await using var factory = new PlatformApiFactory(useRealSessionBilling: true);
        var ctx = await SeedSelfStartContextAsync(factory, walletMinorUnits: 100_000);
        using var client = factory.CreateClient();
        await AuthenticateAsync(client, ctx.OrgId, ctx.Phone, "1234");
        var sessionId = await StartHourSessionAsync(factory, client, ctx);

        var offers = await client.GetFromJsonAsync<PlayerExtendOffersDto>($"/api/me/sessions/{sessionId}/extend-offers");

        Assert.Null(offers!.UnavailableReason);
        var halfHour = offers.Options.Single(option => option.Minutes == 30);
        Assert.Equal(30_000, halfHour.Amount.MinorUnits);
        Assert.Equal(10_000, halfHour.BalanceAfter.MinorUnits);
        await using var scope = factory.Services.CreateAsyncScope();
        var db = scope.ServiceProvider.GetRequiredService<PlatformDbContext>();
        var endsAt = (await db.Sessions.SingleAsync(session => session.SessionId == sessionId)).EndsAtUtc!.Value;
        Assert.Equal(endsAt.AddMinutes(30), halfHour.EndsAtUtc);
        // Главная знает то же самое, что и лист продления: эту сессию игрок продлевает сам.
        var own = await client.GetFromJsonAsync<PlayerDashboardDto>("/api/me/dashboard");
        Assert.Null(own!.ActiveSession!.ExtendUnavailableReason);
    }

    [Fact]
    public async Task Dashboard_SaysThatACashSessionIsExtendedAtTheCounter()
    {
        await using var factory = new PlatformApiFactory(useRealSessionBilling: true);
        var ctx = await SeedSelfStartContextAsync(factory, walletMinorUnits: 100_000);
        using var client = factory.CreateClient();
        await AuthenticateAsync(client, ctx.OrgId, ctx.Phone, "1234");
        var sessionId = await StartHourSessionAsync(factory, client, ctx);
        await using (var scope = factory.Services.CreateAsyncScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<PlatformDbContext>();
            (await db.Sessions.SingleAsync(session => session.SessionId == sessionId)).BillingMode =
                BillingModeNames.PrepaidCash;
            await db.SaveChangesAsync();
        }

        var dashboard = await client.GetFromJsonAsync<PlayerDashboardDto>("/api/me/dashboard");

        Assert.Equal(PlayerOfferUnavailableReasonNames.NotPrepaid, dashboard!.ActiveSession!.ExtendUnavailableReason);
    }

    /// <summary>
    /// Сесть по своему пакету: минуты уходят из пакета, кошелёк не трогается. Встал раньше —
    /// неиграное возвращается в пакет, а не сгорает, как раньше.
    /// </summary>
    [Fact]
    public async Task SelfStart_ByPackage_ThenAnEarlyExit_ReturnsTheUnplayedMinutesToThePackage()
    {
        await using var factory = new PlatformApiFactory(useRealSessionBilling: true);
        var ctx = await SeedSelfStartContextAsync(factory, walletMinorUnits: 100_000);
        var packageId = await SeedPackageAsync(factory, ctx, includedSeconds: 3 * 3600);
        using var client = factory.CreateClient();
        await AuthenticateAsync(client, ctx.OrgId, ctx.Phone, "1234");

        var start = await client.PostAsJsonAsync("/api/me/sessions/start",
            new PlayerSelfStartRequest(await SeatingCodeAsync(factory, ctx), string.Empty, 120, Guid.NewGuid().ToString("N"), packageId));
        Assert.Equal(HttpStatusCode.OK, start.StatusCode);
        var sessionId = (await start.Content.ReadFromJsonAsync<SessionCommandResponse>())!.Session.SessionId;
        Assert.Equal(100_000, await WalletBalanceAsync(factory, ctx.PlayerId));
        Assert.Equal(60, await PackageRemainingMinutesAsync(factory, packageId));

        // Сорок минут сыграно, из них десять — на паузе: списывается тридцать.
        await ShiftSessionAsync(factory, sessionId, startedMinutesAgo: 40, pausedMinutes: 10);
        var quote = await client.GetFromJsonAsync<PlayerEndQuoteDto>($"/api/me/sessions/{sessionId}/end-quote");
        Assert.Equal(90, quote!.PackageMinutesReturned);

        var end = await client.PostAsJsonAsync($"/api/me/sessions/{sessionId}/end",
            new PlayerSelfEndSessionRequest(Guid.NewGuid().ToString("N")));
        var ended = await end.Content.ReadFromJsonAsync<PlayerSelfEndSessionResponse>();
        Assert.Equal(90, ended!.PackageMinutesReturned);
        Assert.Equal(150, await PackageRemainingMinutesAsync(factory, packageId));
        Assert.Equal(100_000, await WalletBalanceAsync(factory, ctx.PlayerId));
    }

    /// <summary>
    /// Отказ по пакету доходил английской фразой, и телефон с ПК отвечали «попробуйте ещё раз».
    /// </summary>
    [Fact]
    public async Task SelfStart_ByAPackageOutsideItsHours_AnswersWithTheCode()
    {
        await using var factory = new PlatformApiFactory(useRealSessionBilling: true);
        var ctx = await SeedSelfStartContextAsync(factory, walletMinorUnits: 100_000);
        var packageId = await SeedPackageAsync(factory, ctx, includedSeconds: 3 * 3600);
        await using (var scope = factory.Services.CreateAsyncScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<PlatformDbContext>();
            // Пояс читается так же, как в проверке часов пакета: не задан — UTC.
            var timeZoneId = await db.Branches.Where(branch => branch.BranchId == ctx.BranchId)
                .Select(branch => branch.PreferredTimeZone).SingleOrDefaultAsync();
            var minuteNow = BranchLocalTime.MinuteOfDay(
                BranchLocalTime.At(DateTimeOffset.UtcNow, BranchLocalTime.ResolveZone(timeZoneId)));
            db.PackageDefinitions.Add(new PackageDefinitionEntity
            {
                PackageDefinitionId = (await db.PlayerPackages.SingleAsync()).PackageDefinitionId,
                OrganizationId = ctx.OrgId,
                BranchId = ctx.BranchId,
                Name = "Пакет 3 часа",
                CurrencyCode = "TJS",
                IncludedSeconds = 3 * 3600,
                AppliesFromMinuteOfDay = (minuteNow + 120) % 1440,
                AppliesToMinuteOfDay = (minuteNow + 240) % 1440,
                IsActive = true,
                CreatedAtUtc = Now
            });
            await db.SaveChangesAsync();
        }

        using var client = factory.CreateClient();
        await AuthenticateAsync(client, ctx.OrgId, ctx.Phone, "1234");

        var response = await client.PostAsJsonAsync("/api/me/sessions/start",
            new PlayerSelfStartRequest(await SeatingCodeAsync(factory, ctx), string.Empty, 60, Guid.NewGuid().ToString("N"), packageId));

        Assert.Equal(HttpStatusCode.BadRequest, response.StatusCode);
        var body = await response.Content.ReadFromJsonAsync<JsonElement>();
        Assert.Equal(PackageErrorCodeNames.OutsideItsHours, body.GetProperty("error").GetString());
    }

    /// <summary>Карточка тарифа к версии из сида: без неё тариф не попадает в список для игрока.</summary>
    private static async Task AddTariffCardAsync(PlatformApiFactory factory, SelfStartContext ctx, string name)
    {
        await using var scope = factory.Services.CreateAsyncScope();
        var db = scope.ServiceProvider.GetRequiredService<PlatformDbContext>();
        var version = await db.TariffVersions.SingleAsync(
            candidate => candidate.TariffVersionId == Guid.Parse(ctx.TariffRuleVersionId));
        db.Tariffs.Add(new TariffEntity
        {
            TariffId = version.TariffId,
            OrganizationId = ctx.OrgId,
            BranchId = ctx.BranchId,
            Name = name,
            IsActive = true,
            CreatedAtUtc = Now.AddYears(-1)
        });
        await db.SaveChangesAsync();
    }

    private static async Task<Guid> SeedPackageAsync(PlatformApiFactory factory, SelfStartContext ctx, int includedSeconds)
    {
        await using var scope = factory.Services.CreateAsyncScope();
        var db = scope.ServiceProvider.GetRequiredService<PlatformDbContext>();
        var packageId = Guid.NewGuid();
        db.PlayerPackages.Add(new PlayerPackageEntity
        {
            PlayerPackageId = packageId,
            PackageDefinitionId = Guid.NewGuid(),
            OrganizationId = ctx.OrgId,
            BranchId = ctx.BranchId,
            PlayerAccountId = ctx.PlayerId,
            Name = "Пакет 3 часа",
            CurrencyCode = "TJS",
            PurchasedPriceMinorUnits = 100_000,
            IncludedSeconds = includedSeconds,
            PurchasedAtUtc = Now,
            ExpiresAtUtc = Now.AddDays(30)
        });
        db.LedgerEntries.Add(AFK4.Platform.Api.Billing.BillingEntryFactory.Create(
            ctx.OrgId,
            ctx.BranchId,
            ctx.PlayerId,
            sessionId: null,
            packageId,
            AFK4.Shared.Contracts.Billing.LedgerEntryTypeNames.PackagePurchase,
            AFK4.Shared.Contracts.Billing.LedgerAccountTypeNames.PackageTime,
            amountMinorUnits: 0,
            includedSeconds,
            "TJS",
            "package purchase",
            "package purchase",
            reversesLedgerEntryId: null,
            Guid.Empty,
            Now));
        await db.SaveChangesAsync();
        return packageId;
    }

    private static async Task<int> PackageRemainingMinutesAsync(PlatformApiFactory factory, Guid packageId)
    {
        await using var scope = factory.Services.CreateAsyncScope();
        var db = scope.ServiceProvider.GetRequiredService<PlatformDbContext>();
        var remaining = await AFK4.Platform.Api.Billing.LedgerBalanceProjector.GetPackageRemainingSecondsAsync(
            db, packageId, CancellationToken.None);
        return (remaining.IncludedSeconds + remaining.BonusSeconds) / 60;
    }

    [Fact]
    public async Task SelfEnd_ClosesTheSession()
    {
        await using var factory = new PlatformApiFactory(useRealSessionBilling: true);
        var ctx = await SeedSelfStartContextAsync(factory, walletMinorUnits: 1_000_000);
        using var client = factory.CreateClient();
        await AuthenticateAsync(client, ctx.OrgId, ctx.Phone, "1234");

        var sessionId = await StartHourSessionAsync(factory, client, ctx);
        (await client.PostAsJsonAsync($"/api/me/sessions/{sessionId}/end",
            new PlayerSelfEndSessionRequest(Guid.NewGuid().ToString("N")))).EnsureSuccessStatusCode();

        await using var scope = factory.Services.CreateAsyncScope();
        var db = scope.ServiceProvider.GetRequiredService<PlatformDbContext>();
        var session = await db.Sessions.SingleAsync(s => s.SessionId == sessionId);
        Assert.NotEqual(SessionStateNames.Active, session.State);
    }

    // Что именно защищает от второго возврата: после первого закрытия сессия уже не Active, и
    // повторный вызов не доходит до денег вовсе — ни по тому же ключу, ни по новому. (От
    // ОДНОВРЕМЕННЫХ вызовов защищает оптимистичная версия сессии: записи возврата попадают в ту
    // же транзакцию, что и смена состояния. Гонку здесь не воспроизвести — PlatformApiFactory
    // работает на in-memory провайдере, — поэтому она подтверждается кодом, а не этим тестом.)
    [Fact]
    public async Task SelfEnd_AfterTheSessionIsClosed_TouchesNoMoney()
    {
        await using var factory = new PlatformApiFactory(useRealSessionBilling: true);
        var ctx = await SeedSelfStartContextAsync(factory, walletMinorUnits: 1_000_000);
        using var client = factory.CreateClient();
        await AuthenticateAsync(client, ctx.OrgId, ctx.Phone, "1234");

        var sessionId = await StartHourSessionAsync(factory, client, ctx);
        var key = Guid.NewGuid().ToString("N");

        (await client.PostAsJsonAsync($"/api/me/sessions/{sessionId}/end", new PlayerSelfEndSessionRequest(key)))
            .EnsureSuccessStatusCode();
        var afterFirst = await WalletBalanceAsync(factory, ctx.PlayerId);

        await client.PostAsJsonAsync($"/api/me/sessions/{sessionId}/end", new PlayerSelfEndSessionRequest(key));
        await client.PostAsJsonAsync($"/api/me/sessions/{sessionId}/end",
            new PlayerSelfEndSessionRequest(Guid.NewGuid().ToString("N")));

        Assert.Equal(afterFirst, await WalletBalanceAsync(factory, ctx.PlayerId));
    }

    // Чужую сессию не закончить — тем же правилом, что и продление.
    [Fact]
    public async Task SelfEnd_ForeignSession_Returns404()
    {
        await using var factory = new PlatformApiFactory(useRealSessionBilling: true);
        var ctx = await SeedSelfStartContextAsync(factory, walletMinorUnits: 1_000_000);
        using var client = factory.CreateClient();
        await AuthenticateAsync(client, ctx.OrgId, ctx.Phone, "1234");

        var response = await client.PostAsJsonAsync($"/api/me/sessions/{Guid.NewGuid()}/end",
            new PlayerSelfEndSessionRequest(Guid.NewGuid().ToString("N")));

        Assert.Equal(HttpStatusCode.NotFound, response.StatusCode);
    }

    [Fact]
    public async Task SelfEnd_WithoutToken_IsUnauthorized()
    {
        await using var factory = new PlatformApiFactory(useRealSessionBilling: true);
        using var client = factory.CreateClient();

        var response = await client.PostAsJsonAsync($"/api/me/sessions/{Guid.NewGuid()}/end",
            new PlayerSelfEndSessionRequest(Guid.NewGuid().ToString("N")));

        Assert.Equal(HttpStatusCode.Unauthorized, response.StatusCode);
    }
}
