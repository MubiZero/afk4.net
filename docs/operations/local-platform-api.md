# Local PostgreSQL And Platform API

How to run the Platform API by hand against a real local PostgreSQL: start the database, apply EF migrations, set the
lease signing keys, start the API. Use it to click through the Panel or the Agent on your machine.

For checking code, do not walk the API by hand: `scripts/verify.sh dotnet` runs the API tests on a real PostgreSQL
(`afk4_test` on port 5433, see `scripts/verify.sh`). The step-by-step curl walkthrough that used to live
here (seed, sign-in, enrollment, heartbeat, ledger, leases, credential rotation) duplicated those tests and drifted
from the API; it is in git history before 2026-12.

The commands assume PowerShell from the repository root:

```powershell
Set-Location D:\afk4.net
```

## Contents

- [Prerequisites](#prerequisites)
- [Start PostgreSQL](#start-postgresql)
- [Restore EF Tool](#restore-ef-tool)
- [Apply EF Migrations](#apply-ef-migrations)
- [Start Platform API](#start-platform-api)
- [Stop Local Services](#stop-local-services)

## Prerequisites

- Docker Desktop or another Docker runtime with Compose support.
- .NET SDK `10.0.203`.
- Port `5432` available on `127.0.0.1`.
- Port `5074` available for the Platform API.

The Compose file binds PostgreSQL to localhost only and uses trust
authentication for local development. Do not use this Compose profile for
staging or production.

## Start PostgreSQL

```powershell
docker compose up -d postgres
docker compose ps
```

Wait until the `afk4-postgres` health state is `healthy`.

If the database must be reset completely:

```powershell
docker compose down -v
docker compose up -d postgres
```

## Restore EF Tool

```powershell
& 'C:\Program Files\dotnet\dotnet.exe' tool restore
```

## Apply EF Migrations

The current local connection string matches the Platform API fallback and the
Compose service:

```text
Host=localhost;Port=5432;Database=afk4_dev;Username=postgres
```

Apply the migrations:

```powershell
& 'C:\Program Files\dotnet\dotnet.exe' ef database update `
  --project src/AFK4.Platform.Api/AFK4.Platform.Api.csproj `
  --startup-project src/AFK4.Platform.Api/AFK4.Platform.Api.csproj
```

If port `5432` is occupied and a temporary PostgreSQL container is bound to a
different localhost port, pass the connection explicitly because the EF
design-time factory uses the local fallback connection:

```powershell
& 'C:\Program Files\dotnet\dotnet.exe' ef database update `
  --connection "Host=localhost;Port=55433;Database=afk4_dev;Username=postgres" `
  --project src/AFK4.Platform.Api/AFK4.Platform.Api.csproj `
  --startup-project src/AFK4.Platform.Api/AFK4.Platform.Api.csproj
```

## Start Platform API

Generate a local ECDSA key pair for backend session lease signing. Keep the
private key only in local environment/configuration; the Agent receives only
the public key.

```powershell
$leaseSigningKey = [System.Security.Cryptography.ECDsa]::Create(
    [System.Security.Cryptography.ECCurve+NamedCurves]::nistP256)
$env:Sessions__SigningPrivateKeyPem = $leaseSigningKey.ExportECPrivateKeyPem()
$env:Agent__LeaseSigningPublicKeyPem = $leaseSigningKey.ExportSubjectPublicKeyInfoPem()
```

On Windows PowerShell versions where `ECDsaCng` does not expose PEM export
helpers, Git for Windows OpenSSL can generate the same temporary key pair:

```powershell
$privateKeyPath = Join-Path $env:TEMP 'afk4-smoke-private.pem'
$publicKeyPath = Join-Path $env:TEMP 'afk4-smoke-public.pem'
& 'C:\Program Files\Git\usr\bin\openssl.exe' ecparam -name prime256v1 -genkey -noout -out $privateKeyPath
& 'C:\Program Files\Git\usr\bin\openssl.exe' ec -in $privateKeyPath -pubout -out $publicKeyPath
$env:Sessions__SigningPrivateKeyPem = Get-Content -Raw -LiteralPath $privateKeyPath
$env:Agent__LeaseSigningPublicKeyPem = Get-Content -Raw -LiteralPath $publicKeyPath
```

```powershell
& 'C:\Program Files\dotnet\dotnet.exe' run `
  --project src/AFK4.Platform.Api/AFK4.Platform.Api.csproj `
  --urls http://localhost:5074
```

Keep this process running while executing the smoke commands in another
PowerShell session.

## Stop Local Services

Stop the API process with `Ctrl+C`.

Stop PostgreSQL while keeping data:

```powershell
docker compose down
```

Delete local PostgreSQL data:

```powershell
docker compose down -v
```
