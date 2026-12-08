using AFK4.Platform.Api.Billing;
using AFK4.Platform.Api.Data;
using AFK4.Platform.Api.Tests.Identity;
using AFK4.Shared.Contracts.Billing;
using AFK4.Shared.Contracts.Players;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;

namespace AFK4.Platform.Api.Tests.Players;

/// <summary>
/// Номер подшитой карточки принадлежит человеку: он доказан SMS. Стойка, сменив его, развела бы
/// карточку и личность, и следующий вход искал бы деньги по другому номеру.
/// </summary>
public sealed class CounterCardPhoneTests
{
    [Fact]
    public async Task LinkedCard_WithAnotherPhone_IsRefused_AndKeepsEverything()
    {
        await using var factory = new PlatformApiFactory();
        var (club, card) = await AddLinkedCardAsync(factory, "+992900000540");

        var result = await UpdateAsync(factory, club, card, "Фаррух с PS5", "+992900000541");

        Assert.True(result.Conflict);
        Assert.Equal(PlayerCardErrorCodeNames.PhoneOwnedByPerson, result.Code);
        var stored = await LoadAsync(factory, card);
        Assert.Equal("+992900000540", stored.PhoneNumber);
        Assert.Equal("Фаррух", stored.DisplayName);
    }

    /// <summary>Имя карточки клубное: стойка меняет его и у подшитой карточки.</summary>
    [Fact]
    public async Task LinkedCard_SamePhoneWrittenDifferently_IsAccepted_AndTheNameChanges()
    {
        await using var factory = new PlatformApiFactory();
        var (club, card) = await AddLinkedCardAsync(factory, "+992900000542");

        var result = await UpdateAsync(factory, club, card, "Фаррух с PS5", "90 000 05 42");

        Assert.True(result.Succeeded);
        var stored = await LoadAsync(factory, card);
        Assert.Equal("Фаррух с PS5", stored.DisplayName);
        Assert.Equal("+992900000542", stored.PhoneNumber);
    }

    [Fact]
    public async Task CardWithoutAPerson_ChangesItsPhoneAsBefore()
    {
        await using var factory = new PlatformApiFactory();
        var club = await PlayerClubMembershipServiceTests.AddClubWithBranchAsync(factory);
        var card = await PlayerClubMembershipServiceTests.AddCounterCardAsync(factory, club, "+992900000543", "Фаррух");

        var result = await UpdateAsync(factory, club, card, "Фаррух", "+992900000544");

        Assert.True(result.Succeeded);
        Assert.Equal("+992900000544", (await LoadAsync(factory, card)).PhoneNumber);
    }

    private static async Task<(PlayerClubMembershipServiceTests.SeededClub Club, Guid Card)> AddLinkedCardAsync(
        PlatformApiFactory factory, string phone)
    {
        var person = await PlatformPersonTestData.AddPersonAsync(factory, phone);
        var club = await PlayerClubMembershipServiceTests.AddClubWithBranchAsync(factory);
        var card = await PlayerClubMembershipServiceTests.AddCounterCardAsync(factory, club, phone, "Фаррух");
        await using var scope = factory.Services.CreateAsyncScope();
        var db = scope.ServiceProvider.GetRequiredService<PlatformDbContext>();
        (await db.PlayerAccounts.SingleAsync(account => account.PlayerAccountId == card))
            .PlatformPersonId = person.PlatformPersonId;
        await db.SaveChangesAsync();
        return (club, card);
    }

    private static async Task<BillingCommandServiceResult<PlayerAccountDto>> UpdateAsync(
        PlatformApiFactory factory,
        PlayerClubMembershipServiceTests.SeededClub club,
        Guid card,
        string displayName,
        string phone)
    {
        await using var scope = factory.Services.CreateAsyncScope();
        return await scope.ServiceProvider.GetRequiredService<EfBillingCommandService>()
            .UpdatePlayerAccountAsync(
                club.BranchId,
                Guid.Empty,
                card,
                new UpdatePlayerAccountRequest(club.OrganizationId, displayName, phone),
                CancellationToken.None);
    }

    private static async Task<PlayerAccountEntity> LoadAsync(PlatformApiFactory factory, Guid card)
    {
        await using var scope = factory.Services.CreateAsyncScope();
        return await scope.ServiceProvider.GetRequiredService<PlatformDbContext>().PlayerAccounts
            .AsNoTracking()
            .SingleAsync(account => account.PlayerAccountId == card);
    }
}
