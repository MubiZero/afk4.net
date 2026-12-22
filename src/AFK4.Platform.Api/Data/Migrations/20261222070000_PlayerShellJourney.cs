using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace AFK4.Platform.Api.Data.Migrations
{
    /// <inheritdoc />
    public partial class PlayerShellJourney : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AddColumn<bool>(
                name: "HasAntiCheat",
                table: "catalog_games",
                type: "boolean",
                nullable: false,
                defaultValue: false);

            migrationBuilder.AddColumn<string>(
                name: "InGameAccess",
                table: "catalog_games",
                type: "character varying(32)",
                maxLength: 32,
                nullable: false,
                defaultValue: "auto");

            migrationBuilder.AddColumn<string>(
                name: "AfterSessionAction",
                table: "branch_protection_profiles",
                type: "character varying(32)",
                maxLength: 32,
                nullable: false,
                defaultValue: "none");

            migrationBuilder.AddColumn<string>(
                name: "KeepLauncherSignInsJson",
                table: "branch_protection_profiles",
                type: "text",
                nullable: false,
                defaultValue: "[]");

            migrationBuilder.AddColumn<string>(
                name: "PlayerSettingsJson",
                table: "branch_protection_profiles",
                type: "text",
                nullable: false,
                defaultValue: "[\"mouse\",\"sound\",\"keyboard\"]");

            migrationBuilder.AddColumn<bool>(
                name: "HasAntiCheat",
                table: "branch_games",
                type: "boolean",
                nullable: false,
                defaultValue: false);

            migrationBuilder.AddColumn<string>(
                name: "InGameAccess",
                table: "branch_games",
                type: "character varying(32)",
                maxLength: 32,
                nullable: false,
                defaultValue: "auto");

            migrationBuilder.CreateTable(
                name: "player_launcher_sign_ins",
                columns: table => new
                {
                    PlatformPersonId = table.Column<Guid>(type: "uuid", nullable: false),
                    Launcher = table.Column<string>(type: "character varying(32)", maxLength: 32, nullable: false),
                    Ciphertext = table.Column<string>(type: "text", nullable: false),
                    SizeBytes = table.Column<int>(type: "integer", nullable: false),
                    CapturedAtUtc = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false),
                    CapturedDeviceId = table.Column<Guid>(type: "uuid", nullable: false),
                    CapturedOrganizationId = table.Column<Guid>(type: "uuid", nullable: false),
                    CapturedBranchId = table.Column<Guid>(type: "uuid", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_player_launcher_sign_ins", x => new { x.PlatformPersonId, x.Launcher });
                });

            migrationBuilder.CreateTable(
                name: "player_shell_preferences",
                columns: table => new
                {
                    PlatformPersonId = table.Column<Guid>(type: "uuid", nullable: false),
                    MouseSpeed = table.Column<int>(type: "integer", nullable: true),
                    MouseAcceleration = table.Column<bool>(type: "boolean", nullable: true),
                    MouseSwapButtons = table.Column<bool>(type: "boolean", nullable: true),
                    DoubleClickMs = table.Column<int>(type: "integer", nullable: true),
                    Volume = table.Column<int>(type: "integer", nullable: true),
                    MicMuted = table.Column<bool>(type: "boolean", nullable: true),
                    KeyboardLayout = table.Column<string>(type: "character varying(8)", maxLength: 8, nullable: true),
                    Locale = table.Column<string>(type: "character varying(8)", maxLength: 8, nullable: true),
                    FavoriteGamesJson = table.Column<string>(type: "text", nullable: false),
                    RecentGamesJson = table.Column<string>(type: "text", nullable: false),
                    RememberLauncherSignIns = table.Column<bool>(type: "boolean", nullable: false),
                    UpdatedAtUtc = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_player_shell_preferences", x => x.PlatformPersonId);
                });
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropTable(
                name: "player_launcher_sign_ins");

            migrationBuilder.DropTable(
                name: "player_shell_preferences");

            migrationBuilder.DropColumn(
                name: "HasAntiCheat",
                table: "catalog_games");

            migrationBuilder.DropColumn(
                name: "InGameAccess",
                table: "catalog_games");

            migrationBuilder.DropColumn(
                name: "AfterSessionAction",
                table: "branch_protection_profiles");

            migrationBuilder.DropColumn(
                name: "KeepLauncherSignInsJson",
                table: "branch_protection_profiles");

            migrationBuilder.DropColumn(
                name: "PlayerSettingsJson",
                table: "branch_protection_profiles");

            migrationBuilder.DropColumn(
                name: "HasAntiCheat",
                table: "branch_games");

            migrationBuilder.DropColumn(
                name: "InGameAccess",
                table: "branch_games");
        }
    }
}
