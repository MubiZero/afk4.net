using AFK4.Platform.Api.Billing;
using AFK4.Platform.Api.Data;
using AFK4.Platform.Api.Loyalty;
using AFK4.Platform.Api.Shifts;
using AFK4.Shared.Contracts.Billing;
using AFK4.Shared.Contracts.Packages;
using Microsoft.EntityFrameworkCore;

namespace AFK4.Platform.Api.Tests;

/// <summary>
/// Часы действия пакета: «ночной пакет 5ч» не тратится днём.
///
/// Пакет оплачивает сессию вперёд, поэтому проверяется весь оплачиваемый отрезок: пакетом можно
/// оплатить только минуты внутри одного окна его часов по времени клуба. Вне окна это время
/// оплачивают тарифом, как будто пакета нет. Без часов пакет действует как раньше.
/// </summary>
public sealed class PackageHoursTests
{
    private static readonly TimeZoneInfo Plus5 = TimeZoneInfo.CreateCustomTimeZone(
        "test-plus-5", TimeSpan.FromHours(5), "test-plus-5", "test-plus-5");

    private static readonly Guid PlayerAccountId = Guid.Parse("bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb");
    private static readonly Guid PackageDefinitionId = Guid.Parse("99999999-9999-4999-8999-999999999999");
    private static readonly Guid PlayerPackageId = Guid.Parse("dddddddd-dddd-4ddd-8ddd-dddddddddddd");

    private const int TenPm = 22 * 60;
    private const int EightAm = 8 * 60;
    private const int FourPm = 16 * 60;

    // 2026-12-21, понедельник; клуб в Душанбе (UTC+5): местное время = UTC + 5 часов.
    private static DateTimeOffset Local(int day, int hour, int minute = 0) =>
        new DateTimeOffset(2026, 12, day, hour, minute, 0, TimeSpan.FromHours(5)).ToUniversalTime();

    // ---- Правило: чистая функция ----

    [Fact]
    public void APackageWithoutHours_CoversAnyTime()
    {
        var from = Local(21, 14);

        Assert.True(PackageHours.Covers(null, null, from, from.AddHours(5), Plus5));
    }

    [Fact]
    public void ANightPackage_CoversASessionInsideTheNight()
    {
        var from = Local(21, 23);

        Assert.True(PackageHours.Covers(TenPm, EightAm, from, from.AddHours(5), Plus5));
    }

    [Fact]
    public void ANightPackage_DoesNotCoverTheDaytime()
    {
        var from = Local(21, 14);

        Assert.False(PackageHours.Covers(TenPm, EightAm, from, from.AddMinutes(30), Plus5));
    }

    /// <summary>Окно через полночь — одно окно: после полуночи оно продолжается до 08:00.</summary>
    [Fact]
    public void ANightWindow_CrossesMidnight()
    {
        var beforeMidnight = Local(21, 23, 30);
        var afterMidnight = Local(22, 2);

        Assert.True(PackageHours.Covers(TenPm, EightAm, beforeMidnight, beforeMidnight.AddHours(8).AddMinutes(30), Plus5));
        Assert.True(PackageHours.Covers(TenPm, EightAm, afterMidnight, afterMidnight.AddHours(6), Plus5));
        Assert.False(PackageHours.Covers(TenPm, EightAm, beforeMidnight, beforeMidnight.AddHours(9), Plus5));
    }

    /// <summary>
    /// Сессия, начатая в часы пакета и заходящая за их конец, пакетом целиком не оплачивается:
    /// минуты после 08:00 были бы «ночными» часами, потраченными днём.
    /// </summary>
    [Fact]
    public void ASessionThatStartsInsideAndRunsPastTheEnd_IsNotCovered()
    {
        var sevenAm = Local(22, 7);

        Assert.False(PackageHours.Covers(TenPm, EightAm, sevenAm, sevenAm.AddHours(2), Plus5));
        Assert.True(PackageHours.Covers(TenPm, EightAm, sevenAm, sevenAm.AddHours(1), Plus5));
    }

