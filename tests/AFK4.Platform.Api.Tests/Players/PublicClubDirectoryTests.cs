using AFK4.Shared.Contracts.Branding;
using AFK4.Platform.Api.Data;
using AFK4.Platform.Api.Players;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Caching.Memory;

namespace AFK4.Platform.Api.Tests.Players;

/// <summary>
/// Общий список клубов открывает каждый игрок, выбирающий клуб, — его считают один раз на полминуты.
/// Поиск идёт мимо: строк поиска бесконечно много, держать их в памяти незачем.
/// </summary>
public sealed class PublicClubDirectoryTests
{
    private static readonly DateTimeOffset Now = DateTimeOffset.Parse("2026-09-26T12:00:00Z");

    [Fact]
    public async Task TheListIsSharedForHalfAMinute_ButASearchIsAlwaysFresh()
    {
        await using var db = NewContext();
        var cache = new MemoryCache(new MemoryCacheOptions());
        var options = new PublicClubDirectoryOptions();
        AddClub(db, "CyberX");
        await db.SaveChangesAsync();

        var first = await PublicClubDirectory.GetAsync(db, cache, options, null, Now, CancellationToken.None);
        AddClub(db, "Arena");
        await db.SaveChangesAsync();
        var second = await PublicClubDirectory.GetAsync(db, cache, options, "  ", Now, CancellationToken.None);
        var searched = await PublicClubDirectory.GetAsync(db, cache, options, "arena", Now, CancellationToken.None);

        Assert.Same(first, second);
        Assert.Single(second);
        Assert.Equal("Arena", Assert.Single(searched).Name);
    }

    [Fact]
    public async Task TheCheapestActiveTariff_IsThePriceFrom()
    {
        await using var db = NewContext();
        var organizationId = AddClub(db, "CyberX");
        db.TariffVersions.AddRange(
            Tariff(organizationId, 60_000, retired: false),
            Tariff(organizationId, 30_000, retired: true),
            Tariff(organizationId, 48_000, retired: false));
        await db.SaveChangesAsync();

        var entry = Assert.Single(await PublicClubDirectory.GetAsync(
            db, new MemoryCache(new MemoryCacheOptions()), new PublicClubDirectoryOptions { ListCacheDuration = TimeSpan.Zero },
            null, Now, CancellationToken.None));

        // Снятая с публикации версия дешевле, но на кассе её никто не назовёт.
        Assert.Equal(48_000, entry.PricePerHourFromMinorUnits);
        Assert.Equal("TJS", entry.CurrencyCode);
    }

    // Пока клуб не заполнил часы, гостю нечего объявлять: дефолт 10:00–22:00 говорил бы «закрыто» ночью.
    [Fact]
    public async Task UnfilledHours_AreNotReportedToGuests()
    {
        await using var db = NewContext();
        var organizationId = AddClub(db, "CyberX");
        db.Branches.Add(new BranchEntity
        {
            BranchId = Guid.NewGuid(), OrganizationId = organizationId, Slug = "main", Name = "Центр",
            City = "Душанбе", CreatedAtUtc = Now
        });
        await db.SaveChangesAsync();

        var entry = Assert.Single(await PublicClubDirectory.GetAsync(
            db, new MemoryCache(new MemoryCacheOptions()), new PublicClubDirectoryOptions { ListCacheDuration = TimeSpan.Zero },
            null, Now, CancellationToken.None));

        Assert.Empty(Assert.Single(entry.Places!).WorkingHours!);
    }

    [Fact]
    public async Task AHiddenClub_IsMissingFromTheListAndSearch_ButOpensByItsAddress()
    {
        await using var db = NewContext();
        AddClub(db, "Arena");
        var options = new PublicClubDirectoryOptions
        {
            ListCacheDuration = TimeSpan.Zero, HiddenOrganizationIds = [AddClub(db, "Demo")]
        };
        await db.SaveChangesAsync();

        Task<IReadOnlyList<OrganizationDirectoryEntryDto>> Get(string? query, string? slug = null) => PublicClubDirectory.GetAsync(
            db, new MemoryCache(new MemoryCacheOptions()), options, query, Now, CancellationToken.None, slug);

        Assert.Equal("Arena", Assert.Single(await Get(null)).Name);
        Assert.Empty(await Get("demo"));
        Assert.Equal("Demo", Assert.Single(await Get(null, "demo")).Name);
    }

    private static PlatformDbContext NewContext() =>
        new(new DbContextOptionsBuilder<PlatformDbContext>().UseInMemoryDatabase($"directory-{Guid.NewGuid()}").Options);

    private static Guid AddClub(PlatformDbContext db, string name)
    {
        var organizationId = Guid.NewGuid();
        db.Organizations.Add(new OrganizationEntity
        {
            OrganizationId = organizationId, Slug = name.ToLowerInvariant(), Name = name, Status = "active", CreatedAtUtc = Now
        });
        return organizationId;
    }

    private static TariffVersionEntity Tariff(Guid organizationId, long pricePerHour, bool retired) => new()
    {
        TariffVersionId = Guid.NewGuid(),
        OrganizationId = organizationId,
        BranchId = Guid.NewGuid(),
        PricePerHourMinorUnits = pricePerHour,
        CurrencyCode = "TJS",
        EffectiveFromUtc = Now.AddDays(-1),
        RetiredAtUtc = retired ? Now.AddHours(-1) : null
    };
}
