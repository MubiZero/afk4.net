using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace AFK4.Platform.Api.Data.Migrations
{
    /// <summary>
    /// Канал клуба становится переопределением: null значит «как при установке ПК». До этой миграции
    /// поле хранилось, но проверка обновлений его не читала, поэтому прежние значения сбрасываются:
    /// иначе выбранный когда-то для пробы канал молча включился бы на всех ПК клуба.
    /// </summary>
    public partial class OrganizationUpdateChannelFollowsInstall : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AlterColumn<string>(
                name: "UpdateChannel",
                table: "organizations",
                type: "text",
                nullable: true,
                oldClrType: typeof(string),
                oldType: "text");

            migrationBuilder.Sql("UPDATE organizations SET \"UpdateChannel\" = NULL;");
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.Sql("UPDATE organizations SET \"UpdateChannel\" = 'stable' WHERE \"UpdateChannel\" IS NULL;");

            migrationBuilder.AlterColumn<string>(
                name: "UpdateChannel",
                table: "organizations",
                type: "text",
                nullable: false,
                defaultValue: "stable",
                oldClrType: typeof(string),
                oldType: "text",
                oldNullable: true);
        }
    }
}
