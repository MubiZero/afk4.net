# Прод и staging: как выходит релиз

С 09.12.2026 среды разделены. Клубы и приложения ходят в прод, разработка проверяется на staging.

| | Прод | Staging |
|---|---|---|
| API | `https://api.afk4.net`, Coolify `afk4-platform-api-prod` | `https://api.staging.afk4.net`, `afk4-platform-api-staging` |
| Platform Control | `https://platform.afk4.net`, `afk4-platform-control-prod` | `https://platform.staging.afk4.net`, `afk4-platform-control-staging` |
| База | `afk4-postgres-prod`, ежечасный бэкап в R2 (`postgres-backup-restore.md`) | `afk4-postgres-staging`, без бэкапа |
| Код | ветка `production` | ветка `main` |
| Выкладка | тег `vГГГГ.ММ.ДД`, утром в 06:00 по Душанбе | каждый мерж в `main` |

Прод остался на прежних адресах, поэтому клиенты (агент, оболочка ПК, мастер установки, приложение игрока, сайт)
перенастраивать не пришлось. Обе среды живут на одном сервере Coolify. `ASPNETCORE_ENVIRONMENT` у обеих `Staging`:
`Production` отключает адреса разработчика в CORS, это отдельное решение.

## Выпустить релиз

1. Убедиться, что нужный коммит `main` выкатился на staging и проверен там.
2. Поставить тег на этот коммит: `git tag v2026.12.10 <commit> && git push origin v2026.12.10`. Второй релиз за день:
   `v2026.12.10.2`.
3. В 06:00 по Душанбе `Coolify Production Deploy` (`.github/workflows/coolify-production-deploy.yml`) передвинет ветку
   `production` на самый свежий тег, выкатит API (миграции применяются при старте), проверит `/api/health` и выкатит
   Platform Control. Тег не на `main` workflow отвергает.

Срочно, не дожидаясь утра: запустить этот workflow вручную (Actions → Run workflow), можно с конкретным тегом.

## Откатить

Запустить workflow вручную с прежним тегом: ветка `production` вернётся на него, и Coolify выкатит старый код. Схема
базы назад не откатывается, поэтому миграции пишутся по правилу expand/contract: старая версия обязана работать на
новой схеме, а удаление столбцов и таблиц идёт отдельным релизом позже.

## Чем staging отличается от прода

Staging получает те же переменные, что прод, кроме:

- своих адресов, базы и `Secrets__EncryptionKeyBase64`;
- платежей (`DcGate__*`): вебхук банка у прода один;
- Telegram (`Telegram__*`, `Contact__*`): один бот не обслуживает два сервера;
- медиа (`Media__*`): уборщик осиротевших файлов staging стёр бы картинки прода, общий бакет недопустим.

Ключ подписи сессий (`Sessions__SigningPrivateKeyPem`) у сред общий: агент проверяет аренду публичным ключом, вшитым в
пакет, и отдельный ключ потребовал бы отдельной сборки клиентов под staging. SMS, пуши и почта на staging настоящие.

## Переменные GitHub

| Переменная | Значение |
|---|---|
| `COOLIFY_STAGING_APP_UUID` | API staging |
| `AFK4_STAGING_PLATFORM_BASE_URL` | `https://api.staging.afk4.net` |
| `COOLIFY_PRODUCTION_APP_UUID` | API прода |
| `COOLIFY_PRODUCTION_CONTROL_APP_UUID` | Platform Control прода |
| `AFK4_PRODUCTION_PLATFORM_BASE_URL` | `https://api.afk4.net` |

Выпуск клиентских пакетов (`client-packages.yml`, `package-smoke.yml`) по-прежнему зовёт свои переменные
`AFK4_STAGING_ORGANIZATION_ID`, `AFK4_STAGING_MINIO_*`, `AFK4_STAGING_UPDATE_PUBLIC_BASE_URI`: исторически они
указывают на прод (организацию, бакет обновлений `afk4-updates-staging` и адрес `updates.afk4.net`). Переименовать их:
отдельная правка.
