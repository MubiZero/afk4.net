# Coolify Staging Deploy Runbook

This runbook creates the AFK4 staging backend on a Linux VPS managed by
Coolify (`api.staging.afk4.net`, `afk4-platform-api-staging`). Production
release mechanics live separately in `docs/operations/production-release.md`.
Organization Admin (`AFK4.OrganizationAdmin.App`), Agent Service, Setup Wizard,
and Player Shell remain Windows client runtimes and are not deployed as Linux
services (an additional web build of Organization Admin lives at
`panel.staging.afk4.net` / `panel.afk4.net` for support mode).

Do not commit secrets, filled environment files, database dumps, generated
migration SQL, certificates, signing keys, or Coolify tokens.

## Scope

Included:

- Platform API container built by Coolify from this repository;
- PostgreSQL as the staging source of truth;
- externalized environment variables and secrets;
- controlled EF migration procedure;
- health and smoke verification;
- basic rollback and diagnostics.

Not included:

- local club server;
- customer browser operational admin as the primary club UI;
- Linux services for Organization Admin, Agent Service, or Player Shell;
- production-grade backup retention, PITR, or monitoring automation (hourly
  R2 backups and restore drills live in `docs/operations/postgres-backup-restore.md`).

## Repository Inputs

Use these Coolify settings for the Platform API app:

| Setting | Value |
| --- | --- |
| Build context | repository root |
| Dockerfile path | `src/AFK4.Platform.Api/Dockerfile` |
| Exposed port | `8080` |
| Health path | `/api/health` |
| Environment template | `deploy/coolify/staging.env.template` |

The Dockerfile publishes only `src/AFK4.Platform.Api` and its shared project
references. The app reads the PostgreSQL connection from
`ConnectionStrings__PlatformDatabase`. The runtime image includes `curl` and
`wget` so Coolify can execute Dockerfile-based container health checks inside
the container.

## Create PostgreSQL

Preferred: create a Coolify-managed PostgreSQL service in the same project or
environment as the Platform API.

1. In Coolify, add a new PostgreSQL resource.
2. Use a staging-only database name such as `afk4_staging`.
3. Let Coolify generate the database password or store your generated password
   in Coolify secrets.
4. Keep PostgreSQL reachable only through the Coolify/internal network unless a
   temporary migration tunnel is explicitly needed.
5. Copy the internal host, database, username, and password into the Platform
   API app environment variable `ConnectionStrings__PlatformDatabase`.

Fallback: if the managed PostgreSQL service path is unavailable, create a
separate Coolify compose/service resource from
`deploy/coolify/staging-postgres.fallback.compose.yaml`.

- Set `AFK4_STAGING_POSTGRES_PASSWORD` in Coolify secrets.
- Override `AFK4_STAGING_POSTGRES_DB` and `AFK4_STAGING_POSTGRES_USER` only if
  the defaults do not match the staging convention.
- Do not expose PostgreSQL with public `ports`.
- Do not use the local development `POSTGRES_HOST_AUTH_METHOD=trust` pattern in
  staging.

## Configure The Platform API App

1. Create a new Coolify application from the GitHub repository.
2. Select Dockerfile-based build.
3. Set **Build context** to the repository root.
4. Set **Dockerfile path** to `src/AFK4.Platform.Api/Dockerfile`.
5. Set the internal application port to `8080`.
6. Configure the public staging domain and TLS in Coolify.
7. Copy variable names from `deploy/coolify/staging.env.template` into Coolify.
8. Fill values in Coolify only; do not create a filled env file in the repo.
9. Mark application variables as runtime-only in Coolify. Do not expose
   `ConnectionStrings__PlatformDatabase` or `Sessions__SigningPrivateKeyPem`
   as build-time variables.
10. Include `localhost` and `127.0.0.1` in `AllowedHosts` so Coolify's
    in-container health check can call `http://localhost:8080/api/health`.

Required Platform API variables:

