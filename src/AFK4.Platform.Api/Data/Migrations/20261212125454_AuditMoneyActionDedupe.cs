using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace AFK4.Platform.Api.Data.Migrations
{
    /// <inheritdoc />
    public partial class AuditMoneyActionDedupe : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AddColumn<string>(
                name: "IdempotencyKeyHash",
                table: "money_action_requests",
                type: "character varying(128)",
                maxLength: 128,
                nullable: true);

            migrationBuilder.CreateIndex(
                name: "IX_money_action_requests_BranchId_IdempotencyKeyHash",
                table: "money_action_requests",
                columns: new[] { "BranchId", "IdempotencyKeyHash" },
                unique: true,
                filter: "\"IdempotencyKeyHash\" IS NOT NULL AND \"State\" = 'pending'");
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropIndex(
                name: "IX_money_action_requests_BranchId_IdempotencyKeyHash",
                table: "money_action_requests");

            migrationBuilder.DropColumn(
                name: "IdempotencyKeyHash",
                table: "money_action_requests");
        }
    }
}
