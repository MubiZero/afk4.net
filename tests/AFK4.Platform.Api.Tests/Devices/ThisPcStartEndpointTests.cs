using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using AFK4.Platform.Api.Data;
using AFK4.Platform.Api.Devices;
using AFK4.Platform.Api.Platform.Analytics;
using AFK4.Shared.Contracts.Identity;
using AFK4.Shared.Contracts.Players;
using AFK4.Shared.Contracts.Shifts;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;

namespace AFK4.Platform.Api.Tests.Devices;

/// <summary>
/// Оболочка садит игрока без кода с монитора: её токен привязан к ПК и сам доказывает, где человек
/// сидит. Код ей не годится — вход по QR его гасит, а новый приходит со следующим сердцебиением, и
/// каждый такой вход стоил бы игроку неверной попытки.
/// </summary>
public sealed class ThisPcStartEndpointTests
{
    /// <summary>
    /// Экран выбора получает готовые суммы одним запросом: тарифы филиала с вариантами и пакеты
    /// игрока с остатком. Клиент цену не считает.
    /// </summary>
    [Fact]
    public async Task ThePcItself_SeesThePrices_AndThePlayersPackages_WithoutTheCode()
    {
        await using var fixture = DevicePlayerFixture.Create();
        await fixture.SeedAsync();
        await SeedTariffAsync(fixture, walletMinorUnits: 100_000);
        var packageId = await SeedPackageAsync(fixture, includedSeconds: 3 * 3600);
        using var pc = await PcClientAsync(fixture);

        var response = await pc.GetAsync("/api/me/this-pc/start-offers");

        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        var offers = await response.Content.ReadFromJsonAsync<PlayerStartOffersDto>();
        Assert.Equal("ПК 07", offers!.SeatLabel);
        Assert.Equal(100_000, offers.Balance.MinorUnits);
        var tariff = Assert.Single(offers.Tariffs);
        Assert.Equal(60_000, tariff.PricePerHour.MinorUnits);
        var hour = tariff.Options.Single(option => option.Minutes == 60);
        Assert.Equal(60_000, hour.Amount.MinorUnits);
        Assert.Equal(40_000, hour.BalanceAfter.MinorUnits);
        Assert.False(tariff.Options.Single(option => option.Minutes == 120).Affordable);
        var package = Assert.Single(offers.Packages);
        Assert.Equal(packageId, package.PlayerPackageId);
        Assert.Equal(180, package.RemainingMinutes);
    }

    /// <summary>
    /// Ночной пакет днём не тратится, а за полчаса до конца окна им можно оплатить только полчаса.
    /// Телефон часов пакета не знает: сколько минут взять сейчас, говорит сервер.
    /// </summary>
    [Theory]
    [InlineData(-60, 90, 90)]
    [InlineData(-60, 600, 180)]
    [InlineData(120, 240, 0)]
    public async Task PackageOffers_SayHowManyMinutesCanBePaidRightNow(int opensInMinutes, int closesInMinutes, int usable)
    {
        await using var fixture = DevicePlayerFixture.Create();
        await fixture.SeedAsync();
        await SeedPackageAsync(fixture, includedSeconds: 3 * 3600, hours: (opensInMinutes, closesInMinutes));
        using var pc = await PcClientAsync(fixture);

        var offers = await pc.GetFromJsonAsync<PlayerStartOffersDto>("/api/me/this-pc/start-offers");

        var package = Assert.Single(offers!.Packages);
        Assert.Equal(180, package.RemainingMinutes);
        Assert.Equal(usable, package.UsableMinutes);
    }

    [Fact]
    public async Task APhone_CannotAskForThisPc()
    {
        // У телефона нет «этого ПК»: его пропуск — код с монитора.
        await using var fixture = DevicePlayerFixture.Create();
        await fixture.SeedAsync();
        using var phone = await fixture.PhoneClientAsync();

        var response = await phone.GetAsync("/api/me/this-pc/start-offers");

        Assert.Equal(HttpStatusCode.BadRequest, response.StatusCode);
        Assert.Contains(SeatingCodeErrorCodeNames.Invalid, await response.Content.ReadAsStringAsync(), StringComparison.Ordinal);
    }