    [Fact]
    public void ADaytimeWindow_EndsAtItsEnd()
    {
        var halfPastThree = Local(21, 15, 30);

        Assert.True(PackageHours.Covers(EightAm, FourPm, halfPastThree, halfPastThree.AddMinutes(30), Plus5));
        Assert.False(PackageHours.Covers(EightAm, FourPm, halfPastThree, halfPastThree.AddMinutes(31), Plus5));
        Assert.False(PackageHours.Covers(EightAm, FourPm, Local(21, 16), Local(21, 17), Plus5));
    }

    [Fact]
    public void TheWindowIsReadInTheClubsTimeZone()
    {
        // 18:00 UTC — 23:00 в Душанбе, ночь; по UTC это было бы ещё не 22:00.
        var sixPmUtc = new DateTimeOffset(2026, 12, 21, 18, 0, 0, TimeSpan.Zero);

        Assert.True(PackageHours.Covers(TenPm, EightAm, sixPmUtc, sixPmUtc.AddHours(1), Plus5));
        Assert.False(PackageHours.Covers(TenPm, EightAm, sixPmUtc, sixPmUtc.AddHours(1), TimeZoneInfo.Utc));
    }

    // ---- Правило в списании: старт и продление сессии пакетом ----

    [Fact]
    public async Task ANightPackage_StartsASessionAtNight()
    {
        await using var db = CreateDbContext();
        await SeedAsync(db, TenPm, EightAm);

        var result = await StartAsync(db, Local(21, 23), durationMinutes: 300);

        Assert.True(result.Succeeded, result.Error);
        Assert.Equal(300 * 60, result.BillableSeconds);
    }

    [Fact]
    public async Task ANightPackage_CannotStartASessionInTheDaytime()
    {
        await using var db = CreateDbContext();
        await SeedAsync(db, TenPm, EightAm);

        var result = await StartAsync(db, Local(21, 14), durationMinutes: 60);

        Assert.False(result.Succeeded);
        Assert.Equal(PackageErrorCodeNames.OutsideItsHours, result.Code);
    }

    [Fact]
    public async Task ANightPackage_DoesNotPayForMinutesPastTheEndOfTheNight()
    {
        await using var db = CreateDbContext();
        await SeedAsync(db, TenPm, EightAm);

        var pastTheEnd = await StartAsync(db, Local(22, 7), durationMinutes: 120);
        var untilTheEnd = await StartAsync(db, Local(22, 7), durationMinutes: 60);

        Assert.False(pastTheEnd.Succeeded);
        Assert.Equal(PackageErrorCodeNames.OutsideItsHours, pastTheEnd.Code);
        Assert.True(untilTheEnd.Succeeded, untilTheEnd.Error);
    }

    [Fact]
    public async Task APackageWithoutHours_WorksAsBefore()
    {
        await using var db = CreateDbContext();
        await SeedAsync(db, null, null);

        var result = await StartAsync(db, Local(21, 14), durationMinutes: 300);

        Assert.True(result.Succeeded, result.Error);
    }

    /// <summary>
    /// Продление добавляет минуты после нынешнего конца сессии: их пакет оплачивает только в своих часах.
    /// </summary>
    [Fact]
    public async Task ExtendingAPackageSession_ChecksTheAddedMinutesAfterTheCurrentEnd()
    {
        await using var db = CreateDbContext();
        await SeedAsync(db, TenPm, EightAm);
        var billing = CreateBilling(db, Local(22, 6));
        var currentEnd = Local(22, 7, 30);

        var pastTheEnd = await ExtendAsync(billing, currentEnd, additionalMinutes: 60);
        var untilTheEnd = await ExtendAsync(billing, currentEnd, additionalMinutes: 30);

        Assert.False(pastTheEnd.Succeeded);
        Assert.Equal(PackageErrorCodeNames.OutsideItsHours, pastTheEnd.Code);
        Assert.True(untilTheEnd.Succeeded, untilTheEnd.Error);
    }

