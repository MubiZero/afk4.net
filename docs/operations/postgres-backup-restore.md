# PostgreSQL Backup And Restore Runbook

This runbook is the MVP baseline for AFK4 PostgreSQL backup and restore
rehearsal. It applies to the cloud Platform API database, including organizations,
branches, devices, sessions, ledger entries, POS, inventory, receipts, updates,
and audit records.

Do not commit database dumps, production connection strings, credentials,
certificates, signing keys, or restore logs containing secrets.

## Где лежат бэкапы сейчас (с 27.10.2026)

- **Расписание.** Coolify, прод-база `afk4-postgres-prod` (`production-release.md`), каждый час (`0 * * * *`, время сервера), `pg_dump` в своём формате (`.dmp`). Имя базы внутри, `afk4_staging`, и оно же в имени файла дампа: историческое, это боевые данные. Staging-база `afk4-postgres-staging` не бэкапится. Локально на сервере держится 24 копии, в R2: 30 дней.
- **Хранилище.** Cloudflare R2, бакет `afk4-db-backup`, хранилище Coolify `afk4-r2-backup` (`ovoq7l5tvsl9xyg37au3ytt0`). Ключ: отдельный токен R2 только на этот бакет (чтение и запись объектов). Чужие бакеты аккаунта ему отвечают 403, это проверено. Ключи S3 лежат в связке ключей macOS как `claude/afk4-r2-access-key-id` и `claude/afk4-r2-secret-access-key`, в репозитории их нет.
- **Шифрование.** R2 шифрует данные на диске. Отдельного шифрования дампа на нашей стороне нет.
- **Если бэкап встал.** Монитор `postgres-backup` (`uptime-monitoring.md`) пишет в Telegram, когда свежему дампу больше 3 часов или он вдвое меньше предыдущего.
- **Внимание к версии.** На проде Postgres 17. Дамп читает только `pg_restore` 17 или новее; версия 16 отвечает `unsupported version (1.16) in file header`.

Вернуть боевую базу после аварии: `incident.md`, «Восстановить базу прода».

Восстановить последний дамп в отдельную базу (не в рабочую):

```bash
ACC=$(secret get r2-account-id)
AUTH="$(secret get afk4-r2-access-key-id):$(secret get afk4-r2-secret-access-key)"
EP="https://$ACC.r2.cloudflarestorage.com/afk4-db-backup"
curl -s --aws-sigv4 "aws:amz:auto:s3" --user "$AUTH" "$EP?list-type=2"   # список: ключи и размеры
curl -s --aws-sigv4 "aws:amz:auto:s3" --user "$AUTH" -o afk4.dmp "$EP/<ключ из списка>"
createdb afk4_restore_check
pg_restore --no-owner --no-acl -d afk4_restore_check afk4.dmp
```

### Репетиции восстановления

| Дата | Дамп | Итог |
|---|---|---|
| 27.10.2026 | первый ежечасный дамп из R2, 29 МБ (`pg-dump-afk4_staging-1793113002-…dmp`) | Восстановлен в отдельную базу на Postgres 17.11 за 1 с, `pg_restore` без ошибок. 151 МБ, 122 таблицы, последняя миграция `20261027141843_AddOfflineJournalRecords`: совпадает с репозиторием. Нынешний код API на этой базе отвечает `/api/health/ready` → `ok`. Дамп и база удалены после проверки. |
| 22.12.2026 | ежечасный дамп прода с сервера, 37 МБ (`pg-dump-afk4_staging-1797937225-…dmp`), снят после выпуска `v2026.12.22.2` | Восстановлен в отдельную базу на Postgres 17.10 за 3 с, `pg_restore` без ошибок. 186 МБ, 120 таблиц, последняя миграция `20261220120000_AddPackageHours`. Число клубов, проводок, сессий и игроков совпало с продом. Код `main` на этой базе: `/api/health/ready` → `ok`, в журнале ошибок нет. Сам файл из R2 не скачивали: по журналу Coolify загружены все 720 копий за 30 дней. Дамп и база удалены. |

Повторять раз в месяц и после крупных миграций. Проверочный API запускать **без боевых ключей** почты, SMS, Telegram и банка: его фоновые задания работают и на восстановленной базе. 27.10 ключей не было, наружу ничего не ушло, строки очереди уведомлений не тронуты. Вне `Development` API без ключей сессий, шифрования и SMS не стартует: для такой проверки задать `Startup__AllowMissingSecrets=true`.

## Ключи сервера: вторая копия вне Coolify

Дамп без этих значений восстановит базу, но не сервис. Они живут в переменных `afk4-platform-api-prod`; вторую копию
держать в связке ключей (`secret set <имя> --stdin`, значение не выводить) и проверять при каждой репетиции
(`secret get <имя> >/dev/null && echo есть`).