```text
ASPNETCORE_ENVIRONMENT=Staging
ASPNETCORE_URLS=http://+:8080
AllowedHosts=<coolify-staging-domain>;localhost;127.0.0.1
Install__ApiBaseUrl=https://<coolify-staging-domain>
Install__UpdateChannel=internal
Install__UpdatePackageSigningPublicKeyPem=<public PEM from deploy/coolify/update-signing-public.pem>
Cors__PlatformWebOrigins__0=https://platform.staging.afk4.net
ConnectionStrings__PlatformDatabase=<Coolify PostgreSQL connection string>
Sessions__SigningPrivateKeyPem=<Coolify secret PEM>
Secrets__EncryptionKeyBase64=<Coolify secret, 32 bytes in base64>
Sms__ApiToken=<Coolify secret payom token>
Cors__OperatorWebOrigins__0=https://panel.staging.afk4.net
SupportAccess__OrganizationAdminBaseUrl=https://panel.staging.afk4.net
```

`SupportAccess__OrganizationAdminBaseUrl` is required in every environment; the
API builds the support-mode sign-in link from it. The `appsettings.json`
default is empty, and an empty value makes the API build a relative link that
opens inside the Platform Control origin instead of Organization Admin, so
support sign-in silently fails. See `docs/runbooks/support-mode.md` for
details.

The `Install__*` entries are returned by `/api/install/enroll` and then written
by the Setup Wizard into Agent machine environment variables. If
`Install__ApiBaseUrl` is missing, the API falls back to the local development
default `http://localhost:5074`, causing clean staging VMs to enroll
successfully but then send Agent heartbeat/update traffic to localhost. Use the
contents of `deploy/coolify/update-signing-public.pem` for
`Install__UpdatePackageSigningPublicKeyPem` (staging and production share the update
store and its signing key); it is a public verification key, but it must be
preserved as multiline text.

The `Cors__PlatformWebOrigins__*` entry allows the browser-hosted Platform Control
to call the Platform API (`https://platform.staging.afk4.net` on staging).

For Coolify internal PostgreSQL, include `SSL Mode=Disable` unless SSL has been
explicitly configured for that database. For Linux containers, include
`GSS Encryption Mode=Disable` in the Npgsql connection string unless
Kerberos/GSS encryption is intentionally configured. Npgsql can otherwise log a
harmless fallback message about `libgssapi_krb5.so.2` being unavailable in
minimal runtime images.

Generate the session lease key outside the repository. Example with Git for
Windows OpenSSL on a trusted release workstation:

```powershell
$privateKeyPath = Join-Path $env:TEMP 'afk4-staging-session-lease-private.pem'
$publicKeyPath = Join-Path $env:TEMP 'afk4-staging-session-lease-public.pem'
& 'C:\Program Files\Git\usr\bin\openssl.exe' ecparam -name prime256v1 -genkey -noout -out $privateKeyPath
& 'C:\Program Files\Git\usr\bin\openssl.exe' ec -in $privateKeyPath -pubout -out $publicKeyPath
```

Paste the private PEM into Coolify as `Sessions__SigningPrivateKeyPem`. Each
environment has its own key: an agent receives the matching public key from its
API at enrollment (`/api/install/enroll`), so no client build carries it. The
production public key is kept for reference at
`deploy/coolify/production-session-signing-public.pem`; replace it in the same
change when the production private key is rotated.

## EF Migration Order

Migrations are applied by the server itself on startup (`Database__ApplyMigrationsOnStartup=true` on both staging and
production, `Program.cs`). A new version therefore migrates its database before it serves requests, and a failed
migration fails the deploy instead of leaving an old container looking healthy. Every merge rehearses its migrations on
staging before a release tag carries them to production (`docs/operations/production-release.md`).

Migrations follow expand/contract: the previous release must keep working on the new schema, because rolling back the
application does not roll back the schema. Long locks are bounded with `SET LOCAL lock_timeout` inside the migration.

To review the SQL of pending migrations before a release:

```powershell
dotnet tool restore
dotnet ef migrations script --idempotent `
  --project src/AFK4.Platform.Api/AFK4.Platform.Api.csproj `
  --output artifacts/ef-migrations/afk4-platform-idempotent.sql
```

