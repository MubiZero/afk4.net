using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace AFK4.Platform.Api.Data.Migrations
{
    /// <inheritdoc />
    public partial class NormalizeFrontDeskPhones : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            // Стойка хранила номер карточки как набрали («+992 93 000 00 00»), а вход по телефону
            // ищет канон («+992930000000»): такую карточку он не находил, заводил вторую, и деньги
            // человека делились надвое. Здесь номера приводятся к тому же правилу, что у
            // PhoneNumberNormalizer: только цифры, девять цифр — таджикский мобильный без кода,
            // правдоподобный номер — от 11 до 15 цифр. Неправдоподобный остаётся как был.
            //
            // Две карточки клуба, ставшие одним номером, не сливаются: слить — значит двигать
            // деньги. Обе остаются; при входе берётся та, за которой человек играл последней
            // (EfPlayerClubMembershipService), уникального индекса на номер нет. Сколько таких
            // номеров, миграция сообщает NOTICE в журнал выкладки.
            //
            // Меняются только строки не в каноне, блокировки строчные; lock_timeout не даёт
            // миграции встать в очередь за долгой транзакцией кассы: лучше упасть и повторить.
            // ponytail: одно UPDATE на всю таблицу — на пилоте карточек тысячи; при сотнях тысяч
            // неканонических номеров переделать на пачки по 5 000 вне транзакции.
            migrationBuilder.Sql("""
                SET LOCAL lock_timeout = '3s';
                SET LOCAL statement_timeout = '60s';

                DO $$
                DECLARE
                    normalized_cards bigint;
                    shared_numbers bigint;
                BEGIN
                    UPDATE player_accounts AS card
                    SET "PhoneNumber" = '+' || fixed.digits
                    FROM (
                        SELECT "PlayerAccountId",
                               CASE WHEN length(raw.digits) = 9 THEN '992' || raw.digits ELSE raw.digits END AS digits
                        FROM (
                            SELECT "PlayerAccountId", regexp_replace("PhoneNumber", '[^0-9]', '', 'g') AS digits
                            FROM player_accounts
                            WHERE "PhoneNumber" IS NOT NULL
                        ) AS raw
                    ) AS fixed
                    WHERE card."PlayerAccountId" = fixed."PlayerAccountId"
                      AND length(fixed.digits) BETWEEN 11 AND 15
                      AND card."PhoneNumber" <> '+' || fixed.digits;
                    GET DIAGNOSTICS normalized_cards = ROW_COUNT;

                    SELECT count(*) INTO shared_numbers
                    FROM (
                        SELECT 1
                        FROM player_accounts
                        WHERE "PhoneNumber" IS NOT NULL
                        GROUP BY "OrganizationId", "PhoneNumber"
                        HAVING count(*) > 1
                    ) AS shared;

                    RAISE NOTICE 'NormalizeFrontDeskPhones: % cards normalized; % club phone numbers belong to several cards (kept apart, money not merged)',
                        normalized_cards, shared_numbers;
                END $$;

                SET LOCAL statement_timeout TO DEFAULT;
                SET LOCAL lock_timeout TO DEFAULT;
                """);
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            // Набранную форму номера не восстановить, да и незачем: канон читают все версии кода.
        }
    }
}