    /// <summary>
    /// Телефон берёт варианты времени и суммы у сервера по коду с монитора, как оболочка по токену
    /// ПК: набор («5 часов» тоже) и цена не живут в приложении. Просмотр код не гасит.
    /// </summary>
    [Fact]
    public async Task APhone_WithTheCode_SeesTheServerOffers_AndKeepsTheCode()
    {
        await using var fixture = DevicePlayerFixture.Create();
        await fixture.SeedAsync();
        await SeedTariffAsync(fixture, walletMinorUnits: 100_000);
        using var phone = await fixture.PhoneClientAsync();
        await using var scope = fixture.Factory.Services.CreateAsyncScope();
        var db = scope.ServiceProvider.GetRequiredService<PlatformDbContext>();
        var codes = new EfSeatingCodeService(db, TimeProvider.System);
        var code = (await codes.IssueAsync(TestIds.OrganizationId, fixture.Device.DeviceId, CancellationToken.None))!.Code;

        var response = await phone.GetAsync($"/api/me/this-pc/start-offers?seatingCode={code}");

        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        var offers = await response.Content.ReadFromJsonAsync<PlayerStartOffersDto>();
        var tariff = Assert.Single(offers!.Tariffs);
        Assert.Equal(new[] { 60, 120, 180, 300 }, tariff.Options.Select(option => option.Minutes));
        Assert.Equal(60_000, tariff.Options.Single(option => option.Minutes == 60).Amount.MinorUnits);
        Assert.Equal(fixture.Device.DeviceId, await codes.FindDeviceAsync(TestIds.OrganizationId, code, CancellationToken.None));
    }

    [Fact]
    public async Task ThePcItself_StartsASession_WithoutTheCode_AndCountsNoWrongAttempt()
    {
        await using var fixture = DevicePlayerFixture.Create();
        await fixture.SeedAsync();
        var tariffVersionId = await SeedTariffAsync(fixture, walletMinorUnits: 100_000);
        using var pc = await PcClientAsync(fixture);

        var response = await pc.PostAsJsonAsync(
            "/api/me/sessions/start",
            new PlayerSelfStartRequest(string.Empty, tariffVersionId.ToString("D"), 60, Guid.NewGuid().ToString("N")));

        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        await using var scope = fixture.Factory.Services.CreateAsyncScope();
        var db = scope.ServiceProvider.GetRequiredService<PlatformDbContext>();
        var session = await db.Sessions.SingleAsync();
        Assert.Equal(fixture.Device.DeviceId, session.DeviceId);
        Assert.Equal(fixture.PlayerAccountId, session.PlayerAccountId);
        Assert.Empty(await db.SeatingCodeAttemptCounters.ToListAsync());
    }

    [Fact]
    public async Task APhone_WithoutACode_StartsNothing()
    {
        await using var fixture = DevicePlayerFixture.Create();
        await fixture.SeedAsync();
        var tariffVersionId = await SeedTariffAsync(fixture, walletMinorUnits: 100_000);
        using var phone = await fixture.PhoneClientAsync();

        var response = await phone.PostAsJsonAsync(
            "/api/me/sessions/start",
            new PlayerSelfStartRequest(string.Empty, tariffVersionId.ToString("D"), 60, Guid.NewGuid().ToString("N")));

        Assert.Equal(HttpStatusCode.BadRequest, response.StatusCode);
    }

    private static async Task<HttpClient> PcClientAsync(DevicePlayerFixture fixture)
    {
        var signIn = await fixture.SignInAsync(fixture.Pin);
        Assert.Equal(HttpStatusCode.OK, signIn.StatusCode);
        var session = await signIn.Content.ReadFromJsonAsync<PlatformPersonSessionResponse>();
        var client = fixture.Factory.CreateClient();
        client.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer", session!.AccessToken);
        return client;
    }

