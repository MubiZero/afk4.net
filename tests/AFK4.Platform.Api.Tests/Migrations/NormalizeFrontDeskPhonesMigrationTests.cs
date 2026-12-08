namespace AFK4.Platform.Api.Tests.Migrations;

/// <summary>
/// Номера карточек, которые стойка хранила как набрали, на настоящей PostgreSQL приводятся к тому
/// же канону, по которому их ищет вход по телефону. In-memory провайдер миграций не исполняет.
/// </summary>
public sealed class NormalizeFrontDeskPhonesMigrationTests
{
    private const string PreviousMigration = "TariffPricePerHour";
    private const string ThisMigration = "NormalizeFrontDeskPhones";

    private static readonly Guid Organization = Guid.Parse("aaaaaaaa-0000-0000-0000-000000000001");
    private static readonly Guid Branch = Guid.Parse("bbbbbbbb-0000-0000-0000-000000000001");

    [MigrationPostgresFact]
    public async Task Up_StoresTheNumberTheSignInLooksFor_AndLeavesTheRestAlone()
    {
        await using var schema = await MigrationSchema.CreateAsync("normalize_front_desk_phones");
        await schema.MigrateToAsync(PreviousMigration);
        var spaced = await InsertCardAsync(schema, "+992 90 000-05-31");
        var local = await InsertCardAsync(schema, "(90) 000 05 32");
        var canonical = await InsertCardAsync(schema, "+992900000533");
        var garbage = await InsertCardAsync(schema, "12-34");
        var none = await InsertCardAsync(schema, null);

        await schema.MigrateToAsync(ThisMigration);

        Assert.Equal("+992900000531", await PhoneAsync(schema, spaced));
        Assert.Equal("+992900000532", await PhoneAsync(schema, local));
        Assert.Equal("+992900000533", await PhoneAsync(schema, canonical));
        // Номер стойка не проверяет: огрызок не выдумывается в «канон», а остаётся как ввели.
        Assert.Equal("12-34", await PhoneAsync(schema, garbage));
        Assert.Equal(string.Empty, await PhoneAsync(schema, none));
    }

    /// <summary>
    /// Две карточки клуба, ставшие одним номером, — это, скорее всего, один человек с деньгами на
    /// обеих. Слить их значит двигать деньги, поэтому обе остаются, каждая со своим журналом.
    /// </summary>
    [MigrationPostgresFact]
    public async Task Up_KeepsBothCardsThatBecomeOneNumber()
    {
        await using var schema = await MigrationSchema.CreateAsync("normalize_front_desk_phones_shared");
        await schema.MigrateToAsync(PreviousMigration);
        var typed = await InsertCardAsync(schema, "+992 90 000 05 34");
        var signedIn = await InsertCardAsync(schema, "+992900000534");

        await schema.MigrateToAsync(ThisMigration);

        Assert.Equal("+992900000534", await PhoneAsync(schema, typed));
        Assert.Equal("+992900000534", await PhoneAsync(schema, signedIn));
        Assert.Equal("2", await schema.ScalarAsync("SELECT count(*) FROM player_accounts"));
    }

    private static async Task<Guid> InsertCardAsync(MigrationSchema schema, string? phoneNumber)
    {
        var playerAccountId = Guid.NewGuid();
        var phone = phoneNumber is null ? "NULL" : $"'{phoneNumber}'";
        await schema.ExecuteAsync($"""
            INSERT INTO player_accounts (
                "PlayerAccountId", "OrganizationId", "HomeBranchId", "DisplayName", "PhoneNumber",
                "IsActive", "MarketingOptIn", "CreatedFromApp", "CreatedAtUtc")
            VALUES (
                '{playerAccountId}', '{Organization}', '{Branch}', 'Гость', {phone},
                true, false, false, '2026-12-01T10:00:00Z');
            """);
        return playerAccountId;
    }

    private static Task<string> PhoneAsync(MigrationSchema schema, Guid playerAccountId) =>
        schema.ScalarAsync($"""SELECT "PhoneNumber" FROM player_accounts WHERE "PlayerAccountId" = '{playerAccountId}'""");
}