    // ---- Запись часов в прайсе: та же проверка, что у часов тарифа ----

    [Theory]
    [InlineData(TenPm, null)]
    [InlineData(null, EightAm)]
    [InlineData(TenPm, TenPm)]
    [InlineData(-1, EightAm)]
    [InlineData(TenPm, 24 * 60)]
    public async Task InvalidHours_AreRejectedLikeATariffSchedule(int? from, int? to)
    {
        await using var db = CreateDbContext();
        var service = CreatePackageService(db);

        var result = await service.CreatePackageDefinitionAsync(
            TestIds.BranchId,
            Guid.NewGuid(),
            CreateRequest(new PackageHoursDto(from, to)),
            CancellationToken.None);

        Assert.False(result.Succeeded);
        Assert.Equal(TariffSchedule.InvalidScheduleCode, result.Error);
        Assert.Empty(db.PackageDefinitions);
    }

    [Fact]
    public async Task ANightWindow_IsStoredAndReturned()
    {
        await using var db = CreateDbContext();
        var service = CreatePackageService(db);

        var result = await service.CreatePackageDefinitionAsync(
            TestIds.BranchId,
            Guid.NewGuid(),
            CreateRequest(new PackageHoursDto(TenPm, EightAm)),
            CancellationToken.None);

        Assert.True(result.Succeeded, result.Error);
        Assert.Equal(TenPm, result.Response!.AppliesFromMinuteOfDay);
        Assert.Equal(EightAm, result.Response.AppliesToMinuteOfDay);
        var stored = db.PackageDefinitions.Single();
        Assert.Equal(TenPm, stored.AppliesFromMinuteOfDay);
        Assert.Equal(EightAm, stored.AppliesToMinuteOfDay);
    }

    /// <summary>
    /// Снятие с продажи и переименование не знают о часах и не должны их стирать. Пустые часы в
    /// запросе — явное «круглые сутки».
    /// </summary>
    [Fact]
    public async Task UpdatingWithoutHours_KeepsThem_AndEmptyHoursClearThem()
    {
        await using var db = CreateDbContext();
        await SeedAsync(db, TenPm, EightAm);
        var service = CreatePackageService(db);

        var kept = await service.UpdatePackageDefinitionAsync(
            TestIds.BranchId, PackageDefinitionId, Guid.NewGuid(), UpdateRequest(hours: null), CancellationToken.None);

        Assert.True(kept.Succeeded, kept.Error);
        Assert.Equal(TenPm, db.PackageDefinitions.Single().AppliesFromMinuteOfDay);
        Assert.Equal(EightAm, db.PackageDefinitions.Single().AppliesToMinuteOfDay);

        var cleared = await service.UpdatePackageDefinitionAsync(
            TestIds.BranchId, PackageDefinitionId, Guid.NewGuid(), UpdateRequest(new PackageHoursDto()), CancellationToken.None);

        Assert.True(cleared.Succeeded, cleared.Error);
        Assert.Null(db.PackageDefinitions.Single().AppliesFromMinuteOfDay);
        Assert.Null(db.PackageDefinitions.Single().AppliesToMinuteOfDay);
    }

    [Fact]
    public async Task UpdatingWithInvalidHours_IsRejected()
    {
        await using var db = CreateDbContext();
        await SeedAsync(db, TenPm, EightAm);
        var service = CreatePackageService(db);

        var result = await service.UpdatePackageDefinitionAsync(
            TestIds.BranchId, PackageDefinitionId, Guid.NewGuid(), UpdateRequest(new PackageHoursDto(TenPm, null)),
            CancellationToken.None);

        Assert.False(result.Succeeded);
        Assert.Equal(TariffSchedule.InvalidScheduleCode, result.Error);
        Assert.Equal(EightAm, db.PackageDefinitions.Single().AppliesToMinuteOfDay);
    }

