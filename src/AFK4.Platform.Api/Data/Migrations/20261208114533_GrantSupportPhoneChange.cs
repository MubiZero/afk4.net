using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace AFK4.Platform.Api.Data.Migrations
{
    /// <inheritdoc />
    public partial class GrantSupportPhoneChange : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            // Право сменить номер игроку появилось в каталоге роли «Поддержка» позже самой роли, а сидер
            // существующую роль не трогает (её состав правит панель). Без этой разовой выдачи поддержка
            // на уже развёрнутых базах не видела бы кнопку. Повторный запуск и уже выданное право не мешают.
            migrationBuilder.Sql("""
                INSERT INTO platform_role_permissions ("PlatformRolePermissionId", "RoleName", "PermissionName")
                SELECT gen_random_uuid(), role."RoleName", 'platform.people.phone.change'
                FROM platform_roles AS role
                WHERE role."RoleName" = 'platform_support'
                ON CONFLICT ("RoleName", "PermissionName") DO NOTHING;
                """);
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            // Ничего не отзываем: право могли выдать и руками в панели, откат миграции не должен его снимать.
        }
    }
}
