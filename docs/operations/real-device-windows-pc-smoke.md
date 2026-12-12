# Real Device Windows PC Smoke Runbook

Manual acceptance of AFK4 on one real Windows PC (or a clean VM) against the staging Platform API
`https://api.staging.afk4.net` (or `https://api.afk4.net` when smoke-testing production). The goal is honest evidence for the cloud backend, Agent Service, Player Shell and the session
path. The work order and what still waits for a live PC: `docs/roadmap/pilot-plan-2026-10.md` §1 and §6. Win7 programs and
their probes: `docs/roadmap/windows7.md`.

The step-by-step API walkthroughs that used to fill this file (package evidence for 0.1.29, seed SQL, per-endpoint
PowerShell) are in git history before 2026-12. API behaviour is covered by the API tests (`scripts/verify.sh dotnet`).

## Contents

- [Scope](#scope)
- [Prerequisites](#prerequisites)
- [Install And Enroll](#install-and-enroll)
- [Kiosk](#kiosk)
- [Endpoint Checklist](#endpoint-checklist)
- [Evidence to collect](#evidence-to-collect)
- [Pass criteria](#pass-criteria)
- [Fail Or Mark Partial](#fail-or-mark-partial)
- [Cleanup](#cleanup)

## Scope

Run on each target in turn: Windows 7 x86, Windows 7 x64, and Windows 10/11 x64 (a GPU PC, not only a VM).
Windows 11 ARM64 in UTM was the lab VM (`pilot-plan-2026-10.md` §6); it does not replace a real x64 PC.

Included: staging health; staff sign-in in the Setup Wizard; install of the client installer `afk4-client-<version>-internal.exe`; device
enrollment and credential; heartbeat and SignalR (`/hubs/devices`); session start, lease refresh, end, expiry;
lock/unlock; kiosk and Player Shell state; installed apps; diagnostics; update check and rollout. Lease refresh is the
`refresh-session-lease` device command.

Not included: production rollout automation, production signing and CDN, payment providers, non-Windows runtimes.

## Prerequisites

Release workstation: PowerShell, Git for Windows, .NET SDK from `global.json`, GitHub CLI with `repo` scope (to
download a short-retention `Client Packages` artifact instead of building), an authorized staging branch staff account. Keep
its credential in the live shell only, never in repository files or chat. Staging data (organization, branch, seat,
tariff, open shift) is prepared through Platform Control and the Panel, not by SQL.

Gaming PC: local Administrator, outbound HTTPS to `api.staging.afk4.net` and `updates.afk4.net`, a clean user session where
the Player Shell can be observed. Agent and Setup Wizard are Native AOT, so no separate .NET runtime is installed.

## Install And Enroll

1. Take the current internal client installer `afk4-client-<version>-internal.exe` (the `Client Packages`
   artifact). The bare `afk4-agent-…msi` lacks the setup payload, so the wizard cannot install the role's program.
2. Install it interactively. The Setup Wizard opens (or Start Menu -> AFK4 -> AFK4 Setup Wizard).
3. In the wizard: sign in, choose the branch, choose or create a seat, choose the role, finish enrollment.
   - `gaming_pc`: the wizard installs the Player Shell from the payload and the Agent runs it in the active session.
   - `manager_workstation`: the wizard installs the Panel from the payload, restarts, and leaves it ready for staff sign-in.
4. In the Panel, `Управление -> Залы и ПК`: the device shows the display name, role, seat, enrollment state and a
   recent heartbeat.

## Kiosk

For a `gaming_pc` run the wizard also installs the kiosk account `AFK4 Player` with autologon.

```powershell
# The PC signed in by itself as AFK4 Player and shows the Player Shell, not a desktop.
query user
Get-ItemProperty 'HKLM:\SOFTWARE\Microsoft\Windows NT\CurrentVersion\Winlogon' |
  Select-Object AutoAdminLogon, DefaultUserName, DefaultDomainName, DefaultPassword
Get-Content C:\ProgramData\AFK4\Agent\kiosk.json
Get-Content C:\ProgramData\AFK4\SetupWizard\kiosk-state.json
```

Pass: `AFK4 Player` is the console user, `DefaultPassword` is empty, the shell connects to the Agent (the pipe ACL
admits the player SID), and signing in as the administrator still opens Explorer.

Rollback: run the wizard from the Start Menu as administrator, choose **Remove the kiosk from this PC**. It restores the
Winlogon and policy values from `kiosk-state.json`, deletes the LSA secret, the account and its profile, removes
`kiosk.json` and restarts the Agent. Removing the kiosk takes the PC off the floor: the Agent does not start the shell,
releases every machine policy (including `DisableTaskMgr`) and reports `KioskInstalled=false`; the Panel marks the seat
«Не игровое место: киоск снят» and refuses to seat or book it. Afterwards the administrator desktop must be plain
Windows. Running the wizard again as **Gaming PC** brings the PC back on the next heartbeat.

## Endpoint Checklist

The smoke exercises these API boundaries:

| Area | Endpoint |
| --- | --- |
| Health | `GET /api/health` |
| Staff auth | `POST /api/organizations/{organizationId}/auth/staff/sign-in` |
| Staff auth | `POST /api/organizations/{organizationId}/auth/staff/sign-in-by-phone` |
| Staff auth | `POST /api/organizations/{organizationId}/auth/staff/sign-in-by-login` |
| Install discover | `POST /api/organizations/{organizationId}/install/auth/discover` |
| Install seat create | `POST /api/organizations/{organizationId}/install/auth/seats` |
| Install enroll | `POST /api/organizations/{organizationId}/install/auth/enroll` |
| Install by code | `POST /api/install/code/enroll` |
| Heartbeat | `POST /api/devices/{deviceId}/heartbeat` |
| SignalR | `/hubs/devices` |
| Installed apps | `POST /api/devices/{deviceId}/installed-apps/report` |
| Device detail | `GET /api/devices/{deviceId}` |
| Sessions | `POST /api/organizations/{organizationId}/branches/{branchId}/sessions/start` |
| Session end | `POST /api/organizations/{organizationId}/sessions/{sessionId}/end` |
| Reconciliation | `POST /api/devices/{deviceId}/session-reconciliation` |
| Diagnostics | `GET /api/organizations/{organizationId}/branches/{branchId}/diagnostics` |
| Updates | `POST /api/devices/{deviceId}/updates/check` |
| Updates | `POST /api/devices/{deviceId}/updates/status` |

## Evidence to collect

Record exact build, PC, seat, session and timestamps. For each item keep a log line, a command output or a screenshot.

| Area | Evidence |
| --- | --- |
| Service | `AFK4.Agent.Service` runs, restarts after reboot, no Setup Wizard rerun after an upgrade |
| Heartbeat | Panel device detail `isOnline = true`, recent `lastHeartbeatAtUtc`; Agent log `Realtime device channel connected` |
| Installed apps | `installedAppCount > 0`; if zero, check the service account can read the uninstall registry keys |
| Session | start returns backend approval and an unlock command; the Agent accepts the signed lease; lease refresh seen or skipped on purpose; lease expiry seen with the network cut |
| Lock | end creates a lock command; the Agent returns to `locked`; the backend session becomes `ended`; a second session starts on the same seat without SQL cleanup |
| Player Shell | started by the Agent into the interactive session (never as a service-session process), visible state shown by screenshot or runtime log |
| Offline | 10 to 20 minutes without network with a service restart and a reboot: the paid session holds to its paid end |
| Updates | update check and status reach the backend; a rollout installs from the hosted MSI and reports `installed`; rollback works |
| Diagnostics | branch diagnostics show the device, command and update summaries |
| Panel | the cash desk at 100 % and 125 % scaling, in dark and light themes |

Also capture the points the VM could not prove (`pilot-plan-2026-10.md` §6): Steam and game start, performance on a
weak PC, a pulled power cord.

## Pass criteria

- staging `GET /api/health` returns `ok` without insecure TLS flags;
- the client installer installs on a clean PC of the target OS and architecture;
- the wizard signs in, discovers the branch, and enrolls the device into the chosen seat and role;
- heartbeat succeeds repeatedly; SignalR registers the device or the heartbeat command fallback is observed;
- `gaming_pc` installs the Player Shell and `manager_workstation` installs the Panel from the setup payload, or a
  concrete install blocker is recorded;
- the session path above passes end to end, including lock evidence on the real desktop;
- no secrets are written to the repository.

Do not commit secrets, filled environment files, database URLs, staff passwords, device credential secrets, PEM files,
MSI artifacts, or smoke transcripts that contain secrets.

## Fail Or Mark Partial

- any command uses an untrusted TLS bypass;
- the device credential is missing, committed, or pasted into a durable doc;
- the Agent makes a critical session decision without backend confirmation, or heartbeat only works with credential
  validation disabled;
- SignalR and the heartbeat fallback both fail, or signed lease validation rejects a backend-issued lease;
- physical lock or the shell state is claimed without evidence;
- a service-session `AFK4.Player.Shell.exe` competes with the visible shell for the pipe;
- a reused seat needs manual SQL after an accepted lock result;
- an update needs a manual package copy onto an enrolled PC instead of the signed rollout path.

## Cleanup

On the PC, remove the kiosk first (wizard -> **Remove the kiosk from this PC**), then machine-scoped smoke secrets:

```powershell
Stop-Service -Name AFK4.Agent.Service -ErrorAction SilentlyContinue
[Environment]::SetEnvironmentVariable('Agent__DeviceCredentialSecret', $null, 'Machine')
[Environment]::SetEnvironmentVariable('Agent__LeaseSigningPublicKeyPem', $null, 'Machine')
```

On the release workstation clear the staff password variables from the shell. Before repeating a clean
`manager_workstation` run, remove mistaken manager seat assignments through the API helper, never by SQL. It is a dry
run unless `-Apply` is passed:

```powershell
$env:AFK4_STAGING_STAFF_PASSWORD = '<one-time-staging-smoke-password>'
.\scripts\cleanup-manager-workstation-smoke-data.ps1
.\scripts\cleanup-manager-workstation-smoke-data.ps1 -Apply -DeleteEmptySmokeSeats
```

`manager_workstation` devices with seats are removed through `POST /api/devices/{deviceId}/remove` (revokes credentials,
detaches seats). Empty smoke seats are deleted only with `-DeleteEmptySmokeSeats`; seats with a device, a session or
session history stay for manual inspection. Narrow an ambiguous run with `-DeviceId` or `-SeatId`. Revoke stale device
credentials before assigning a replacement PC to the same seat.
