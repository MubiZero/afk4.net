using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace AFK4.Platform.Api.Data.Migrations
{
    /// <inheritdoc />
    public partial class TariffPricePerHour : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.RenameColumn(
                name: "PricePerMinuteMinorUnits",
                table: "tariff_versions",
                newName: "PricePerHourMinorUnits");

            // Было за минуту, стало за час: цены существующих тарифов не меняются.
            migrationBuilder.Sql("UPDATE tariff_versions SET \"PricePerHourMinorUnits\" = \"PricePerHourMinorUnits\" * 60;");
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.Sql("UPDATE tariff_versions SET \"PricePerHourMinorUnits\" = (\"PricePerHourMinorUnits\" + 30) / 60;");

            migrationBuilder.RenameColumn(
                name: "PricePerHourMinorUnits",
                table: "tariff_versions",
                newName: "PricePerMinuteMinorUnits");
        }
    }
}