    [Fact]
    public async Task ThePriceListCarriesTheHours()
    {
        await using var db = CreateDbContext();
        await SeedAsync(db, TenPm, EightAm);
        var reference = new EfOperatorReferenceDataService(db, new FixedTimeProvider(Local(21, 12)));

        var option = Assert.Single(await reference.GetPackageOptionsAsync(
            TestIds.OrganizationId, TestIds.BranchId, CancellationToken.None));

        Assert.Equal(TenPm, option.AppliesFromMinuteOfDay);
        Assert.Equal(EightAm, option.AppliesToMinuteOfDay);
    }

    // ---- Помощники ----

    // Стойка должна видеть часы пакета и то, действует ли он сейчас, до нажатия «Посадить».
    [Theory]
    [InlineData(23, true)]
    [InlineData(14, false)]
    public async Task TheClientsPackagesSayTheirHoursAndWhetherTheyApplyNow(int hour, bool appliesNow)
    {
        await using var db = CreateDbContext();
        await SeedAsync(db, TenPm, EightAm);
        var package = await db.PlayerPackages.AsNoTracking().SingleAsync();

        var described = await PackageHours.DescribeAsync(
            db, package.OrganizationId, package.BranchId,
            [package.ToDto(new PackageRemainingSeconds(3600, 0), hours: null)], Local(21, hour), CancellationToken.None);

        var dto = Assert.Single(described);
        Assert.Equal(TenPm, dto.AppliesFromMinuteOfDay);
        Assert.Equal(EightAm, dto.AppliesToMinuteOfDay);
        Assert.Equal(appliesNow, dto.AppliesNow);
    }

    private static PlatformDbContext CreateDbContext() =>
        new(new DbContextOptionsBuilder<PlatformDbContext>()
            .UseInMemoryDatabase(Guid.NewGuid().ToString("N"))
            .Options);

    private static async Task SeedAsync(PlatformDbContext db, int? fromMinuteOfDay, int? toMinuteOfDay)
    {
        var createdAt = Local(1, 12);
        db.Organizations.Add(new OrganizationEntity
        {
            OrganizationId = TestIds.OrganizationId, Name = "Package Hours Org", CreatedAtUtc = createdAt
        });
        db.Branches.Add(new BranchEntity
        {
            BranchId = TestIds.BranchId, OrganizationId = TestIds.OrganizationId, Slug = "pkg-hours",
            Name = "CyberX", City = "Душанбе", PreferredTimeZone = "Asia/Dushanbe", CreatedAtUtc = createdAt
        });
        db.PlayerAccounts.Add(new PlayerAccountEntity
        {
            PlayerAccountId = PlayerAccountId, OrganizationId = TestIds.OrganizationId,
            HomeBranchId = TestIds.BranchId, DisplayName = "Игрок", PhoneNumber = "+992900000001",
            PreferredLocale = "ru", MarketingOptIn = false, IsActive = true, CreatedAtUtc = createdAt
        });
        db.PackageDefinitions.Add(new PackageDefinitionEntity
        {
            PackageDefinitionId = PackageDefinitionId, OrganizationId = TestIds.OrganizationId,
            BranchId = TestIds.BranchId, Name = "НОЧНОЙ ПАКЕТ 5Ч", CurrencyCode = "TJS", PriceMinorUnits = 4000,
            IncludedSeconds = 5 * 3600, BonusSeconds = 0, ExpiresAfterDays = 30, IsActive = true,
            AppliesFromMinuteOfDay = fromMinuteOfDay, AppliesToMinuteOfDay = toMinuteOfDay,
            CreatedAtUtc = createdAt
        });
        db.PlayerPackages.Add(new PlayerPackageEntity
        {
            PlayerPackageId = PlayerPackageId, PackageDefinitionId = PackageDefinitionId,
            OrganizationId = TestIds.OrganizationId, BranchId = TestIds.BranchId, PlayerAccountId = PlayerAccountId,
            Name = "НОЧНОЙ ПАКЕТ 5Ч", CurrencyCode = "TJS", PurchasedPriceMinorUnits = 4000,
            IncludedSeconds = 5 * 3600, BonusSeconds = 0, PurchasedAtUtc = createdAt,
            ExpiresAtUtc = createdAt.AddDays(60)
        });
        db.LedgerEntries.Add(new LedgerEntryEntity
        {
            LedgerEntryId = Guid.NewGuid(), OrganizationId = TestIds.OrganizationId,
            BranchId = TestIds.BranchId, PlayerAccountId = PlayerAccountId, PlayerPackageId = PlayerPackageId,
            EntryType = LedgerEntryTypeNames.PackagePurchase, AccountType = LedgerAccountTypeNames.PackageTime,
            AmountMinorUnits = 0, QuantitySeconds = 5 * 3600, CurrencyCode = "TJS", CreatedAtUtc = createdAt
        });
        await db.SaveChangesAsync();
    }

