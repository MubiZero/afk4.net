using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace AFK4.Platform.Api.Data.Migrations
{
    /// <summary>
    /// Канал клуба становится переопределением: пустая строка значит «как при установке ПК» (не null, чтобы
    /// прошлая версия сервера читала таблицу и после отката выпуска). До этой миграции
    /// поле хранилось, но проверка обновлений его не читала, поэтому прежние значения сбрасываются:
    /// иначе выбранный когда-то для пробы канал молча включился бы на всех ПК клуба.
    /// </summary>
    public partial class OrganizationUpdateChannelFollowsInstall : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.Sql("UPDATE organizations SET \"UpdateChannel\" = '';");
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.Sql("UPDATE organizations SET \"UpdateChannel\" = 'stable' WHERE \"UpdateChannel\" = '';");
        }
    }
}
