# Прод и staging: как выходит релиз

С 09.12.2026 среды разделены. Клубы и приложения ходят в прод, разработка проверяется на staging.

| | Прод | Staging |
|---|---|---|
| API | `https://api.afk4.net`, Coolify `afk4-platform-api-prod` | `https://api.staging.afk4.net`, `afk4-platform-api-staging` |
| Platform Control | `https://platform.afk4.net`, `afk4-platform-control-prod` | `https://platform.staging.afk4.net`, `afk4-platform-control-staging` |
| Веб-Панель (вход поддержки) | `https://panel.afk4.net`, `afk4-organization-admin-web-prod` | `https://panel.staging.afk4.net`, `afk4-organization-admin-web-staging` |
| База | `afk4-postgres-prod`, ежечасный бэкап в R2 (`postgres-backup-restore.md`) | `afk4-postgres-staging`, без бэкапа |
| Медиа | бакет `afk4-media-staging` (имя историческое) | бакет `afk4-staging-media` |
| `ASPNETCORE_ENVIRONMENT` | `Production`: адреса разработчика в CORS выключены | `Staging` |
| Код | ветка `production` | ветка `main` |
| Выкладка | тег `vГГГГ.ММ.ДД`, утром в 06:00 по Душанбе | каждый мерж в `main` |
| Установщик Панели (ссылка в ответе 426) | `organization-admin/internal/latest/…` | `organization-admin/internal/main/…` |

Прод остался на прежних адресах, поэтому клиенты (агент, оболочка ПК, мастер установки, приложение игрока, сайт)
перенастраивать не пришлось. Обе среды живут на одном сервере Coolify и делят хранилище `afk4-minio`
(`updates.afk4.net`): у каждой свой бакет медиа и свой ключ к нему, пакеты обновлений общие.

## Выпустить релиз

1. Убедиться, что нужный коммит `main` выкатился на staging и проверен там.
2. Поставить тег на этот коммит: `git tag v2026.12.10 <commit> && git push origin v2026.12.10`. Второй релиз за день:
   `v2026.12.10.2`.
3. В 06:00 по Душанбе `Coolify Production Deploy` (`.github/workflows/coolify-production-deploy.yml`; GitHub запускает его
   после полуночи, часы до 06:00 он ждёт сам) передвинет ветку
   `production` на самый свежий тег, выкатит API (миграции применяются при старте), дождётся в `/api/health` коммита
   выпуска и `/api/health/ready`, выкатит Platform Control и веб-Панель и переставит установщик Панели `latest` на сборку
   `Package Smoke`, вошедшую в выпуск. Тег не на `main` workflow отвергает.
4. Последним шагом коммит записывается в ветку `production-deployed`. Пока выпуск не дошёл до конца, записи нет:
   следующим утром он повторится, а о падении придёт сообщение в Telegram.

Срочно, не дожидаясь утра: запустить этот workflow вручную (Actions → Run workflow), можно с конкретным тегом.

## Служебные клубы в каталоге

Тестовые клубы прода не показываются в списке и поиске клубов: их номера перечислены в переменных
`PublicClubDirectory__HiddenOrganizationIds__0`, `__1` и далее у `afk4-platform-api-prod`. По прямому адресу они
открываются.

## Откатить

Запустить workflow вручную с прежним тегом: ветка `production` вернётся на него, Coolify выкатит старый код, а
установщик Панели вернётся к сборке того выпуска.

Откат держится: workflow ставит ветку `release-hold` на самый новый тег, и запуски без тега (утренний, воркер
Cloudflare, кнопка Run workflow с пустым полем) не выкатывают ничего, что не новее. Удержание снимается само, когда
выходит тег с исправлением, или ручным запуском с явным названием самого нового тега. Ручной запуск с тегом, который уже
целиком выкачен (пересборка после смены переменных), удержание не ставит и не снимает.

Схема
базы назад не откатывается, поэтому миграции пишутся по правилу expand/contract: старая версия обязана работать на
новой схеме, а удаление столбцов и таблиц идёт отдельным релизом позже.

## Что должно быть настроено

- Coolify, `afk4-platform-api-prod`: включено «Include Source Commit in Build», чтобы `/api/health` отдавал коммит.
  Без этого выпуск пройдёт, но в журнале останется предупреждение «running version is unverified».
- Coolify, веб-Панель прода и staging: build-аргумент `VITE_SETUP_INSTALLER_URL` с прямой ссылкой на установщик. Пусто:
  Панель отсылает на `https://afk4.net/download.html`.
- GitHub, секреты `AFK4_ALERT_TELEGRAM_BOT_TOKEN` и `AFK4_ALERT_TELEGRAM_CHAT_ID`: сообщение об упавшем выпуске.

Если что-то сломалось: [`incident.md`](incident.md).

## Чем staging отличается от прода

Staging получает те же переменные, что прод, кроме:

- своих адресов, базы, `Secrets__EncryptionKeyBase64` и ключа подписи сессий `Sessions__SigningPrivateKeyPem` (агент
  получает публичную половину от своего API при регистрации, отдельной сборки клиентов не нужно);
- своего бакета медиа и ключа с доступом только к нему: уборщик осиротевших файлов стирает всё, чего нет в его базе, и
  на общем бакете стёр бы картинки прода;
- платежей (`DcGate__*`): вебхук банка у прода один;
- Telegram (`Telegram__*`, `Contact__*`): один токен бота не обслуживает два сервера. Включить на staging: завести
  отдельного бота у BotFather и задать его токен.

SMS, пуши и почта на staging настоящие.

## Переменные GitHub

| Имя | Что это |
|---|---|
| `COOLIFY_STAGING_APP_UUID`, `AFK4_STAGING_PLATFORM_BASE_URL` | API staging и его адрес |
| `COOLIFY_PRODUCTION_APP_UUID`, `COOLIFY_PRODUCTION_CONTROL_APP_UUID`, `COOLIFY_PRODUCTION_PANEL_APP_UUID`, `AFK4_PRODUCTION_PLATFORM_BASE_URL` | API, Platform Control и веб-Панель прода, адрес API |
| `AFK4_PRODUCTION_ORGANIZATION_ID`, `AFK4_PRODUCTION_BRANCH_ID` | организация и филиал прода, на которых `package-smoke.yml` проверяет Панель |
| `AFK4_UPDATE_ARTIFACTS_S3_ENDPOINT`, `AFK4_UPDATE_ARTIFACTS_S3_BUCKET`, `AFK4_UPDATE_PUBLIC_BASE_URI` | хранилище пакетов обновлений |
| секреты `AFK4_UPDATE_ARTIFACTS_S3_ACCESS_KEY`, `AFK4_UPDATE_ARTIFACTS_S3_SECRET_KEY` | ключ MinIO `afk4-ci-updates`: только бакет обновлений, не root |