| Переменная | Что пропадёт без неё | Имя копии |
|---|---|---|
| `Secrets__EncryptionKeyBase64` | банковские реквизиты клубов и 2FA администраторов платформы не расшифровать | `afk4-prod-secrets-key` |
| `Sessions__SigningPrivateKeyPem` | ПК клубов запомнили открытую половину при регистрации: перерегистрировать каждый | `afk4-prod-session-signing-key` |
| `DcGate__AdminSecret` | не подключить и не изменить приём онлайн-оплат | `afk4-prod-dcgate-admin` |
| `Sms__ApiToken`, `Notifications__Password` | нет SMS и писем (можно перевыпустить) | `afk4-prod-sms-token`, `afk4-prod-smtp-password` |
| `Telegram__BotToken`, `Contact__TelegramChatId` | нет отчётов владельцам и заявок с сайта (токен можно перевыпустить) | `afk4-prod-telegram-token` |
| `Push__ProjectId`, `Push__ClientEmail`, `Push__PrivateKey` | нет пушей (ключ можно выпустить в Firebase) | `afk4-prod-push-key` |
| `Media__S3__AccessKey`, `Media__S3__SecretKey` | не загрузить картинки (можно перевыпустить в MinIO) | `afk4-prod-media-key` |
| `AFK4_UPDATE_SIGNING_KEY_PEM` (секрет GitHub) | агенты на ПК не примут новые обновления | `afk4-update-signing-key` |

Полный список переменных: `deploy/coolify/staging.env.template`. Файлы клубов (MinIO `afk4-minio`) этим бэкапом не
покрыты.

## Scope

Use this runbook before production rollout and before destructive operational
maintenance.

Covered here:

- custom-format logical backups with `pg_dump`;
- restore rehearsal into a new database with `pg_restore`;
- EF migration script generation and staging rehearsal;
- post-restore smoke checks;
- retention and encryption expectations.

Not covered here:

- provider-specific managed backup APIs;
- point-in-time recovery automation;
- organization export tooling;
- direct destructive data repair scripts.

## Required Tools

Install PostgreSQL client tools on the operator or release machine:

```powershell
pg_dump --version
pg_restore --version
psql --version
```

Restore .NET tools from the repository root:

```powershell
& 'C:\Program Files\dotnet\dotnet.exe' tool restore
```

## Environment

Keep connection strings in the shell environment or a secret manager. Do not
write production secrets into scripts or docs.

Example local variables:

```powershell
$env:AFK4_BACKUP_SOURCE_URL = 'postgresql://postgres@localhost:5432/afk4_dev'
$env:AFK4_RESTORE_TARGET_URL = 'postgresql://postgres@localhost:5432/afk4_restore_rehearsal'
$backupRoot = 'D:\afk4-backups'
$timestamp = Get-Date -Format 'yyyyMMdd-HHmmss'
$backupPath = Join-Path $backupRoot "afk4-platform-$timestamp.dump"
```

Create the backup directory outside the repository:

```powershell
New-Item -ItemType Directory -Force -Path $backupRoot | Out-Null
```

## Scripted Rehearsal

Prefer the repository script for repeatable release rehearsals. It follows the
manual sequence below, redacts PostgreSQL URLs in console output, refuses to
place database dumps inside the repository, generates the EF migration script
under ignored `artifacts/`, restores into the rehearsal database, applies
pending migrations, and samples important table counts.

Run a dry run first to verify command planning without touching PostgreSQL:

```powershell
powershell -ExecutionPolicy Bypass -File scripts/rehearse-postgres-restore.ps1 `
  -DryRun
```

Then run the rehearsal with secret values supplied through environment
variables or a secret manager:

```powershell
$env:AFK4_BACKUP_SOURCE_URL = '<source PostgreSQL URL from secret manager>'
$env:AFK4_RESTORE_TARGET_URL = '<empty rehearsal PostgreSQL URL from secret manager>'

powershell -ExecutionPolicy Bypass -File scripts/rehearse-postgres-restore.ps1 `
  -BackupRoot 'D:\afk4-backups'
```

If the PostgreSQL client source/target values use libpq URLs but the EF
migration step needs an Npgsql connection string, pass the EF target
explicitly:

```powershell
powershell -ExecutionPolicy Bypass -File scripts/rehearse-postgres-restore.ps1 `
  -RestoreTargetUrl $env:AFK4_RESTORE_TARGET_URL `
  -EfRestoreTargetConnectionString 'Host=<host>;Port=<port>;Database=<restore-db>;Username=<user>;Password=<password>;SSL Mode=Disable;GSS Encryption Mode=Disable'
```

If PostgreSQL client tools are not in `PATH`, pass explicit paths:

```powershell
powershell -ExecutionPolicy Bypass -File scripts/rehearse-postgres-restore.ps1 `
  -PgDumpPath 'C:\Program Files\PostgreSQL\17\bin\pg_dump.exe' `
  -PgRestorePath 'C:\Program Files\PostgreSQL\17\bin\pg_restore.exe' `
  -PsqlPath 'C:\Program Files\PostgreSQL\17\bin\psql.exe'
