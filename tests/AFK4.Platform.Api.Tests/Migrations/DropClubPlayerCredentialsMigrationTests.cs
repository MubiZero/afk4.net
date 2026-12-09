namespace AFK4.Platform.Api.Tests.Migrations;

/// <summary>
/// Таблицы клубного входа игрока (пароль и токены клуба) на настоящей PostgreSQL исчезают вместе
/// с миграцией и возвращаются при откате. In-memory провайдер миграций не исполняет.
/// </summary>
public sealed class DropClubPlayerCredentialsMigrationTests
{
    private const string PreviousMigration = "GrantSupportPhoneChange";
    private const string ThisMigration = "DropClubPlayerCredentials";

    private static readonly string[] Tables = ["player_credentials", "player_access_tokens", "player_refresh_tokens"];

    [MigrationPostgresFact]
    public async Task Up_RemovesTheClubLoginTables_AndDownBringsThemBack()
    {
        await using var schema = await MigrationSchema.CreateAsync("drop_club_player_credentials");
        await schema.MigrateToAsync(PreviousMigration);
        foreach (var table in Tables)
        {
            Assert.Equal("1", await schema.ScalarAsync(TableExistsSql(table)));
        }

        await schema.MigrateToAsync(ThisMigration);

        foreach (var table in Tables)
        {
            Assert.Equal("0", await schema.ScalarAsync(TableExistsSql(table)));
        }

        await schema.MigrateToAsync(PreviousMigration);

        foreach (var table in Tables)
        {
            Assert.Equal("1", await schema.ScalarAsync(TableExistsSql(table)));
        }
    }

    private static string TableExistsSql(string table) => $"""
        SELECT count(*)::text FROM information_schema.tables
        WHERE table_schema = current_schema() AND table_name = '{table}'
        """;
}