    private static SessionBillingService CreateBilling(PlatformDbContext db, DateTimeOffset now)
    {
        var timeProvider = new FixedTimeProvider(now);
        return new SessionBillingService(
            db,
            new EfTariffService(db, timeProvider),
            new AlwaysOpenShiftResolver(),
            new LoyaltyAccrualService(db, AlwaysEnabledOrganizationEntitlements.Instance),
            timeProvider);
    }

    private static Task<SessionBillingValidationResult> StartAsync(
        PlatformDbContext db, DateTimeOffset now, int durationMinutes) =>
        CreateBilling(db, now).ValidateStartAsync(
            TestIds.OrganizationId,
            TestIds.BranchId,
            PlayerAccountId,
            BillingModeNames.Package,
            tariffVersionId: null,
            PlayerPackageId,
            durationMinutes,
            CancellationToken.None);

    private static Task<SessionBillingValidationResult> ExtendAsync(
        SessionBillingService billing, DateTimeOffset currentEndUtc, int additionalMinutes) =>
        billing.ValidateExtendAsync(
            TestIds.OrganizationId,
            TestIds.BranchId,
            PlayerAccountId,
            BillingModeNames.Package,
            tariffVersionId: null,
            PlayerPackageId,
            additionalMinutes,
            currentEndUtc,
            CancellationToken.None);

    private static EfPackageService CreatePackageService(PlatformDbContext db) =>
        new(db, new AlwaysOpenShiftResolver(), new FixedTimeProvider(Local(21, 12)));

    private static CreatePackageDefinitionRequest CreateRequest(PackageHoursDto? hours) =>
        new(
            TestIds.OrganizationId,
            "Ночной пакет 5ч",
            new MoneyDto("TJS", 4000),
            5 * 3600,
            0,
            30,
            Guid.NewGuid().ToString("N"),
            hours);

    private static UpdatePackageDefinitionRequest UpdateRequest(PackageHoursDto? hours) =>
        new(
            TestIds.OrganizationId,
            "Ночной пакет 5ч",
            new MoneyDto("TJS", 4000),
            5 * 3600,
            0,
            30,
            IsActive: true,
            hours);

    private sealed class AlwaysOpenShiftResolver : IOpenShiftResolver
    {
        public Task<BillingCommandServiceResult<Guid>> GetOpenShiftIdAsync(
            Guid organizationId,
            Guid branchId,
            CancellationToken cancellationToken) =>
            Task.FromResult(BillingCommandServiceResult<Guid>.Ok(Guid.NewGuid()));
    }

    private sealed class FixedTimeProvider(DateTimeOffset now) : TimeProvider
    {
        public override DateTimeOffset GetUtcNow() => now;
    }
}
