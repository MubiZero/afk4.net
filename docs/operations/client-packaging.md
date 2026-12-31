# Client Packaging Runbook

Status: single client master installer (Burn bundle) carrying everything it needs (Native AOT programs, no browser runtime); wizard installs role apps
Last updated: 2026-11-15

## Contents

- [Purpose](#purpose)
- [Packaging Decision](#packaging-decision)
- [Update Pipeline Relationship](#update-pipeline-relationship)
- [Agent MSI Adapter Shape](#agent-msi-adapter-shape)
- [Safety Rules](#safety-rules)
- [Current Commands](#current-commands)
- [Authenticode Signing](#authenticode-signing)

## Purpose

This runbook records the approved packaging direction for AFK4 Windows
clients and links the operational package flow to the existing update rollout
system.

## Packaging Decision

AFK4 ships **one master installer**: `afk4-client-<version>-<channel>.exe`, a
WiX Burn bundle: that operators run to provision any Windows client machine.

The installer **carries everything a club PC needs**. Nothing is downloaded at
install time and nobody is told to go and install something (owner decision of
2026-10-01; growth of the package is accepted).

1. **Native AOT, no .NET install needed.** The Agent Service, Setup Wizard,
   Player Shell and Organization Admin are all compiled as **Native AOT**
   (`PublishAot=true`, `scripts/build-client-packages.ps1`), producing one
   machine-code `.exe` per program for Windows 7–11 without shipping a separate
   .NET runtime or hundreds of runtime DLLs. Each MSI harvests the whole publish
   directory (`Files Include="...\**"`). Nothing launches `dotnet`: the agent
   starts the Player Shell by `PlayerShellExecutablePath`, the wizard starts
   Organization Admin by its installed path, the service is registered with its
   own `AFK4.Agent.Service.exe`, and the update helper scripts call only
   `msiexec`, `sc.exe` and PowerShell.
2. **No browser runtime.** Since 2026-11-15 every window a human sees is Win32 + Miniblink
   (`AFK4.WebHost`, `mb132_x32.dll` / `mb132_x64.dll` beside each exe), so the bundle no
   longer carries or checks WebView2 (the ~210 MB Evergreen installer, its signature
   check, the runtime-cache folder, the EdgeUpdate registry searches and the Launch
   conditions in the Panel and Player Shell MSIs are gone), and the update helper does not
   install it. `scripts/fetch-miniblink.ps1` downloads the Miniblink DLL at build time and
   checks its SHA-256.
3. Then the bundle installs the **setup payload** and the **Agent MSI**.

The Visual C++ Redistributable is deliberately not carried: the programs ship no managed
runtime and the BAFunctions DLL is linked statically (`/MT`).

Rough size: the programs are one AOT file each (agent about 8 to 15 MB, windows 4 to 9 MB)
plus one Miniblink DLL per program (about 24 to 27 MB zipped, 54 to 66 MB unpacked),
against about 450 MB before. Measure the real `.exe` on the build machine.

The bundle window speaks Russian (`installers/bundle/BundleUi.ru.wxl`, the default) and
Tajik (`BundleUi.tg.wxl`, picked by WixStdBA from the Windows UI languages through the
`1064\thm.wxl` subfolder; force it with `afk4-client.exe /lang 1064`).

The component MSIs are build inputs (written to `artifacts/client-packages/intermediates/`);
the single deliverable handed to operators is the bundle `.exe`. The component MSIs are
also still produced as standalone artifacts for update-pipeline publishing and recovery.

- **Agent MSI.** Installs the Agent Service, the Setup Wizard (Native AOT, Win32 + Miniblink, no WPF), update helper
  scripts, a Start Menu shortcut, a per-machine first-run pending marker, and a
  HKLM `RunOnce` entry for the wizard. The MSI also attempts to launch the
  wizard after an interactive install. The service is registered for automatic
  startup but is not started by the MSI before enrollment writes bootstrap
  configuration; the wizard starts it after successful enrollment. Agent MSI
  upgrades skip first-run wizard registration for already enrolled machines.
  The Agent MSI **does not carry the role MSIs**: the Player Shell and Organization
  Admin MSIs (about 110 MB together) live in the separate **Setup Payload MSI**
  (`installers/payload/Package.wxs`, `afk4-setup-payload-<version>-<channel>.msi`),
  which the bundle installs before the Agent MSI into the folder the wizard reads,
  `…\Setup Wizard\payload\`. They are needed only for the first install, and the
  Agent MSI is the artifact the update pipeline publishes: carrying them there made
  every Agent update about 170 MB instead of about 60 MB. The Setup Payload MSI is a
  build input like the others and is never published as an update. Consequence: the
  payload on a PC stays at the version of its first install (the programs themselves
  are updated by their own components), and an Agent MSI installed on its own, without
  the bundle, leaves the wizard without role MSIs.
- **Organization Admin MSI.**
- **Player Shell MSI** for `gaming_pc` devices. It installs the Shell and writes
  the Agent machine environment values needed to report `player-shell` version
  and supervise the Shell executable. It is delivered through the Setup Payload MSI
  (above) rather than handed out separately to operators.
- Agent, Player Shell, and Organization Admin component installs schedule an Agent
  Service restart so machine environment values written by MSIs are reloaded.
- MSIX is deferred as a future optional Organization Admin distribution channel.

The Setup Wizard installs the Player Shell: it is **not** a manual step. During
enrollment, the operator signs in (phone or login) and selects the device role.
For a **`gaming_pc`** role the wizard runs `msiexec /qn` on the bundled
`AFK4.Player.Shell.msi`, then starts the Agent, which supervises the Shell. The
Player Shell is **not** installed on manager (operator) workstations.

This matches the current runtime model: the Agent is an elevated Windows
Service, the Shell is supervised by the Agent, and updates are centrally
managed through signed package metadata and staged rollout status.

## Update Pipeline Relationship

The existing update pipeline remains authoritative:

1. Build a client artifact.
2. Publish the artifact to file-system hosting or a production object store/CDN.
3. Sign package metadata with `AFK4.Update.Publisher`.
4. Register the generated package metadata in the backend.
5. Validate the package and create internal, beta, or stable rollouts.
6. Agents download, verify, install, report status, and recover through their
   configured install, rollback, and restart adapters.

The packaging model changes the artifact shape from ad hoc published zip
outputs toward MSI artifacts (delivered to operators via the single Burn bundle
for fresh provisioning). It does not change backend rollout authority or Agent
signature verification: the standalone component MSIs remain the source the
update pipeline publishes from.

## Agent MSI Adapter Shape

The Agent already supports external update commands through:

- `Agent:UpdateInstallerExecutablePath`
- `Agent:UpdateInstallerArgumentsTemplate`
- `Agent:UpdateRollbackExecutablePath`
- `Agent:UpdateRollbackArgumentsTemplate`
- `Agent:UpdateRestartExecutablePath`
- `Agent:UpdateRestartArgumentsTemplate`

For local MSI experiments, the install command can point directly at
`msiexec.exe` with:

```text
/i "{PackagePath}" /qn /norestart
```

For production, prefer a helper script that wraps `msiexec.exe`, writes update
logs and keeps Agent restart scheduling outside the currently running Agent
process. The script must pass the msiexec exit code through unchanged: code
`3010` means the package installed but Windows has to restart before the new
build runs, and the Agent reports that as `pending-restart` rather than
`installed`. Collapsing it to `0` tells the platform a fleet is updated while
it is still running the old build.

## Safety Rules

- Do not commit MSI artifacts.
- Do not commit Authenticode certificates, private keys, ECDSA update signing
  keys, generated package request JSON, or presigned upload URLs.
- Do not ship durable device credentials or enrollment tokens inside an
  installer.
- Register and roll out internal packages before beta or stable packages.
- Test rollback before production Agent rollout.

## Current Commands

Restore repository-local tools before packaging work:

```powershell
& 'C:\Program Files\dotnet\dotnet.exe' tool restore
& 'C:\Program Files\dotnet\dotnet.exe' wix --version
```

Expected WiX version:

```text
7.0.0
```

WiX v7 requires explicit OSMF EULA acceptance for build and CI usage. The
build script passes `-acceptEula wix7` to each `wix build` invocation after
explicit project approval. Building the Burn bundle needs the WiX **BootstrapperApplications** (the v7 name of
Bal) and **Util** extensions; the build script adds them.

Verify the local package build script parses:

```powershell
powershell -NoProfile -Command "[System.Management.Automation.Language.Parser]::ParseFile((Resolve-Path scripts/build-client-packages.ps1), [ref] `$null, [ref] `$null) | Out-Null"
```

Build Windows client package inputs, component MSI artifacts, and the master
installer bundle:

```powershell
powershell -ExecutionPolicy Bypass -File scripts/build-client-packages.ps1 `
  -Version 0.1.0-ci `
  -Channel internal
```

The script writes publish outputs under ignored
`artifacts/client-packages/publish/`, component MSIs (build inputs) under
ignored `artifacts/client-packages/intermediates/`, and the single deliverable
bundle under ignored `artifacts/client-packages/`.

Expected component MSI artifact names (build inputs, in `intermediates/`):

```text
afk4-organization-admin-<version>-<channel>.msi
afk4-agent-<version>-<channel>.msi
afk4-player-shell-<version>-<channel>.msi
```

Expected master installer (deliverable, in `artifacts/client-packages/`):

```text
afk4-client-<version>-<channel>.exe
```

The bundle wraps the Agent MSI for fresh provisioning (the programs themselves are Native AOT, no
runtime inside). The component MSIs are still produced as
standalone build inputs for recovery and as the source the update pipeline
publishes from.

`afk4-agent-<version>-<channel>.msi` is the Setup Wizard onboarding artifact
(enrollment is via the wizard's phone/login sign-in and role selection; the role
MSIs it installs come from the Setup Payload MSI, not from this one).
`scripts/publish-client-msi-updates.ps1` publishes role-aware update metadata
from the Organization Admin MSI, Agent MSI, and Player Shell MSI.

## Authenticode Signing

Internal package builds may remain unsigned; on pilot PCs the installer is
installed with an exclusion until Authenticode signing is procured (see
`docs/roadmap/pilot-plan-2026-10.md` §0 and `docs/roadmap/production-readiness.md`).
Stable commercial production builds must be Authenticode-signed before update
metadata is published.

`scripts/sign-client-packages.ps1` supports two signing providers:

- **signtool (default)** - local PFX file or certificate store (an OV/EV
  certificate from a commercial CA).
- **SignPath (cloud)** - the chosen route for releases (owner, 2026-12-20):
  SignPath Foundation's free certificate for open source projects, through the
  release workflow (Option 3). The script's `-UseSignPath` mode stays for a
  commercial SignPath plan; the Foundation accepts only the GitHub Action route.

### Option 1 - signtool with a local PFX

```powershell
$env:AFK4_AUTHENTICODE_PFX_PASSWORD = 'example-pfx-password-from-release-runner'

powershell -ExecutionPolicy Bypass -File scripts/sign-client-packages.ps1 `
  -PackageDirectory artifacts/client-packages `
  -CertificatePath C:\afk4-secrets\afk4-authenticode.pfx `
  -CertificatePasswordEnvVar AFK4_AUTHENTICODE_PFX_PASSWORD
```

### Option 2 - signtool with a certificate already in a Windows cert store

```powershell
powershell -ExecutionPolicy Bypass -File scripts/sign-client-packages.ps1 `
  -PackageDirectory artifacts/client-packages `
  -CertificateSha1 0123456789abcdef0123456789abcdef01234567 `
  -CertificateStoreLocation LocalMachine `
  -CertificateStoreName My
```

Both signtool options use `signtool.exe` from the Windows SDK and fail when
no signing source is configured. They do not download certificates or read
secrets from repository files.

### Option 3 - SignPath Foundation (release workflow)

SignPath Foundation signs only artifacts that GitHub Actions built on
GitHub-hosted runners from this repository (origin verification), and the owner
approves every signing request by hand in SignPath. The repository is public, so
these runners cost no Actions minutes. `client-packages.yml` with
`sign_packages=true` and `signing_provider=signpath` runs three requests:

1. **programs:** the build stops after publishing (`-Stage Programs`); our own
   `AFK4*.exe` and `AFK4*.dll` go to SignPath and come back signed into the
   publish folders. Third-party files (Miniblink, runtime) are not signed. The
   MSIs and the delta manifests are then built from signed files
   (`-Stage Packages`), so a delta never swaps a signed file for an unsigned one.
2. **bundle-engine:** the Burn engine is detached from the bundle
   (`wix burn detach`) and signed, so the elevated installer shows the
   publisher in UAC.
3. **bundle:** after `wix burn reattach`, the installer itself is signed.

Every returned file is checked with `Get-AuthenticodeSignature` before use. The
MSIs themselves stay unsigned: they run inside the signed bundle or through the
agent, which verifies the ECDSA package signature.

Artifact configurations live in `.signpath/artifact-configurations/`; create
them in the SignPath project under the slugs `programs`, `bundle-engine` and
`bundle`. Repository settings: secret `AFK4_SIGNPATH_API_TOKEN` (a SignPath CI
user with submitter rights), variables `AFK4_SIGNPATH_ORGANIZATION_ID`,
`AFK4_SIGNPATH_PROJECT_SLUG`, `AFK4_SIGNPATH_SIGNING_POLICY_SLUG`.

#### Applying to SignPath Foundation

What the Foundation checks (https://signpath.org/terms) and where AFK4 meets it:

- OSI license for every component, no commercial dual licensing: AGPL-3.0, no
  dual license. Third-party binaries in the installer (Miniblink, the .NET
  runtime) stay unsigned.
- Released and documented: release `v0.2.0` on GitHub, the download page on
  afk4.net lists what setup changes in Windows (kiosk, firewall, hosts).
- Code signing policy page with the SignPath attribution, roles and a privacy
  statement: `site/templates/code-signing.gohtml`; privacy policy:
  `site/templates/privacy.gohtml`; the Setup Wizard's sign-in screen says where
  data goes and links the policy.
- Product name in signed files: `Product`/`Company` = `AFK4.NET` in
  `Directory.Build.props`.
- MFA on GitHub and SignPath for every member; each release approved by hand.
- Risk to state openly in the application: the agent locks a gaming PC into a
  kiosk (Task Manager, Run, registry editor blocked by club settings). It is
  disclosed on the download page and is the product's purpose on club-owned PCs,
  not a hidden change.

### CI

CI uses the same command through the manual GitHub Actions workflow:

```text
.github/workflows/client-packages.yml
```

The workflow restores .NET tools, builds and tests the solution, runs
`scripts/build-client-packages.ps1`, and uploads the generated MSI artifacts.
Guarded workflow switches can also sign MSI artifacts, publish update metadata,
upload generated request JSON, and register requests with the Platform API when
release inputs and protected secrets are supplied.

GitHub validates `workflow_dispatch` files on push and currently allows at most
25 top-level inputs. The manual release workflow stays below that limit by
using one JSON input for production-style HTTP PUT artifact URIs instead of six
separate upload/public URI fields. When `artifact_store=http-put`, pass
`http_put_artifact_uris_json` in this shape:

```json
{
  "operator": {
    "uploadUri": "https://storage-provider.example/operator-upload-token",
    "publicUri": "https://cdn.afk4.example/organization-admin/stable/1.2.3/afk4-organization-admin-1.2.3-stable.msi"
  },
  "agent": {
    "uploadUri": "https://storage-provider.example/agent-upload-token",
    "publicUri": "https://cdn.afk4.example/agent/stable/1.2.3/afk4-agent-1.2.3-stable.msi"
  },
  "playerShell": {
    "uploadUri": "https://storage-provider.example/player-shell-upload-token",
    "publicUri": "https://cdn.afk4.example/player-shell/stable/1.2.3/afk4-player-shell-1.2.3-stable.msi"
  }
}
```

The `signing_provider` workflow input selects between `authenticode-pfx` and
`signpath`. The provider-specific repository settings the guard step checks
for are:

- `authenticode-pfx`: secrets `AFK4_AUTHENTICODE_PFX_BASE64` and
  `AFK4_AUTHENTICODE_PFX_PASSWORD`.
- `signpath`: secret `AFK4_SIGNPATH_API_TOKEN` and repository variables
  `AFK4_SIGNPATH_ORGANIZATION_ID`, `AFK4_SIGNPATH_PROJECT_SLUG`,
  `AFK4_SIGNPATH_SIGNING_POLICY_SLUG` (and optional
  `AFK4_SIGNPATH_ARTIFACT_CONFIGURATION_SLUG`).

For older zip-based internal signed update experiments, the existing update
artifact publishing wrapper remains available:

```powershell
powershell -ExecutionPolicy Bypass -File scripts/publish-client-update.ps1 `
  -Component agent-service `
  -ProjectPath src/AFK4.Agent.Service/AFK4.Agent.Service.csproj `
  -Version 1.2.3 `
  -Channel internal `
  -OrganizationId 0c04d6c0-bfa8-4e26-9263-fc0d307d0f08 `
  -HostingRoot C:\afk4-updates `
  -PublicBaseUri https://updates.afk4.test/packages/ `
  -SigningKeyPath C:\afk4-secrets\update-signing-key.pem `
  -ReleaseNotes "Internal Agent Service validation build."
```

Production release jobs still need explicit certificate authority/storage and
object-store/CDN decisions before stable-channel rollout.