    /// <summary>Пакет игрока; <paramref name="hours"/> — окно его часов минутами от «сейчас».</summary>
    private static async Task<Guid> SeedPackageAsync(
        DevicePlayerFixture fixture, int includedSeconds, (int Opens, int Closes)? hours = null)
    {
        await using var scope = fixture.Factory.Services.CreateAsyncScope();
        var db = scope.ServiceProvider.GetRequiredService<PlatformDbContext>();
        var start = DevicePlayerFixture.Start;
        var packageId = Guid.NewGuid();
        var definitionId = Guid.NewGuid();
        if (hours is { } window)
        {
            var timeZoneId = await db.Branches.Where(branch => branch.BranchId == TestIds.BranchId)
                .Select(branch => branch.PreferredTimeZone).SingleAsync();
            var minuteNow = BranchLocalTime.MinuteOfDay(
                BranchLocalTime.At(fixture.Clock.GetUtcNow(), BranchLocalTime.ResolveZone(timeZoneId)));
            db.PackageDefinitions.Add(new PackageDefinitionEntity
            {
                PackageDefinitionId = definitionId,
                OrganizationId = TestIds.OrganizationId,
                BranchId = TestIds.BranchId,
                Name = "Пакет 3 часа",
                CurrencyCode = "TJS",
                IncludedSeconds = includedSeconds,
                AppliesFromMinuteOfDay = (minuteNow + window.Opens + 1440) % 1440,
                AppliesToMinuteOfDay = (minuteNow + window.Closes + 1440) % 1440,
                IsActive = true,
                CreatedAtUtc = start
            });
        }

        db.PlayerPackages.Add(new PlayerPackageEntity
        {
            PlayerPackageId = packageId,
            PackageDefinitionId = definitionId,
            OrganizationId = TestIds.OrganizationId,
            BranchId = TestIds.BranchId,
            PlayerAccountId = fixture.PlayerAccountId,
            Name = "Пакет 3 часа",
            CurrencyCode = "TJS",
            PurchasedPriceMinorUnits = 100_000,
            IncludedSeconds = includedSeconds,
            PurchasedAtUtc = start,
            ExpiresAtUtc = start.AddDays(30)
        });
        db.LedgerEntries.Add(AFK4.Platform.Api.Billing.BillingEntryFactory.Create(
            TestIds.OrganizationId,
            TestIds.BranchId,
            fixture.PlayerAccountId,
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
            start));
        await db.SaveChangesAsync();
        return packageId;
    }

    private static async Task<Guid> SeedTariffAsync(DevicePlayerFixture fixture, long walletMinorUnits)
    {
        await using var scope = fixture.Factory.Services.CreateAsyncScope();
        var db = scope.ServiceProvider.GetRequiredService<PlatformDbContext>();
        var start = DevicePlayerFixture.Start;
        var tariffId = Guid.NewGuid();
        var tariffVersionId = Guid.NewGuid();
        db.Tariffs.Add(new TariffEntity
        {
            TariffId = tariffId,
            OrganizationId = TestIds.OrganizationId,
            BranchId = TestIds.BranchId,
            Name = "Стандарт",
            IsActive = true,
            CreatedAtUtc = start.AddYears(-1)
        });
        db.TariffVersions.Add(new TariffVersionEntity
        {
            TariffVersionId = tariffVersionId,
            TariffId = tariffId,
            OrganizationId = TestIds.OrganizationId,
            BranchId = TestIds.BranchId,
            VersionNumber = 1,
            CurrencyCode = "TJS",
            PricePerHourMinorUnits = 60000,
            MinimumBillableMinutes = 1,
            RoundingIncrementMinutes = 1,
            EffectiveFromUtc = start.AddYears(-1),
            CreatedAtUtc = start.AddYears(-1)
        });
        db.Shifts.Add(new ShiftEntity
        {
            ShiftId = Guid.NewGuid(),
            OrganizationId = TestIds.OrganizationId,
            BranchId = TestIds.BranchId,
            OpenedByStaffUserId = Guid.NewGuid(),
            State = ShiftStateNames.Open,
            CurrencyCode = "TJS",
            OpeningNote = "test shift",
            ClosingNote = string.Empty,
            OpenedAtUtc = start.AddHours(-1)
        });
        db.LedgerEntries.Add(new LedgerEntryEntity
        {
            LedgerEntryId = Guid.NewGuid(),
            OrganizationId = TestIds.OrganizationId,
            BranchId = TestIds.BranchId,
            PlayerAccountId = fixture.PlayerAccountId,
            EntryType = "top_up",
            AccountType = "wallet",
            AmountMinorUnits = walletMinorUnits,
            CurrencyCode = "TJS",
            Description = "test top_up",
            Reason = "test seed",
            CreatedByStaffUserId = Guid.NewGuid(),
            CreatedAtUtc = start.AddMinutes(-5)
        });
        await db.SaveChangesAsync();
        return tariffVersionId;
    }
}