Миграция `RebaseBillingCurrencyToTjs` меняет код валюты существующих тарифов,
подписок и счетов с `RUB` на `TJS` **без пересчёта сумм**: 2 900 рублей становятся
2 900 сомони. Миграция проведена на staging до запуска продакшена;
конвертации по курсу не происходит, и читать её как конвертацию нельзя.

## Deploy

Normal staging deploys are automated by the GitHub Actions workflow
`.github/workflows/coolify-staging-deploy.yml`.

Production is released separately, by tag, from the `production` branch: see
`docs/operations/production-release.md`. Both workflows trigger Coolify, wait and check health through
`scripts/coolify-deploy.ps1`.

Configure these GitHub repository variables once:

```text
COOLIFY_BASE_URL=https://<coolify-instance-domain>
COOLIFY_STAGING_APP_UUID=<Coolify Platform API app UUID>
AFK4_STAGING_PLATFORM_BASE_URL=https://<coolify-staging-domain>
```

Configure this GitHub repository secret once:

```text
COOLIFY_API_TOKEN=<Coolify API token>
```

The token must be a Coolify bearer token created under `Keys & Tokens` / `API
tokens`. Do not put the token in repository variables, workflow inputs, logs,
or committed files.

The workflow runs on `main` pushes that touch the Platform API, shared backend
contracts/build inputs, Coolify deployment files, or the workflow itself. It
can also be started with `workflow_dispatch`; use `force_rebuild=true` only
when a cache-free Coolify rebuild is needed.

For normal app-only changes:

1. Push the reviewed branch to GitHub and open a PR.
2. Let the PR run `PR Verification Result` on the current head commit.
3. Merge only after the required PR gate is green.
4. The `Coolify Staging Deploy` workflow waits two minutes, then checks that its
   commit is still the head of `main`. A newer push in that window cancels the
   run (`concurrency: cancel-in-progress`), and a run whose commit is no longer
   the head skips the deploy: so a batch of merges deploys once, from the last
   commit. The Coolify queue is shared with other projects on the same server,
   and a GitHub cancellation does not remove a deployment Coolify has already
   queued: on 2026-09-23 twenty-two back-to-back merges queued twenty-two
   deploys and held up another project's urgent release. A manual
   `workflow_dispatch` run deploys immediately.
5. `scripts/coolify-deploy.ps1` queues a Coolify deployment through
   `POST /api/v1/deploy?uuid=...&force=...`.
6. The script polls `GET /api/v1/deployments/{uuid}` until Coolify reports a
   terminal status.
7. The script confirms `AFK4_STAGING_PLATFORM_BASE_URL/api/health` returns
   `status = ok`.

EF migrations are applied by the server on startup (see EF Migration Order). The
workflow only reports which migrations a deploy carries.

Staging Platform Control and the staging web Panel (`panel.staging.afk4.net`)
are deployed by Coolify's own auto-deploy on push to `main`, not by this workflow,
so the latest-commit rule above does not cover them. Production releases update
both SPAs together with the API (`docs/operations/production-release.md`).

## Smoke Verification

Set the public URL in a local PowerShell session:

```powershell
$env:AFK4_STAGING_BASE_URL = 'https://<coolify-staging-domain>'
```

Verify liveness:

```powershell
Invoke-RestMethod "$env:AFK4_STAGING_BASE_URL/api/health"
```

Expected:

```text
status serverTimeUtc
------ -------------
ok     <current UTC timestamp>
```

Verify migration state from a trusted machine with PostgreSQL client access:

```powershell
psql $env:AFK4_STAGING_DATABASE_URL -c 'select "MigrationId" from "__EFMigrationsHistory" order by "MigrationId";'
```

For a deeper staging smoke, follow the enrollment and session flow in
`docs/operations/real-device-windows-pc-smoke.md` using staging-only organization,
branch, staff, and device data. Do not reuse local dev passwords or trust-auth
database settings.

