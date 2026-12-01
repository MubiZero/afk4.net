# AFK4 Platform Architecture Design

## Contents

- [Purpose](#purpose)
- [Core Decisions](#core-decisions)
- [System Overview](#system-overview)
  - [Cloud Backend](#cloud-backend)
  - [Platform Control](#platform-control)
  - [Organization Admin](#organization-admin)
  - [Windows Agent Service](#windows-agent-service)
  - [Player Shell](#player-shell)
- [Domain Model](#domain-model)
  - [Organization And Branch](#organization-and-branch)
  - [Platform Admins And Organization Lifecycle](#platform-admins-and-organization-lifecycle)
  - [Club Layout And Devices](#club-layout-and-devices)
  - [Players And Guests](#players-and-guests)
  - [Sessions](#sessions)
  - [Billing And Ledger](#billing-and-ledger)
  - [Tariffs And Packages](#tariffs-and-packages)
  - [POS And Inventory](#pos-and-inventory)
  - [Shifts And Cash Register](#shifts-and-cash-register)
  - [Audit](#audit)
  - [Updates](#updates)
- [Backend Modules](#backend-modules)
  - [Identity And Access](#identity-and-access)
  - [Tenancy](#tenancy)
  - [Platform Control](#platform-control-1)
  - [Club Operations](#club-operations)
  - [Device Management](#device-management)
  - [Sessions](#sessions-1)
  - [Billing And Ledger](#billing-and-ledger-1)
  - [POS And Inventory](#pos-and-inventory-1)
  - [Audit](#audit-1)
  - [Updates](#updates-1)
  - [Notifications](#notifications)
- [Organization Admin Design](#organization-admin-design)
- [Agent And Shell Design](#agent-and-shell-design)
- [Realtime Protocol And Reliability](#realtime-protocol-and-reliability)
  - [Channels](#channels)
  - [Agent Commands](#agent-commands)
  - [Reconnect And Reconciliation](#reconnect-and-reconciliation)
  - [Operator Reliability](#operator-reliability)
- [Grace Mode](#grace-mode)
- [Data And Transactions](#data-and-transactions)
- [Deployment And Updates](#deployment-and-updates)
  - [Environments](#environments)
  - [Backend](#backend)
  - [Platform Control Web](#platform-control-web)
  - [Client Updates](#client-updates)
  - [Installers](#installers)
- [Security Baseline](#security-baseline)
- [API And Contract Strategy](#api-and-contract-strategy)
- [Developer Experience And Quality Gates](#developer-experience-and-quality-gates)
- [Observability And Operations](#observability-and-operations)
- [Data Protection And Recovery](#data-protection-and-recovery)
- [MVP Scope](#mvp-scope)
- [Delivery Plan Set](#delivery-plan-set)
- [First Implementation Direction](#first-implementation-direction)
- [Open Decisions For Future Specs](#open-decisions-for-future-specs)

## Purpose

AFK4 is a cloud-first SaaS platform for managing computer clubs. The first
product release is a serious operator-grade platform, not a local-only server
or a prototype. It targets Windows-based clubs, includes an internal SaaS
Platform Control for platform administration and support, uses the native
Windows app Organization Admin for club operations, and controls gaming PCs through
installed Windows agents.

The platform is designed to compete architecturally with systems such as Senet, Langame, and SmartShell while keeping the first implementation feasible through a modular monolith backend and strict domain boundaries.

## Core Decisions

- The platform is cloud-first SaaS.
- There is no local club server in the MVP.
- The MVP includes an internal browser-based Platform Control for platform
  owner/support organization lifecycle management.
- The operator experience is a native Windows desktop application.
- Supported gaming PCs are Windows 7 to 11, x86 and x64 (owner, 2026-10-29 and
  2026-11-04; `docs/roadmap/windows7.md`). Console and TV seats
  are agentless: staff start and end their sessions by hand (2026-09-24).
- The backend is a .NET ASP.NET Core modular monolith.
- The database is PostgreSQL.
- The Organization Admin is a native .NET Windows desktop shell with a
  React/TypeScript operator UI. The window is `AFK4.WebHost` (Win32 + Miniblink,
  Native AOT, decided 2026-11-04).
- The gaming PC stack is split into Windows Agent Service and Player Shell UI.
- Realtime device communication uses SignalR over WebSockets with fallback behavior.
- Offline behavior is grace mode for already active sessions only.
- Billing supports prepaid, postpaid, packages, bonuses, manual corrections, refunds, and debts through an immutable ledger.
- The platform is multi-tenant from the start.
- POS, inventory, shifts, receipts, and payment provider abstraction are part of the MVP.
- Auto-updates are part of the platform architecture from the start.
- Audit trail is mandatory for critical actions, but full event sourcing is not used in the MVP.

## System Overview

The platform has five main runtime parts.

### Cloud Backend

The Cloud Backend is an ASP.NET Core modular monolith. It is deployed as one backend service at the start, backed by one PostgreSQL database. Internally it is split into strict business modules. Modules do not directly modify each other's tables. Cross-module behavior goes through application services, explicit contracts, and domain events.

The backend owns all business decisions: sessions, billing, tariffs, POS, roles, audit, updates, device commands, and reconciliation. It is the authoritative source of state.

### Platform Control

The Platform Control is an internal browser-based administration surface for
the AFK4 platform owner and support staff. It is not the cashier/operator UI
for clubs. It manages organizations, first branches, owner invites, subscription or
plan status, operational limits, organization health, support notes, and
suspend/reactivate actions.

The first implementation should keep Platform Control API endpoints inside the
same modular monolith under a separate platform-admin authorization boundary,
for example `/api/platform/...`. The web frontend may be deployed separately or
served as a distinct static frontend, but it must not share branch staff tokens
or branch-scoped operator permissions.

### Organization Admin

The Organization Admin is a native Windows desktop application built as a .NET host
with a React/TypeScript UI in an `AFK4.WebHost` window (Win32 + Miniblink, see
`docs/roadmap/windows7.md`). It is used by cashiers, operators,
administrators, branch managers, technicians, accountants, and owners depending
on permissions.

The main screen is the club floor map. Operators can see PC states, start and stop sessions, extend time, transfer players, lock or unlock machines, process payments, sell goods, and close shifts.

The Organization Admin connects directly to the Cloud Backend through typed APIs and
realtime subscriptions. It does not require or depend on a local server. The
web surface is packaged and launched by the native desktop host; AFK4 does
not use the Platform Control as the day-to-day club operations surface.

### Windows Agent Service

The Agent Service is installed on each gaming PC as a Windows Service with elevated privileges. It maintains an outgoing SignalR/WebSocket connection to the cloud, sends heartbeat and device state, receives commands, controls lock and unlock behavior, supervises the Player Shell, applies Windows policies, manages allowed and denied processes, reports installed applications, and participates in updates.

The Agent Service is the local enforcement component, but it is not the business authority. It executes cloud-approved commands and locally enforces signed leases for active sessions during temporary connectivity loss.

### Player Shell

The Player Shell is a separate Native AOT process hosting the React UI in `AFK4.WebHost` (Win32 + Miniblink), see `docs/roadmap/windows7.md`. Since the rewrite decided on 2026-09-24 it is the Windows shell of a dedicated player account: the per-user Winlogon `Shell` value points at it and the account signs in by autologon, with the password kept as an LSA secret. Players get no explorer, taskbar, or Start menu; the shell is both the lock screen and the game library, and it carries the system bar (language, keyboard layout, volume, microphone, network, clock) that the taskbar would otherwise provide.

Sign-in happens in the host, not in the page. Player tokens live only in host memory, are attached to API requests by the host, and are revoked on the server when the PC locks. Signing in by QR reuses the device's seating code: the shell shows it as a QR, the player app confirms it with the player's own session, the server issues tokens bound to that device, and the host redeems them. The shell never receives tokens from the phone directly.

The free PC shows a showcase whose manifest the device fetches and the host caches on disk, so it works without a connection. While a game is in the foreground the host hides the web view (`IsVisible = false`), suspends it, and lowers its memory target; warnings over games come from a separate small window. Animations touch only transform and opacity.

The Shell is not trusted as an authority. It cannot start, extend, or authorize sessions without the Agent Service and Cloud Backend.

## Domain Model

### Organization And Branch

`Organization` represents a platform organization: a company, club owner, or network.
`Branch` represents one physical club location. Every operational object
belongs to an organization and usually to a branch.

The MVP is multi-tenant from the start. Organization isolation is a core rule, not a later feature.

Organizations and branches have stable slugs for onboarding and client
connection. Organization lifecycle state is explicit: active organizations can operate,
suspended organizations keep read/support access but cannot perform new money,
session, POS, device enrollment, or rollout mutations, and deletion-pending
organizations are blocked from operational access. Plan code, subscription status,
limits, and support notes are platform-owned metadata.

### Platform Admins And Organization Lifecycle

`PlatformAdmin` represents an AFK4 operator or support account, not a club
staff user. Platform admins can cross organization boundaries only through explicit
Platform Control permissions and audited actions.

Organization lifecycle operations include provisioning organization and first branch,
issuing owner invites, changing plan/subscription status, updating limits,
suspending/reactivating organizations, and reading organization health. These operations
must not require direct PostgreSQL edits in staging or production.

### Club Layout And Devices

`Zone` groups seats inside a branch, such as main hall, VIP, bootcamp, or console area. `Seat` is the business-level place shown on the floor map. `Device` is the registered Windows PC agent attached to a seat. A seat without a device is valid: console and TV seats run sessions that staff start and end by hand, and nothing is enforced on the console.

The separation between seat and device allows a club to replace a PC, move hardware, or mark a seat as maintenance without corrupting session history.

### Players And Guests

`PlayerAccount` represents a registered player with profile, history, wallet, packages, bonuses, and restrictions. `GuestSession` allows fast operation without registration while still preserving session, payment, and audit records.

The MVP supports both guests and registered players.

### Sessions

`Session` represents usage of a seat/device by a guest or registered player. It stores branch, seat, device, tariff, pricing version, start and end timestamps, current state, lease information, payment mode, and event history.

Core operations are start, extend, transfer, pause where supported, end, force-end, reconcile, and mark failed.

Session state transitions are explicit. The MVP uses states such as requested, active, paused, ending, ended, failed, and reconciled.

### Billing And Ledger

Money is modeled through an immutable ledger, not a mutable balance field. Wallet balance is derived from ledger entries.

Ledger entry types include top-up, gameplay charge, package purchase, package consumption, bonus grant, bonus consumption, refund, manual correction, postpaid debt, debt payment, and reversal.

Errors are corrected by reverse or correction transactions. Historical ledger entries are not edited in place.

### Tariffs And Packages

Tariffs define pricing rules for time usage. Packages define prepaid or promotional bundles, such as hourly bundles, night packages, subscriptions, and bonus time.

Tariff calculation is versioned. A session keeps the tariff rule version used at the time it was started or extended so historical sessions are not recalculated incorrectly after tariff changes.

### POS And Inventory

POS is part of the MVP. The system supports product categories, products, stock, sales, returns, payment methods, receipts, and stock movements.

Gameplay charges, wallet ledger entries, and POS sales are connected but not merged into one model. A drink sale is a POS sale. A gameplay charge is a ledger entry. A session extension may create a ledger entry and a session event.

Player Shop commerce uses a reserved synthetic actor with stable id
`00000000-0000-4000-8000-000000000004` and display name `Player Shop` when a
non-null actor is required by POS, payment, ledger, receipt, or inventory data.
This identifier is never materialized as a `StaffUser` and must not be treated
as a staff foreign key. The linked `PlayerAccountId` remains the human
initiator and audit link; report projections resolve the reserved id to the
stable display name rather than a GUID fragment.

### Shifts And Cash Register

Operator shifts track who opened the shift, cash operations, sales, refunds, manual corrections, and closing reconciliation.

Shift reports are part of the MVP and must be suitable for day-to-day operator accountability.

### Audit

Audit is a separate immutable trail for critical operations. It records actor, organization, branch, target entity, action, timestamp, source application, device or IP context, and before/after details for configuration, role, tariff, inventory, device, and manual correction changes.

Audit is required for sessions, money, POS, inventory, roles, permissions, tariffs, devices, updates, and manual corrections.

### Updates

Update packages represent signed versions of Organization Admin, Agent Service, and Player Shell. Rollouts target channels, organizations, branches, device groups, or individual devices.

Rollouts support stable, beta, and internal channels, staged rollout, status tracking, and rollback.

## Backend Modules

### Identity And Access

Owns staff users, platform admin users, authentication, access tokens, device
credentials, roles, and permissions. MVP staff roles are owner, branch manager,
shift supervisor, cashier/operator, technician, and accountant/auditor.

The access model is permission-based RBAC with predefined staff roles in the
MVP. Platform-admin permissions are separate from branch staff permissions.
Custom roles can be added later without changing the authorization foundation.

### Tenancy

Owns organizations, branches, stable slugs, organization isolation, organization-aware
middleware, organization lifecycle state, and organization subscription/plan metadata.

Every branch/business request must resolve organization context explicitly. Cross-
organization access is forbidden for staff/device credentials. Platform-admin
cross-organization access is allowed only through the Platform Control authorization
boundary and must be audited.

### Platform Control

Owns platform-admin organization onboarding workflows, owner invites, plan/status/
limit updates, organization health projections, support notes, and suspend/reactivate
commands. It orchestrates tenancy, identity, audit, diagnostics, and deployment
status through explicit contracts rather than direct table mutation across
modules.

### Club Operations

Owns zones, seats, floor map configuration, seat state projections, branch settings, operator shifts, and operational views.

### Device Management

Owns device enrollment, device identity, heartbeat, state reporting, command dispatch, command status, installed applications, Windows policies, and device update eligibility.

### Sessions

Owns session lifecycle, leases, grace mode, transfers, start and end flows, session event history, and reconciliation after device reconnect.

### Billing And Ledger

Owns wallets, immutable ledger, prepaid and postpaid flows, packages, bonuses, debts, refunds, manual corrections, and idempotency for money-related operations.

### POS And Inventory

Owns product catalog, stock, stock movements, sales, returns, receipt model, payment provider abstraction, and mock/manual payment providers for the MVP.

### Audit

Owns audit event creation and querying. Other modules emit audit records through explicit audit contracts rather than writing audit tables directly.

### Updates

Owns update packages, signing metadata, release channels, rollout rules, rollout status, and rollback state.

### Notifications

Owns system notifications for operators, device alerts, session warnings, and future SMS, Telegram, or email adapters.

## Organization Admin Design

The Organization Admin is optimized for dense, repeated operational work rather than marketing-style UI.

Primary screens:

- Floor map as the default working screen.
- Context panel for selected seat, session, player, balance, package, timer, debt, and quick actions.
- POS screen with product selection, cart, payment, returns, and receipt actions.
- Players screen for search, registration, history, balance, packages, and restrictions.
- Cash screen for current sales, shift commands, cash operations, receipts, and refunds.
- Reports center for summary, historical shift/cash accountability, and revenue with sales and gameplay sources.
- Unified Events feed for operator actions and immutable audit evidence.
- Settings screens for zones, seats, tariffs, roles, products, devices, and updates.

Technical rules:

- Use a .NET Windows desktop host with an `AFK4.WebHost` window (Win32 + Miniblink, Native AOT).
- Use React + TypeScript for the operator UI.
- Keep generated/shared API DTOs aligned with `AFK4.Shared.Contracts`; the UI
  client may generate or hand-maintain TypeScript contracts, but backend
  contracts remain the source of truth.
- Use a typed frontend API layer and realtime state store for the floor map and
  operator notifications.
- Use local read cache only for UI responsiveness, never as financial or session authority.
- Require backend confirmation for critical operations.
- Support hotkeys and fast modal workflows.
- Display pending and failed states explicitly during network issues.
- Keep host-to-web bridges narrow: protected token storage, app configuration,
  native window lifecycle, and optional diagnostics. Business commands still go
  through backend APIs.

## Agent And Shell Design

The gaming PC runtime is split into an elevated service and a user-facing shell.

Agent Service responsibilities:

- Enroll device using a secure enrollment token or code flow.
- Maintain outgoing SignalR/WebSocket connection.
- Send heartbeat, device state, active session state, and local event backlog.
- Execute cloud commands.
- Enforce lock and unlock.
- Watchdog the Player Shell.
- Apply configured Windows restrictions.
- Manage allow and deny process policies.
- Restore expected state after reboot.
- Report installed applications, including per-user installs of the player
  account, and a hardware snapshot compared against the accepted configuration.
- Execute power commands: reboot and shutdown after the server has closed the
  session, sign-out, and wake-on-LAN relayed to a sleeping neighbour in the
  same LAN.
- Enter and leave maintenance: open explorer for staff in the player session
  and restore the kiosk afterwards.
- Apply server-driven security profiles and report what was enforced.
- Wipe launcher and browser sign-ins from exact paths after a session.
- Install signed updates safely, and come back after a crash through Windows
  service recovery.

Player Shell responsibilities:

- Act as the Windows shell of the player account (no explorer).
- Show the free PC as a club showcase, and a sign-in window with phone and PIN
  or QR from the player app.
- Let a signed-in player choose time and start from the club wallet.
- Show the session: game library, remaining time, balance, bar, top-up,
  extend, call an admin, step away, stand up.
- Show warnings over games and an end-of-session summary with a visit rating
  and optional tips.
- Provide the system bar in place of the taskbar.
- Request actions through Agent Service and the backend rather than making
  authoritative decisions.

Security approach:

- Enhanced Windows control is required in the MVP.
- Kernel-level drivers are excluded from the MVP.
- Agent and Shell must be resilient to process restarts.
- Service must be able to restore lock state after reboot.
- Shell must not be trusted for billing, session rights, or policy decisions.

## Realtime Protocol And Reliability

### Channels

REST API is used for commands, settings, POS, reports, reference data, authentication, and authoritative reads.

SignalR over WebSockets is used for realtime floor map state, agent commands, device status, session events, and notifications. The connection is outgoing from the club network, so no inbound ports are required.

Background jobs handle periodic tariff operations, timeout checks, update rollouts, audit processing, report projections, and maintenance work.

### Agent Commands

Every device command includes:

- `commandId`
- command type
- timestamp
- target device
- payload
- expected state or precondition where needed

Agent responses include accepted, completed, failed, or rejected.

Commands must be idempotent. Repeating lock, unlock, end session, or update commands must not corrupt local or cloud state.

The backend keeps command log and execution status.

### Reconnect And Reconciliation

After reconnect, the Agent sends:

- current local device state
- active local session state
- last known lease
- pending local event backlog
- installed component versions

The backend compares local snapshot with cloud state and performs reconciliation. The result may continue, end, relock, unlock, or mark a session as failed/reconciled.

### Operator Reliability

The Organization Admin does not treat realtime updates as final confirmation for critical operations. Critical operations must be confirmed by authoritative API responses.

Idempotency keys are mandatory for session start, session end, session extension, payments, refunds, POS sales, and manual ledger corrections.

## Grace Mode

Because the platform has no local server, offline mode is intentionally limited.

Allowed during temporary internet loss:

- Continue an already active session within its signed lease. For a session with a fixed paid end the
  backend signs the lease up to that end (owner decision of 2026-09-30): without connectivity the PC
  stays open until the paid time runs out and then locks itself, exactly as the backend would lock it
  online. A session without a fixed end (open tab) and a paused session keep a short lease, the
  branch grace window, because there is no paid end to sign.
- Show remaining time based on the lease.
- Keep enforcing lock and unlock based on the last valid session state.
- Record local device/session events for later upload.

Not allowed without cloud connectivity:

- Start a new session.
- Take payment.
- Extend time.
- Apply wallet changes.
- Change tariffs.
- Change roles or permissions.
- Perform POS sales.

The lease is signed by the backend and verified by the Agent. The Agent cannot create or extend leases by itself.

The Agent's offline grace window (measured from the last successful contact) only bridges an outage
for leases shorter than the paid end. It is never applied once the backend has named the paid end of the
session and that end has passed, so no minutes are given away past the paid time. Consequence to keep in
mind: a session ended early at the counter while the PC is offline keeps the PC open until the PC
reconnects (the `lock` command is delivered on the next heartbeat) or the paid end passes, whichever comes
first.

The player's sign-in on the PC is independent of the lease: after an outage an expired access token is
renewed by the shell host with the refresh token (valid 12 hours), so the player stays signed in to
their running session after reconnect.

## Data And Transactions

The MVP uses PostgreSQL as the source of truth. EF Core is used for migrations.

Data is organization-aware through organization and branch identifiers plus strict access filters. Modules may use separate database schemas or explicit table prefixes to maintain ownership boundaries.

Read models and projections are allowed for floor map, reports, and dashboards. They are not the write authority.

Critical data rules:

- Ledger entries are immutable.
- Corrections are represented by reversal or correction entries.
- POS sale states include draft, pending payment, paid, refunded, and voided.
- Session state transitions are explicit.
- Tariff and package rules are versioned.
- Audit is written for critical changes.
- Idempotency keys are mandatory for critical operations.
- Reports should be served from read models or aggregations where live joins would be fragile or slow.

Redis can be added later for caching and distributed coordination. It is not a source of truth.

## Deployment And Updates

### Environments

Development uses local services, Docker PostgreSQL, and mock/manual payment and receipt providers.

Staging mirrors production closely enough to test migrations, rollout behavior, Agent updates, and reconciliation.

Production runs the multi-tenant SaaS platform.

### Backend

The backend starts as one ASP.NET Core deployment. Background workers can run in the same process or a separate worker process depending on operational needs.

The backend must include structured logging, health checks, metrics-ready design, and externalized secrets.

### Platform Control Web

The internal Platform Control web frontend is a separate browser surface for AFK4
platform admins. It may be served as static assets beside the backend or
deployed as its own frontend, but it is logically separate from the Organization
Admin web assets packaged into the Windows desktop host.

Platform Control routes use platform-admin authentication, a separate token
audience/storage policy, and cross-organization audit. They must not accept branch
staff tokens for platform-owner operations.

### Client Updates

Organization Admin, Agent Service, and Player Shell updates are centrally managed.

Update requirements:

- signed packages
- stable, beta, and internal channels
- staged rollout
- targeting by organization, branch, device group, or device
- rollout status tracking
- rollback
- safe Agent update behavior that does not leave a PC accidentally unlocked or unmanaged

### Installers

The MVP client packaging baseline is WiX-authored MSI packages.

Organization Admin has its own WiX/MSI installer that packages the .NET desktop host,
the Miniblink library for the target architecture (no browser runtime is chained
or checked), and built React/TypeScript web assets. Agent Service and Player Shell share one coordinated gaming-PC
WiX/MSI installer because the gaming-PC surface needs per-machine installation,
Windows Service registration, controlled Shell deployment, recovery metadata,
and silent install support. MSIX is deferred as a future optional Organization Admin
distribution channel and is not used for Agent Service or Player Shell in the
MVP.

Update artifacts continue to use the central update package model: externally
hosted binary artifact, SHA-256 hash, signed package metadata, staged rollout,
status reporting, and rollback. Agents invoke MSI install or rollback through
the existing external install, rollback, and restart adapter boundary after
package hash and signature verification.

Device enrollment uses a secure branch/device enrollment token, QR code, or
short code flow. Installers must not ship durable device credentials or signing
keys.

## Security Baseline

Security is part of the MVP architecture, not a later hardening pass.

Authentication and authorization:

- platform admins authenticate separately from branch staff and device
  credentials;
- platform-admin permissions are separate from branch staff permissions;
- staff users authenticate against the Cloud Backend;
- predefined roles map to explicit permissions;
- backend endpoints enforce organization, branch, role, and permission checks;
- Organization Admin stores tokens using Windows-protected storage;
- refresh token rotation is required for long-lived operator sessions;
- device credentials are separate from staff credentials.
- support actions that cross organization boundaries require explicit platform-admin
  permission, reason context where applicable, and audit records.

Device enrollment:

- Agent enrollment uses a short-lived enrollment token or code created by an authorized operator or technician;
- the backend issues a durable device credential after enrollment;
- device credentials can be revoked from the Organization Admin;
- every device request includes device identity and organization/branch context;
- backend rejects device requests where route identity, credential identity, and payload identity do not match.

Operational security:

- secrets are never stored in repository config files;
- password hashing uses a modern .NET-supported password hasher or dedicated identity provider;
- audit records are written for failed privileged operations as well as successful ones;
- critical money, session, and device commands require idempotency keys;
- update packages must be signed before production rollout.

## API And Contract Strategy

The platform uses explicit contracts between backend, Platform Control,
Organization Admin, Agent Service, and Player Shell.

Rules:

- shared DTOs live in a dedicated contracts project;
- API contracts are versioned before production external integrations are introduced;
- internal module models are not exposed directly as API responses;
- device commands use stable command names and explicit payload schemas;
- platform-admin endpoints live under a separate route and authorization
  boundary, such as `/api/platform/...`, and must not reuse branch staff
  permission checks as a shortcut;
- breaking contract changes require a compatibility plan for older Organization Admin and Agent versions;
- public integration APIs are deferred until the core product stabilizes.

The first implementation can use simple REST endpoints and SignalR messages, but the structure must keep a clean separation between domain models, application commands, and transport DTOs.

## Developer Experience And Quality Gates

The repository must be comfortable for long-term product development.

Baseline requirements:

- one solution file for the first platform slice;
- separate projects for building blocks, contracts, backend, Organization Admin, Agent Service, and Player Shell;
- test projects aligned with production projects;
- pinned .NET SDK through `global.json`;
- shared build settings through `Directory.Build.props`;
- nullable reference types enabled;
- warnings treated as errors;
- short, focused modules instead of large cross-cutting files;
- clear README with local setup and first-run commands.

Quality gates:

- every domain rule starts with a focused test;
- backend endpoints get integration tests;
- contract serialization gets tests before clients depend on DTOs;
- Agent behavior gets unit tests around payloads, command handling, leases, and reconciliation;
- Organization Admin host logic gets .NET unit tests independent of the
  browser engine;
- Organization Admin React/TypeScript UI gets component, state, and API-client tests;
- full solution build and test suite are required before claiming a slice is complete.

## Observability And Operations

The backend and installed clients must be diagnosable from the start.

Backend observability:

- structured logs with organization, branch, actor, device, session, and correlation context where applicable;
- health endpoint;
- readiness checks once PostgreSQL and external providers are introduced;
- metrics-ready design for sessions, device connectivity, command latency, payment failures, and update rollout status;
- correlation IDs across Organization Admin requests, backend logs, and device commands.

Agent observability:

- local service logs;
- heartbeat status;
- last command status;
- update status;
- last successful cloud connection timestamp;
- local event backlog size.

Operator observability:

- visible pending and failed operation states;
- actionable errors for network, permission, payment, and device command failures;
- support diagnostics screen in a later UI slice.

Platform Control observability:

- organization health views must show organization status, latest known migration version
  where available, branch/device counts, recent operator sign-in activity, and
  recent support-relevant backend errors;
- suspend/reactivate, owner invite, plan/status/limit changes, and support note
  edits must be queryable through audit.

## Data Protection And Recovery

The MVP must be built assuming real clubs will depend on the data.

Requirements:

- PostgreSQL backups are mandatory before production;
- migrations must be repeatable in staging before production rollout;
- audit and ledger records are append-only;
- organization data export is a future administrative requirement;
- accidental destructive operations should be represented as reversals, voids, or corrections rather than deletes;
- production secrets and signing keys must be stored outside source control;
- update rollback must be tested before production Agent rollout.

## MVP Scope

The first full MVP includes:

- multi-tenant organizations and branches
- internal Platform Control for organization onboarding, owner invites,
  subscription/status controls, support notes, organization health, and suspension
- staff users, predefined roles, and permission-based access
- native `AFK4.WebHost` + React/TypeScript Organization Admin with floor map
- zones, seats, and Windows devices
- Agent Service and Player Shell
- SignalR realtime status and commands
- session start, extend, transfer, and end
- guest sessions and registered players
- mixed billing foundation
- immutable ledger
- tariffs and packages
- basic POS with catalog, stock, sales, returns, payment methods, and receipts
- shifts and cash register flows
- receipt and payment provider abstraction with mock/manual providers
- basic launcher
- enhanced Windows control without kernel driver
- grace mode for active sessions
- audit trail
- centralized updates with channels, rollout, and rollback
- basic Reports views for shifts, cash, and revenue with sales/gameplay
  sources, plus operator-action review through the unified Events feed

The MVP does not include:

- customer browser operational admin as the primary club UI
- full customer self-service billing portal beyond onboarding, subscription
  status, and support controls
- local club server
- Linux or macOS agents
- kernel-level anti-bypass driver
- full game library management with Steam, Epic, or Battle.net auto-updates
- country-specific fiscal integrations
- SMS, Telegram, or email integrations
- mobile player app
- microservices
- full-domain event sourcing
- advanced CRM or loyalty beyond basic bonuses and packages

## Delivery Plan Set

The architecture spec intentionally covers more than the first implementation plan. The MVP should be delivered through a sequence of focused plans, each producing working, testable software.

Recommended plan sequence:

1. **Vertical Slice Foundation**
   Repository, solution structure, shared contracts, backend health/floor-map endpoints, SignalR heartbeat, Agent skeleton, Organization Admin shell, Player Shell skeleton.

2. **Identity, Tenancy, And RBAC**
   Staff users, organizations, branches, predefined roles, permission checks, token storage, organization-aware API pipeline, audit for privileged actions.

3. **Platform Control And Organization Onboarding**
   platform-admin auth, organization lifecycle/status, slugs, owner invites,
   plan/subscription metadata, limits, organization health, support notes, and
   suspend/reactivate enforcement.

4. **Club Layout And Device Management**
   zones, seats, device enrollment, device credentials, device state, command log, command status, installed apps, device detail screens.

5. **Session Lifecycle And Grace Mode**
   start, extend, transfer, end, session state machine, signed leases, Agent lease validation, reconnect reconciliation, session audit.

6. **Billing, Ledger, Tariffs, And Packages**
   immutable ledger, prepaid/postpaid flows, packages, bonuses, debts, refunds, manual corrections, tariff versioning, idempotency.

7. **POS, Inventory, Shifts, And Receipts**
   products, categories, stock, sales, returns, shift open/close, cash reconciliation, receipt/payment provider abstraction with mock/manual providers.

8. **Organization Admin Production UX**
   real floor map state, context panel actions, POS workflows, player search, shift workflows, settings, role-aware navigation, hotkeys.

9. **Agent Enforcement And Player Shell**
   lock/unlock enforcement, watchdog, Windows policies, process allow/deny lists, reboot recovery, Shell session screen, basic launcher.

10. **Updates And Installers**
   signed packages, channels, rollout targeting, rollback, Operator installer, Agent/Shell installer, enrollment flow.

11. **Reports, Audit Review, And Operations**
    shift reports, sales reports, gameplay reports, operator action reports, audit search, diagnostics, backup/restore runbooks.

This split is deliberate. A single implementation plan for the whole MVP would be too large to execute safely and would mix unrelated risk areas.

## First Implementation Direction

Implementation should start with repository and solution scaffolding, not UI polish.

The first implementation slice is the **Vertical Slice Foundation** from the delivery plan set. It is not expected to complete billing, POS, identity, updates, or full device enforcement.

Recommended first slice:

1. Create the .NET solution and project structure.
2. Add backend modular monolith foundation.
3. Add shared contracts and domain primitives.
4. Add identity, tenancy, branch, zone, seat, and device foundations.
5. Add basic Organization Admin shell with an initial floor map view showing static seat cards.
6. Add Agent Service enrollment and heartbeat skeleton.
7. Add SignalR device status flow.
8. Add session lifecycle foundation.
9. Add ledger foundation.
10. Add POS foundation.

This order creates a working vertical path from cloud to Organization Admin to Agent before expanding billing, POS, updates, and reports.

## Open Decisions For Future Specs

The following decisions are intentionally deferred to focused implementation specs:

- Organization Admin React component library, state management, and visual design
  system.
- Exact PostgreSQL schema layout by module.
- Exact API route and contract naming.
- Agent Windows policy implementation details.
- Payment and receipt provider plugin contract.
- First production hosting provider and deployment topology.
- Optional future MSIX/App Installer distribution channel for Organization Admin.
- Exact Platform Control hosting shape: static frontend served beside the backend
  or separate frontend deployment.
- Production subscription billing provider and plan catalog source.
