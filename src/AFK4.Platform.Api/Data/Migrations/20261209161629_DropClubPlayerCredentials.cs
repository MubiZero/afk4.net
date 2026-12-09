using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace AFK4.Platform.Api.Data.Migrations
{
    /// <inheritdoc />
    public partial class DropClubPlayerCredentials : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            // Код эти таблицы с прошлого релиза не читает: клубный вход игрока заменён входом по
            // аккаунту AFK4. DROP берёт блокировку на таблицу; lock_timeout не даёт миграции
            // встать в очередь за долгой транзакцией: лучше упасть при выкладке и повторить.
            migrationBuilder.Sql("SET LOCAL lock_timeout = '3s';");

            migrationBuilder.DropTable(
                name: "player_access_tokens");

            migrationBuilder.DropTable(
                name: "player_credentials");

            migrationBuilder.DropTable(
                name: "player_refresh_tokens");
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.CreateTable(
                name: "player_access_tokens",
                columns: table => new
                {
                    PlayerAccessTokenId = table.Column<Guid>(type: "uuid", nullable: false),
                    CreatedAtUtc = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false),
                    ExpiresAtUtc = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false),
                    OrganizationId = table.Column<Guid>(type: "uuid", nullable: false),
                    PlayerAccountId = table.Column<Guid>(type: "uuid", nullable: false),
                    RevokedAtUtc = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: true),
                    TokenHash = table.Column<byte[]>(type: "bytea", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_player_access_tokens", x => x.PlayerAccessTokenId);
                });

            migrationBuilder.CreateTable(
                name: "player_credentials",
                columns: table => new
                {
                    PlayerCredentialId = table.Column<Guid>(type: "uuid", nullable: false),
                    CreatedAtUtc = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false),
                    FailedLoginCount = table.Column<int>(type: "integer", nullable: false),
                    LockedUntilUtc = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: true),
                    OrganizationId = table.Column<Guid>(type: "uuid", nullable: false),
                    PasswordHash = table.Column<string>(type: "character varying(512)", maxLength: 512, nullable: true),
                    PhoneVerified = table.Column<bool>(type: "boolean", nullable: false),
                    PhoneVerifiedAtUtc = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: true),
                    PlayerAccountId = table.Column<Guid>(type: "uuid", nullable: false),
                    UpdatedAtUtc = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_player_credentials", x => x.PlayerCredentialId);
                });

            migrationBuilder.CreateTable(
                name: "player_refresh_tokens",
                columns: table => new
                {
                    PlayerRefreshTokenId = table.Column<Guid>(type: "uuid", nullable: false),
                    CreatedAtUtc = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false),
                    ExpiresAtUtc = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false),
                    OrganizationId = table.Column<Guid>(type: "uuid", nullable: false),
                    PlayerAccountId = table.Column<Guid>(type: "uuid", nullable: false),
                    RevokedAtUtc = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: true),
                    TokenHash = table.Column<byte[]>(type: "bytea", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_player_refresh_tokens", x => x.PlayerRefreshTokenId);
                });

            migrationBuilder.CreateIndex(
                name: "IX_player_access_tokens_PlayerAccountId_ExpiresAtUtc",
                table: "player_access_tokens",
                columns: new[] { "PlayerAccountId", "ExpiresAtUtc" });

            migrationBuilder.CreateIndex(
                name: "IX_player_access_tokens_TokenHash",
                table: "player_access_tokens",
                column: "TokenHash");

            migrationBuilder.CreateIndex(
                name: "IX_player_credentials_OrganizationId_PlayerAccountId",
                table: "player_credentials",
                columns: new[] { "OrganizationId", "PlayerAccountId" });

            migrationBuilder.CreateIndex(
                name: "IX_player_credentials_PlayerAccountId",
                table: "player_credentials",
                column: "PlayerAccountId",
                unique: true);

            migrationBuilder.CreateIndex(
                name: "IX_player_refresh_tokens_PlayerAccountId_ExpiresAtUtc",
                table: "player_refresh_tokens",
                columns: new[] { "PlayerAccountId", "ExpiresAtUtc" });

            migrationBuilder.CreateIndex(
                name: "IX_player_refresh_tokens_TokenHash",
                table: "player_refresh_tokens",
                column: "TokenHash");
        }
    }
}