Minimum first-deploy evidence:

- `/api/health` returns `status = ok`;
- `__EFMigrationsHistory` contains the repository's current migrations;
- the API container logs do not show database connection failures;
- Coolify reports the deployment healthy on the current commit.

## Platform Control, Web Panel + Public-Endpoint Rate-Limiting

`src/AFK4.PlatformControl.Web` and `src/AFK4.OrganizationAdmin.Web` are deployed
to dedicated Coolify SPA apps (see `docs/operations/production-release.md` and
`docs/operations/dns-and-hosts.md`):

| Coolify app | Host | Build arguments | Dockerfile |
| --- | --- | --- | --- |
| Platform Control (staging) | `platform.staging.afk4.net` | `VITE_PLATFORM_API_BASE_URL=https://api.staging.afk4.net` | `deploy/coolify/platform-control.Dockerfile` |
| Веб-Панель (staging) | `panel.staging.afk4.net` | `VITE_PLATFORM_API_BASE_URL=https://api.staging.afk4.net` | `deploy/coolify/organization-admin.Dockerfile` |

Both containers use build context = repository root, exposed port `8080`, and
health path `/healthz`. On Platform Control, `/admin/*` holds the platform-owner
and support screens, and `/account-activation` handles Organization Owner
activation.

Wire Traefik labels and per-source-IP rate-limiting via
[`deploy/coolify/ingress.md`](../../deploy/coolify/ingress.md#1-platform-control-spa).

The ingress doc covers how to attach a per-source-IP rate-limit middleware to the
public Platform API endpoints that accept bearer-style setup, install, or
connection credentials with no auth handshake in front of them
(`/api/operator-connections/resolve`,
`/api/account-activation/organization-owner`,
`/api/organizations/{organizationId}/install/auth/discover`,
`/api/organizations/{organizationId}/install/auth/enroll`, and
`/api/install/code/enroll`). The labels go on the
Platform API Coolify application and create higher-priority Traefik
routers for those exact paths, so the rest of the API surface stays unchanged.
Verify after deploying using the curl recipes at the bottom of the ingress doc.

## Rollback

Rollback the app container through Coolify by redeploying the previous
successful deployment or previous known-good commit.

Database rollback is separate:

- do not assume app rollback reverses EF migrations;
- prefer forward-compatible migrations for staging and production;
- if a migration corrupts staging data, restore the pre-migration backup only
  after confirming the target database and preserving failure evidence;
- record the restore command and post-restore smoke result in
  `docs/roadmap/pilot-plan-2026-10.md` when the rehearsal is real project state.

## Diagnostics

The API writes failed SQL commands only (`Microsoft.EntityFrameworkCore.Database.Command=Warning`).
Keep Docker log rotation (`max-size`, `max-file`) on the API container, so that logs cannot fill the
disk shared with the database. A failed request answers with `traceId`; search the container log for it.

When deploy or smoke fails:

1. Check Coolify build logs for restore/publish failures.
2. Check runtime logs for unhandled exceptions, missing
   `ConnectionStrings__PlatformDatabase`, or invalid
   `Sessions__SigningPrivateKeyPem`.
3. Confirm the app listens on port `8080`.
4. Confirm PostgreSQL health in Coolify.
5. Confirm the connection string host is the Coolify/internal host, not
   `localhost`.
6. Run the EF migration command again; it should be idempotent when no pending
   migrations remain.
7. Query `__EFMigrationsHistory` to confirm schema state.

Common failure signals:

- `Host=localhost` in the app connection string means the API container is
  trying to connect to itself, not PostgreSQL.
- Outside `Development` the API does not start without
  `ConnectionStrings__PlatformDatabase`, a signing `Sessions__SigningPrivateKeyPem`,
  a 32-byte `Secrets__EncryptionKeyBase64` and `Sms__ApiToken`; the log names the
  missing settings and Coolify keeps the previous container.
- Public PostgreSQL ports are unnecessary for normal Coolify operation and
  should be closed after any approved migration tunnel is removed.