```

If Docker is available but PostgreSQL client tools are not installed on the
release machine, run the PostgreSQL client commands through the official
PostgreSQL image:

```powershell
powershell -ExecutionPolicy Bypass -File scripts/rehearse-postgres-restore.ps1 `
  -PostgresClientMode docker `
  -PostgresDockerImage postgres:17-alpine
```

When the source or restore target is published on the Windows host as
`localhost` or `127.0.0.1`, the script automatically uses
`host.docker.internal` only for the containerized PostgreSQL client commands.
The .NET migration step still uses the original restore target URL from the
host process.

The script does not create the rehearsal database. Create an empty target
database through the provider console, `createdb`, Coolify, or a local
PostgreSQL admin workflow before running the real restore.

## Create A Backup

Run `pg_dump` in custom format:

```powershell
pg_dump `
  --format=custom `
  --no-owner `
  --no-privileges `
  --file $backupPath `
  $env:AFK4_BACKUP_SOURCE_URL
```

Verify the archive is readable:

```powershell
pg_restore --list $backupPath | Select-Object -First 20
Get-Item $backupPath | Select-Object FullName,Length,LastWriteTime
```

Production expectations:

- encrypt backups at rest;
- store backups outside the application host;
- restrict restore permission to trusted operators;
- keep a retention policy approved by the business owner;
- test restore at least before every production release that changes schema or
  financial/session behavior.

## Generate Migration Script

Generate the current EF migration script for staging review:

```powershell
& 'C:\Program Files\dotnet\dotnet.exe' ef migrations script `
  --project src/AFK4.Platform.Api/AFK4.Platform.Api.csproj `
  --startup-project src/AFK4.Platform.Api/AFK4.Platform.Api.csproj `
  --idempotent `
  --output artifacts/ef-migrations/afk4-platform-idempotent.sql
```

The generated script belongs under ignored `artifacts/`. Do not commit it
unless the team explicitly decides to version reviewed release SQL.

## Restore Rehearsal

Create an empty rehearsal database. The exact command depends on how the
PostgreSQL server is administered. Local example:

```powershell
createdb afk4_restore_rehearsal
```

Restore into the empty database:

```powershell
pg_restore `
  --clean `
  --if-exists `
  --no-owner `
  --no-privileges `
  --dbname $env:AFK4_RESTORE_TARGET_URL `
  $backupPath
```

If the database already contains data and `--clean` is used, confirm that the
target is a rehearsal database. Never run this restore command against
production.

Apply pending migrations to the restored rehearsal database:

```powershell
$env:ConnectionStrings__PlatformDatabase = $env:AFK4_RESTORE_TARGET_URL
& 'C:\Program Files\dotnet\dotnet.exe' ef database update `
  --project src/AFK4.Platform.Api/AFK4.Platform.Api.csproj `
  --startup-project src/AFK4.Platform.Api/AFK4.Platform.Api.csproj
```

## Post-Restore Smoke

Start the API against the restored database:

```powershell
$env:ConnectionStrings__PlatformDatabase = $env:AFK4_RESTORE_TARGET_URL
& 'C:\Program Files\dotnet\dotnet.exe' run `
  --project src/AFK4.Platform.Api/AFK4.Platform.Api.csproj `
  --urls http://localhost:5074
```

In another PowerShell window:

```powershell
Invoke-RestMethod http://localhost:5074/api/health
```

Then run authenticated smoke checks appropriate to the release:

- staff sign-in and refresh;
- branch floor-map read;
- device diagnostics read for a permissioned technician or manager;
- audit search read;
- report read/export for a branch with data;
- update rollout status read if update rows exist.

For data integrity, sample the restored database directly:

```powershell
psql $env:AFK4_RESTORE_TARGET_URL -c "select count(*) from ledger_entries;"
psql $env:AFK4_RESTORE_TARGET_URL -c "select count(*) from audit_records;"
psql $env:AFK4_RESTORE_TARGET_URL -c "select count(*) from devices;"
psql $env:AFK4_RESTORE_TARGET_URL -c "select count(*) from sessions;"
```

Audit and ledger records are append-only. Do not fix accidental destructive
mistakes by mutating historical rows. Represent business corrections with
voids, reversals, refunds, manual corrections, or follow-up audit records.

## Restore Decision Checklist

Before restoring production data:

- identify the exact incident and target restore timestamp or backup file;
- confirm the restore target and environment;
- preserve the current production database if possible before replacing it;
- confirm who approved downtime and who validates recovery;
- document commands, backup file hash, start/end time, and smoke results;
- keep credentials and generated logs in the approved secure location.

## Release Gate

Before production launch, AFK4 must have:

- at least one successful restore rehearsal from a fresh backup;
- a verified migration rehearsal against restored data;
- smoke evidence for health, auth, floor map, diagnostics, audit, reports, and
  update status;
- a retention and encryption policy for backups;
- a named operator responsible for restore execution.

