# Client Update Rollout Runbook

Status: current role-aware MSI rollout runbook
Last updated: 2026-12-20

## Purpose

This runbook describes the MVP-safe rollout path for Organization Admin, Agent
Service, and Player Shell updates. The staging internal path now has working
MinIO-backed artifact hosting, signed package metadata, package registration,
branch-targeted Organization Admin rollouts, device-targeted Agent Service rollouts,
Agent download/install/recovery, and backend status tracking. Production
signing custody, production storage/CDN policy, and physical-device release
validation remain release gates rather than active update-epic development
work.

For the current pilot/dev cycle, do not start new update branches unless a
fresh smoke exposes a regression. Fold remaining physical update and rollback
evidence into the real-device release validation loop.

## Package Registration

Register package metadata only after the artifact is built and signed:

- component: `organization-admin`, `agent-service`, or `player-shell`;
- version;
- channel: `internal`, `beta`, or `stable`;
- artifact URI;
- SHA-256 hash;
- signature;
- signature algorithm;
- size in bytes;
- release notes.

Stable-channel packages must not be registered without signature and hash
metadata. Package metadata is immutable after registration except explicit
state transitions such as rejected or retired.

## Rollout Sequence

1. Register the signed package in `internal`.
2. Create an internal rollout targeting one or more test devices.
3. Wait for device status reports:
   - `offered`;
   - `downloading`;
   - `downloaded`;
   - `deferred` when the Admin App is open outside its maintenance window or a
     critical command is active;
   - `ready-to-install` when the maintenance policy permits a graceful close;
   - `awaiting-app-exit` after the Admin App has accepted the bound shutdown;
   - `installing`;
   - `health-checking`;
   - `installed`.
4. Investigate any `failed` status before widening scope.
5. Register or promote equivalent metadata for `beta`.
6. Roll out to a limited branch or device set.
7. Register or promote equivalent metadata for `stable`.
8. Roll out. Platform Control publishes to "all clubs" of the package channel
   (target kind `all`, no target rows, so clubs created later are included) at
   100% by default; a smaller first wave is an explicit choice in the publish
   dialog and is widened from the row menu.

## Channels and pins

- A device sends the channel it was installed with (`Install:UpdateChannel`
  at enrollment, stored in the agent's `Agent:UpdateChannel`).
- `organizations.UpdateChannel`, set in Platform Control on the club card,
  overrides it for every PC of the club. Empty means "as installed". This is
  how a pilot club moves to `beta` and back without reinstalling PCs.
- `organizations.PinnedClientVersion` caps what the club is offered: no
  package newer than the pin, for any component.
- A rollout that targets single devices is a deliberate test and reaches those
  PCs whatever their channel.

## Waves, progress and auto-pause

- `BatchPercent` picks devices by a stable hash of rollout and device
  (`UpdateRolloutBucket`). `POST /api/platform/updates/rollouts/{id}/batch`
  only grows it, so every PC already in the wave stays in it.
- `GET /api/platform/updates/rollouts/{id}/progress` returns target PCs (by
  target and role), PCs in the wave, PCs that reported, PCs that did not, the
  count per status and up to 50 failed PCs with their message. Platform
  Control shows it under the rollout badge.
- When at least `Updates:AutoPauseMinFailedDevices` (3) PCs and at least
  `Updates:AutoPauseFailedPercent` (25%) of the reporting PCs end in `failed`
  or `rolled-back`, the server pauses the rollout and writes the counts into
  its reason. Resume it after the cause is understood. `0` disables it.
- Rollout states move only forward: `active` and `paused` can go to each
  other or to `completed`, `rollback-requested`, `rolled-back`, `cancelled`;
  `rollback-requested` can only end as `rolled-back` or `cancelled`. A fixed
  build ships as a new rollout.

## Device Behavior

The Agent calls:

```text
POST /api/devices/{deviceId}/updates/check
POST /api/devices/{deviceId}/updates/status
```

Both requests must use the device credential header. The backend decides whether
an update is eligible for that device. The Agent reports progress but does not
change rollout targeting or package metadata.

Delivery on the PC:

- The check runs at start and then every `UpdateCheckIntervalSeconds` (300)
  with a ±`UpdateCheckJitterPercent` (20%) spread, so PCs that came up together
  after a power cut drift apart instead of downloading in the same second.
- The MSI download keeps one `.partial` file per package and resumes it with an
  HTTP `Range` request after a break or a silent connection; a server that
  ignores the range gets the file rewritten from the start. Partials older than a
  day are removed. Delta updates fetch only changed files (`update-delta-design.md`).
- A package that fails the hash or signature check is deleted, so the second
  attempt downloads it again instead of reusing the same bytes.
- Agent and Player Shell install only on a locked (free) seat. If a guest takes
  the seat while the shell installs, the old shell keeps running and is closed
  at the first check after the seat is free.

## Organization Admin maintenance coordination

Setup Wizard provisions one device-bound coordination identity for both sides:

- `Agent__OrganizationAdminExecutablePath` points to the installed native app;
- `Agent__OrganizationAdminUpdateCoordinationPipeName` is unique per enrolled
  device;
- `Agent__OrganizationAdminUpdateCoordinationSecret` is HMAC-derived from the
  random device credential and device id; the source credential is never reused
  as the pipe secret or written to coordination diagnostics;
- matching `AFK4_ORGANIZATION_ADMIN_UPDATE_COORDINATION_*` machine variables let
  the interactive Admin App join the same local protocol.

The named pipe ACL permits only LocalSystem and the interactive Windows user.
The secret authenticates the length-prefixed messages but carries no package,
targeting, or rollout authority. Never print either the device credential or
the derived coordination secret. Safe diagnostics may record only whether a
value is configured, the pipe name, executable path, rollout/package ids, and
the returned coordination status.

For `organization-admin` updates:

1. A closed app may install immediately.
2. An idle open app is deferred outside the branch maintenance window. Inside
   the window, or after `Перезапустить и обновить`, Agent requests graceful
   shutdown bound to the exact rollout and package.
3. An app with a critical money/session/POS/device/shift command stays open and
   reports `deferred`; restart-now never bypasses this safety check.
4. Agent installs only after the app has persisted the acknowledgement and the
   process has exited. A successful install schedules one interactive relaunch.

## Rollback

The server never offers an older version and every MSI refuses a downgrade, so
fleet rollback is fix-forward: pause or flag the rollout, then publish a fixed
build. A device rolls back on its own only when its install fails (last known
good MSI, delta journal). Rollback is represented as explicit rollout/status
state, not deletion:

- `rollback-requested`;
- `rollback-started`;
- `rolled-back`.

When an Agent update fails, the PC must remain managed:

1. Keep the currently running Agent service in control until the replacement is
   verified.
2. Prefer staged download and prepared install before service restart.
3. Report failure with a useful message.
4. Keep Player Shell locked or session-controlled according to the current
   signed lease/runtime state.
5. Use a rollback package or previous known-good installer metadata.

Rollback has automated coverage at the Agent installer/recovery boundary and
must still be exercised on physical Windows hardware before commercial release.
It is not a separate near-term development branch unless real-device validation
finds a product defect.

## Remaining Release Gates

- production signing key storage;
- production object storage/CDN policy;
- service credential policy for package registration;
- physical Windows update and rollback evidence;
- clean-manager-workstation lifecycle evidence for closed, idle-open, and
  critical-command-open Admin App states.
