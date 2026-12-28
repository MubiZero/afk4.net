# AFK4.NET MVP Product Requirements Document

Status: Draft for product review  
Last updated: 2026-09-24

## Contents

- [1. Product Summary](#1-product-summary)
- [2. Problem Statement](#2-problem-statement)
- [3. Target Users And Roles](#3-target-users-and-roles)
  - [Platform Admin / Platform Support](#platform-admin--platform-support)
  - [Organization Owner](#organization-owner)
  - [Branch Manager](#branch-manager)
  - [Shift Supervisor](#shift-supervisor)
  - [Operator](#operator)
  - [Technician](#technician)
  - [Accountant](#accountant)
  - [Player / Guest](#player--guest)
- [4. MVP Goals And Non-Goals](#4-mvp-goals-and-non-goals)
  - [MVP Goals](#mvp-goals)
  - [Non-Goals For The First MVP](#non-goals-for-the-first-mvp)
- [5. Core User Journeys](#5-core-user-journeys)
  - [Journey 1: Provision A New Organization](#journey-1-provision-a-new-organization)
  - [Journey 2: Connect Organization Admin To SaaS](#journey-2-connect-organization-admin-to-saas)
  - [Journey 3: Suspend Or Reactivate An Organization](#journey-3-suspend-or-reactivate-an-organization)
  - [Journey 4: Open A Shift](#journey-4-open-a-shift)
  - [Journey 5: Start A Guest Session](#journey-5-start-a-guest-session)
  - [Journey 6: Start A Registered Player Session](#journey-6-start-a-registered-player-session)
  - [Journey 7: Extend, Transfer, Or End Session](#journey-7-extend-transfer-or-end-session)
  - [Journey 8: Sell POS Items](#journey-8-sell-pos-items)
  - [Journey 9: Refund Or Manual Correction](#journey-9-refund-or-manual-correction)
  - [Journey 10: Device Goes Offline During Active Session](#journey-10-device-goes-offline-during-active-session)
  - [Journey 11: Close A Shift](#journey-11-close-a-shift)
  - [Journey 12: Roll Out Client Update](#journey-12-roll-out-client-update)
- [6. Functional Requirements](#6-functional-requirements)
  - [Identity, Tenancy, And RBAC](#identity-tenancy-and-rbac)
  - [Platform Control](#platform-control)
  - [Club Layout And Device Management](#club-layout-and-device-management)
  - [Session Lifecycle](#session-lifecycle)
  - [Billing, Ledger, Tariffs, And Packages](#billing-ledger-tariffs-and-packages)
  - [POS, Inventory, Shifts, And Receipts](#pos-inventory-shifts-and-receipts)
  - [Audit](#audit)
  - [Updates](#updates)
  - [Reports](#reports)
  - [Organization Admin](#organization-admin)
  - [Agent Service And Player Shell](#agent-service-and-player-shell)
  - [Club Showcase And Platform Advertising](#club-showcase-and-platform-advertising)
  - [SaaS Plans And Onboarding](#saas-plans-and-onboarding)
  - [Player App](#player-app)
- [7. Non-Functional Requirements](#7-non-functional-requirements)
  - [Security](#security)
  - [Reliability](#reliability)
  - [Performance](#performance)
  - [Observability](#observability)
  - [Data Protection](#data-protection)
- [8. MVP Release Phases](#8-mvp-release-phases)
  - [Phase 1: Vertical Slice Foundation](#phase-1-vertical-slice-foundation)
  - [Phase 2: Identity, Tenancy, And RBAC](#phase-2-identity-tenancy-and-rbac)
  - [Phase 3: Platform Control And Organization Onboarding](#phase-3-platform-control-and-organization-onboarding)
  - [Phase 4: Club Layout And Device Management](#phase-4-club-layout-and-device-management)
  - [Phase 5: Session Lifecycle And Grace Mode](#phase-5-session-lifecycle-and-grace-mode)
  - [Phase 6: Billing, Ledger, Tariffs, And Packages](#phase-6-billing-ledger-tariffs-and-packages)
  - [Phase 7: POS, Inventory, Shifts, And Receipts](#phase-7-pos-inventory-shifts-and-receipts)
  - [Phase 8: Organization Admin Production UX](#phase-8-organization-admin-production-ux)
  - [Phase 9: Agent Enforcement And Player Shell](#phase-9-agent-enforcement-and-player-shell)
  - [Phase 10: Updates, Reports, And Operations](#phase-10-updates-reports-and-operations)
- [9. Success Metrics](#9-success-metrics)
- [10. Risks And Open Decisions](#10-risks-and-open-decisions)
  - [Pricing And Platform Advertising](#pricing-and-platform-advertising)
  - [Windows Enforcement Complexity](#windows-enforcement-complexity)
  - [Fiscal And Payment Providers](#fiscal-and-payment-providers)
  - [Offline Expectations](#offline-expectations)
  - [Organization Isolation](#organization-isolation)
  - [Platform Control Security](#platform-control-security)
  - [Update Safety](#update-safety)
  - [UI Workflow Complexity](#ui-workflow-complexity)
  - [Organization Admin UI Runtime Migration](#organization-admin-ui-runtime-migration)
  - [Realtime Agent Protocol](#realtime-agent-protocol)
- [11. References](#11-references)

## 1. Product Summary

AFK4.NET is a cloud-first SaaS platform for managing Windows-based cyber clubs.
It is designed for real club operations: session control, PC state visibility,
operator workflows, payments, POS, shifts, audit, updates, and Windows endpoint
control.

AFK4 is not a local-only club server or a generic CRUD admin. The MVP uses an
ASP.NET Core cloud backend, an internal Platform Control for platform-owner
organization onboarding and support, a native Windows app Organization Admin for club
operations, a Windows Agent Service on gaming PCs, and a Player Shell UI. The
product should feel like serious platform software in the same category as
Senet, Langame, and SmartShell, while keeping the first release focused enough
to ship safely.

The first MVP must prove that a club can run day-to-day operations through AFK4:
open a shift, see the floor map, start and end sessions, accept payments, sell
POS items, control Windows PCs, handle temporary connectivity loss, close a
shift, audit critical actions, and centrally update installed client software.

## 2. Problem Statement

Cyber clubs need one operational system that keeps money, sessions, devices,
and operator accountability consistent. Fragmented tooling creates operational
risk:

- Operators can start, extend, or end sessions incorrectly.
- PC lock state can drift from paid session state.
- Cash, POS sales, gameplay charges, and refunds are hard to reconcile.
- Device status is not visible enough for fast troubleshooting.
- Manual corrections are difficult to audit.
- Tariff and package changes can corrupt historical interpretation if not
  versioned.
- Local-only systems complicate multi-branch visibility and centralized
  updates.
- Web-only tools are not ergonomic enough for fast cashier/operator workflows.

AFK4 should reduce these risks by making the cloud backend the business
authority, keeping the Organization Admin fast and native, and making every critical
money, session, POS, device, and configuration action explicit and auditable.

## 3. Target Users And Roles

### Platform Admin / Platform Support

Operates AFK4 as a SaaS business. Needs to onboard clubs, manage organization status,
plans, limits, owner invites, and support visibility without direct database
edits.

Primary needs:

- create organizations and first branches;
- issue owner/admin invites;
- set plan, subscription status, and operational limits;
- suspend or reactivate organizations safely;
- inspect organization health, deployment state, and recent support-relevant errors;
- perform and review audited support actions;
- manage fellow platform staff, invite, assign role, disable access, without
  editing the database directly;
- reset a colleague's second factor when they lose their authenticator device.

### Organization Owner

Owns one or more organizations or branches. Needs high-level visibility into
revenue, utilization, shifts, inventory, staff activity, device health, and
rollouts.

Primary needs:

- multi-branch visibility;
- reliable financial and operational reports;
- role and permission control;
- audit history for sensitive actions;
- confidence that devices and updates are centrally managed.

### Branch Manager

Runs day-to-day branch operations. Needs control over floor layout, tariffs,
staff, devices, inventory, shifts, and issue handling.

Primary needs:

- configure zones, seats, and devices;
- review shift performance;
- manage staff behavior and corrections;
- monitor device and session problems;
- maintain stock and POS catalog.

### Shift Supervisor

Oversees a working shift and handles escalations. Needs fast visibility into
active sessions, operator actions, cash state, refunds, corrections, and device
issues.

Primary needs:

- confirm or perform sensitive corrections contextually, without leaving the
  canonical receipt, client, session, or shift workflow;
- handle failed payments, session disputes, and device errors;
- close shifts with accurate reconciliation.

### Operator

Works the front desk. Needs the fastest possible path for common workflows:
start sessions, extend time, accept payments, sell goods, move players, end
sessions, and answer basic player questions.

Primary needs:

- floor map as the default screen;
- fast guest and registered player flows;
- clear payment and POS actions;
- visible pending and failed states;
- low-friction shift workflows.

### Technician

Maintains PCs and installed software. Needs device state, enrollment, lock
state, installed component versions, and update status.

Primary needs:

- enroll and replace devices;
- troubleshoot offline or failed devices;
- see Agent and Shell versions;
- apply or monitor update rollout;
- inspect device command status.

### Accountant

Reviews financial and operational history. Needs immutable financial records,
audit history, shift reports, POS reports, and correction history.

Primary needs:

- ledger-backed financial data;
- shift close reports;
- POS sales and returns;
- gameplay charge history;
- manual correction and refund audit.

### Player / Guest

Uses a gaming PC through a controlled Player Shell and a phone through the
player app. May be anonymous (a guest seated by an admin) or a registered
platform account with a per-club wallet, packages, cashback, and history.

Primary needs:

- sit down without the counter: phone number and PIN, or a QR scanned with the
  player app, on the free PC; choose the time and start from the club wallet;
- clear locked and active session state, remaining time, and warnings;
- a game library that works as the desktop of the gaming PC;
- extend, top up, order from the bar, call an admin, and stand up early from
  the PC itself;
- rate the visit when the session ends.

## 4. MVP Goals And Non-Goals

### MVP Goals

The first full MVP must allow a Windows-based cyber club to run core
operations through AFK4:

- manage organizations, branches, staff users, predefined roles, and
  permissions;
- provide an internal Platform Control for organization provisioning, owner
  onboarding, subscription/status controls, organization health, and support actions;
- manage zones, seats, and Windows devices;
- show a usable native Windows app Organization Admin floor map implemented through a
  .NET desktop shell and React/TypeScript UI (the window is `AFK4.WebHost`, Win32 +
  Miniblink, see `docs/roadmap/windows7.md`);
- run Agent Service and Player Shell on gaming PCs;
- report device status and receive cloud-approved commands through realtime
  infrastructure;
- start, extend, transfer, and end sessions;
- support guest sessions and registered player accounts;
- support prepaid, postpaid, packages, bonuses, debts, refunds, and manual
  corrections through an immutable ledger;
- manage tariffs and packages with versioned calculation;
- provide basic POS with products, categories, stock, sales, returns, payment
  methods, and receipts;
- support operator shifts and cash reconciliation;
- provide receipt and payment provider abstraction with mock/manual providers;
- provide basic launcher and enhanced Windows control without a kernel driver;
- support grace mode for already active sessions during temporary connectivity
  loss;
- write audit records for critical actions;
- centrally manage signed updates with channels, staged rollout, status, and
  rollback;
- provide basic reports for shifts, sales, gameplay time, cash operations, and
  operator actions.

### Non-Goals For The First MVP

The first MVP intentionally excludes:

- customer-facing browser operations admin as the primary day-to-day club
  operations UI;
- full self-service customer billing portal beyond onboarding, subscription
  status, and support controls;
- local club server;
- Linux or macOS agents;
- kernel-level anti-bypass driver;
- full Steam, Epic, or Battle.net game library management and auto-updates
  (the club's game list with covers from a platform catalog is in scope;
  installing and updating games is not);
- country-specific fiscal integrations;
- Telegram integrations (owner alerts are planned right after launch);
- microservices;
- full-domain event sourcing;
- discounts, promo codes, client groups, and gift certificates before the first
  club (planned right after it; loyalty today is cashback, referral, and
  packages);
- own hardware: console controllers, locker relays, room sensors, cash
  acceptors;
- disk freezing and diskless boot servers (clubs keep their own tools; the
  agent must tolerate them);
- remote desktop to gaming PCs;
- sessions without an account paid by QR at the PC (without an account only an
  admin seats a guest).

SMS, email, push, and the mobile player app were non-goals of the May draft;
they have since been built and are part of the product.

## 5. Core User Journeys

### Journey 1: Provision A New Organization

1. Platform Admin signs in to Platform Control with a password, then confirms
   a time-based one-time code from an authenticator app before reaching the
   platform workspace.
2. Platform Admin creates an organization and first branch with stable slugs.
3. Platform Admin selects plan/subscription status and initial operational
   limits.
4. System creates the organization boundary, default branch roles, and owner invite.
5. Owner receives an invite or setup code and signs in to continue branch setup.

Success criteria:

- no direct PostgreSQL edit is needed to onboard a club;
- organization and branch slugs are unique and stable;
- owner invite is short-lived, auditable, and revocable;
- organization lifecycle status is visible to platform support.

### Journey 2: Connect Organization Admin To SaaS

1. Organization Owner or Branch Manager installs Organization Admin.
2. Organization Admin asks for organization/branch slug or invite/setup code instead
   of raw GUIDs.
3. Backend resolves the organization and branch and then authenticates the staff user.
4. Organization Admin stores only approved connection/session state in protected
   Windows storage.
5. After authorization succeeds, staff with `shifts.open` must pass the
   authoritative open-shift check before reaching the branch workspace. If no
   shift is open, the Organization Admin requires them to open one or sign out.
   Staff without `shifts.open`, and staff entering a branch that already has an
   open shift, continue to their first permitted workspace without this gate.

Success criteria:

- a normal club user does not copy organization or branch GUIDs;
- connection state is scoped to one approved organization/branch;
- invalid, suspended, or revoked organizations cannot continue to operational flows;
- support can identify which organization and branch the app is trying to reach.

### Journey 3: Suspend Or Reactivate An Organization

1. Platform Admin opens an organization in Platform Control.
2. Platform Admin changes organization status with a required reason.
3. Backend records an audit entry and applies status enforcement.
4. Suspended organizations cannot create new sessions, POS sales, payments, device
   enrollments, or update rollouts. Running sessions can still be ended and checked out,
   and the open shift closed (a new one opens only while sessions still run). Paid bar
   orders can be served or refunded, and the offline cash journal is still accepted.
   Players of the club can read and cancel, but not book,
   top up or buy.
5. Platform Admin can reactivate the organization after the issue is resolved.

Success criteria:

- suspension is explicit, auditable, and reversible;
- historical reports and audit remain readable for support;
- new revenue/session/device mutations are blocked while suspended;
- Organization Admin shows actionable blocked-organization errors.

### Journey 4: Open A Shift

1. Operator signs in to the native Organization Admin.
2. Backend resolves organization, branch, role, and permissions.
3. If the operator has `shifts.open`, the app checks the authoritative current
   shift immediately after sign-in or native session restore. When no shift is
   open, the operator must open one with a starting cash amount or sign out.
4. System records shift open event and audit trail.
5. Operator lands on the floor map and can begin normal work.

Success criteria:

- shift state is visible in the Organization Admin;
- all money and POS operations are linked to the open shift;
- opening a shift is auditable.

### Journey 5: Start A Guest Session

1. Operator selects a free seat from the floor map.
2. Operator chooses guest session, a tariff, and either a fixed time or an open
   tab. A guest has no account: a guest pays cash at the desk (owner decision
   2026-09-30).
3. For a fixed time the Panel names the exact price by the tariff rules and the
   operator takes that cash at start. For an open tab nothing is taken at start.
4. Backend validates branch, seat, device, tariff, shift, and the quoted price.
   Taking cash requires an open shift; without one the start is refused with
   `open_shift_required`.
5. Backend creates the session and records the money: one cash payment in the
   shift drawer and one game-revenue ledger entry without a player (account
   type `cash`), so the shift's Z-report and the revenue summary count the same
   game revenue.
6. Backend sends the device unlock command.
7. Agent unlocks the PC and reports command status.
8. Floor map updates session and device state.
9. Extending a fixed-time guest (+15/+30) is another cash payment by the tariff
   of the session: the price is quoted first and sent back as the amount the
   operator named, so a changed tariff refuses instead of charging another sum.
10. An open-tab guest pays by the fact at "End and settle", in cash, by the
    tariff of the session. A fixed-time guest who leaves early gets no automatic
    refund (the cash was taken up front); the settlement window says so.

Success criteria:

- no session starts without backend approval;
- a guest never sits for free except through an explicit, audited comp;
- money and session state are consistent;
- device state becomes visible to the operator;
- duplicate requests do not create duplicate sessions or charges.

### Journey 6: Start A Registered Player Session

1. Operator searches for or creates a player account.
2. Operator selects player wallet, package, bonus, or postpaid mode where
   allowed.
3. Backend validates player restrictions, balance/package state, tariff, and
   device availability.
4. Backend starts the session and creates required ledger/session events.
5. Agent unlocks the PC and Player Shell displays session state.

Success criteria:

- wallet/package usage is ledger-backed;
- player history remains traceable;
- tariff version is preserved for the session.

### Journey 7: Extend, Transfer, Or End Session

1. Operator selects an active session.
2. Operator chooses extend, transfer, pause where supported, end, or force-end.
3. Backend validates state transition and permissions.
4. Backend applies ledger/session changes and sends device command if needed.
5. Operator sees pending, success, or failed status.

Success criteria:

- invalid state transitions are rejected;
- money adjustments are immutable ledger entries;
- device commands are idempotent;
- session history remains complete.

### Journey 8: Sell POS Items

1. Operator opens POS workflow during an active shift.
2. Operator adds products to cart.
3. Backend validates stock and prices.
4. Operator takes payment through configured mock/manual provider in MVP.
5. Backend records sale, payment, stock movement, receipt, and shift linkage.

Success criteria:

- stock changes are auditable;
- sale states are explicit;
- returns and voids do not delete history.

### Journey 9: Refund Or Manual Correction

1. Authorized staff member opens a session, ledger entry, POS sale, or shift
   item.
2. Staff member chooses refund, reversal, void, or manual correction.
3. Backend validates permission and requires reason.
4. Backend creates reversal/correction records rather than editing history.
5. Audit trail captures actor, target, before/after context, and reason.

Success criteria:

- financial history is immutable;
- correction is traceable and reportable;
- unauthorized staff cannot perform sensitive changes.

### Journey 10: Device Goes Offline During Active Session

1. Agent loses cloud connectivity.
2. Existing active session continues only within last valid signed lease; for a session with a
   fixed paid end the lease covers the whole paid time, so the PC stays open until that end and
   then locks.
3. Player Shell shows state based on local lease.
4. Agent records local event backlog.
5. After reconnect, Agent sends local state and backlog.
6. Backend reconciles cloud and local state.

Success criteria:

- no new sessions, payments, POS sales, or time extensions happen offline;
- existing active session does not fail before its paid end because of an outage, and the player
  is not signed out of the running session when the connection returns;
- backend remains the authority after reconnect.

### Journey 11: Close A Shift

1. Operator or supervisor initiates shift close.
2. System summarizes gameplay charges, POS sales, refunds, cash movements,
   manual corrections, and expected cash.
3. Staff enters counted cash and reconciliation notes.
4. Backend closes shift and writes audit records.
5. Reports become available for manager/accountant review.

Success criteria:

- shift cannot close with unresolved blocking inconsistencies unless an
  authorized override is recorded;
- report data is stable after close;
- corrections after close remain explicit.

### Journey 12: Roll Out Client Update

1. Authorized user uploads or selects a signed package.
2. User chooses channel and rollout target.
3. Backend starts staged rollout.
4. Agent reports download, install, success, failure, or rollback state.
5. Operator/technician can see rollout status.

Success criteria:

- unsigned packages cannot be deployed to production;
- rollout can target organization, branch, group, or device;
- rollback is supported;
- update behavior must not leave a PC unmanaged or accidentally unlocked.

## 6. Functional Requirements

### Identity, Tenancy, And RBAC

- The system must support organizations and branches.
- Staff users must authenticate against the backend.
- Predefined organization roles must include Organization Owner, Branch Manager,
  Shift Supervisor, Operator, Technician, and Accountant. Platform Admin and
  Platform Support remain separate platform-domain roles.
- Authorization must be permission-based, not hardcoded only by role name.
- Every business request must resolve organization and branch context.
- Cross-organization access must be rejected by default.
- Critical privileged actions must write audit records.

### Platform Control

- The system must provide an internal browser-based Platform Control for AFK4
  platform-owner and support administration.
- Platform-admin authentication must be separate from staff and device
  authentication.
- Platform Control actions must provision organizations, first branches, stable
  slugs, default role mappings, and owner invites without direct database
  edits.
- Organization lifecycle states must include at least active, suspended, and
  deletion-pending states.
- Organization plan code, subscription status, basic limits, and support notes must
  be visible and mutable by authorized platform admins.
- Platform Control must expose organization health signals: app/database state where
  available, last operator sign-in, latest migration version, branch/device
  counts, and recent support-relevant errors.
- Suspend/reactivate operations must require a reason, be idempotent where
  practical, and write audit records.
- Suspended organizations must be blocked from new money, POS, session, device
  enrollment, and rollout mutations while preserving support/report reads.
- Customer day-to-day operational work remains in the native Organization Admin.
- Platform Control sign-in must require a second factor (authenticator-app
  code) after password for every platform role, with one-time recovery codes
  issued at setup and an admin-driven reset path for a colleague who loses
  their device.
- Platform Control must let an authorized full admin manage platform staff
  access: invite by code, assign role, and disable access, without direct
  database edits. A platform admin must not be able to demote or disable their
  own account, and the last active full admin must not be demotable or
  disableable.
- Platform Control must support a time-boxed, reason-required support mode
  that lets platform staff open a session inside a specific organization's
  admin app to help with configuration. Support-mode sessions must default to
  read access, allow writes only in a narrow, explicitly allowed set of
  operational areas, exclude money-related areas entirely, and record every
  action to the organization's own audit trail with the acting platform admin,
  grant, and reason attached.

### Club Layout And Device Management

- Branches must contain zones and seats.
- Seats must be separate from physical devices.
- A Windows device must be enrollable and attachable to a seat.
- A seat may have no device: console and TV seats are agentless. Admins start
  and end their sessions by hand; tariffs, cash, reports, and the floor map
  treat them like PC seats, and nothing is enforced on the console.
  Implemented as an agentless device of role `console` on the seat (plan
  `2026-09-25-console-seats.md`); the admin ends the session when time is up.
- Device state must include online/offline, lock state, Agent version, Shell
  version, and last heartbeat.
- Device commands for gaming PCs include lock/unlock, reboot, shutdown,
  wake-on-LAN (sent by another online agent in the same LAN, since the cloud
  cannot reach a sleeping PC), sign-out, and a message on the player's screen.
  The Organization Admin can select several seats at once.
- The Organization Admin can put a PC into maintenance: the agent opens the
  Windows desktop for staff and the seat shows as in service until it is
  returned.
- Agents report a hardware snapshot; a change against the accepted
  configuration alerts the club.
- Backend must store command status for device actions.
- Device identity must be separate from staff identity.

### Session Lifecycle

- The MVP must support session start, extend, transfer, pause where supported,
  end, force-end, and reconciliation.
- Session states must be explicit: requested, active, paused, ending, ended,
  failed, and reconciled.
- Session commands must be idempotent.
- Session must preserve tariff rule version used at start or extension time.
- Critical session actions must require backend confirmation.
- A registered player can start a session from the gaming PC itself: sign in
  on the PC, choose the time, pay from the club wallet. The tariff in force at
  the start moment prices the whole session, extensions included.
- Players do not pause their own sessions (pause is an admin action). They may
  end early and get unused prepaid time back by the tariff's rules.

### Billing, Ledger, Tariffs, And Packages

- Ledger entries must be immutable.
- Wallet balance must be derived from ledger entries.
- Supported ledger entry types must include top-up, gameplay charge, package
  purchase, package consumption, bonus grant, bonus consumption, refund, manual
  correction, postpaid debt, debt payment, and reversal.
- Errors must be corrected through reversal or correction entries.
- Tariff calculation must be versioned.
- Packages and bonuses must be represented explicitly and auditable.
- Payments and money-related operations must use idempotency keys.

### POS, Inventory, Shifts, And Receipts

- Product catalog must support categories and products.
- Inventory must support stock movements.
- POS sale states must include draft, pending payment, paid, refunded, and
  voided.
- Returns and voids must not delete original sale records.
- Sales must link to shift, operator, payment method, and receipt record.
- Receipt and payment providers must be abstracted.
- MVP must include mock/manual providers before country-specific integrations.
- Player-initiated Shop sales and refunds must retain `PlayerAccountId` as the
  human initiator and use the platform's reserved Player Shop system actor for
  required non-null financial/inventory actor fields. The reserved actor is not
  a staff user and must display deterministically as `Player Shop` in reports.

### Audit

- Audit trail must be immutable for critical operations.
- Audit records must include actor, organization, branch, action, target,
  timestamp, source app, device/IP context where available, and before/after
  details where relevant.
- Audit must cover sessions, money, POS, inventory, roles, permissions,
  tariffs, devices, updates, and manual corrections.

### Updates

- Organization Admin, Agent Service, and Player Shell must support centralized
  updates.
- Packages must be signed before production rollout.
- Channels must include stable, beta, and internal.
- Rollout must support targeting by organization, branch, device group, and device.
- Rollout status and component versions must be visible.
- Rollback must be supported.

### Reports

- Organization Admin reports must provide `Сводка`, `Смены и касса`, and `Выручка`.
- The shift/cash report must cover shift reconciliation and cash operations.
- The revenue report must preserve sales and gameplay revenue/time as explicit
  sources rather than separate top-level tabs.
- Operator actions must remain queryable and exportable through the unified
  immutable `События` feed rather than being duplicated in Reports.
- Critical reports should use read models or aggregations where live joins would
  be fragile or expensive.
- Reports must preserve historical interpretation of tariffs, packages,
  payments, and corrections.

### Organization Admin

- Organization Admin must remain the native Windows desktop application for
  day-to-day club operations; it must not become the Platform Control.
- Organization Admin must use a .NET desktop shell hosting a React/TypeScript UI
  for the operator experience. The window is `AFK4.WebHost` (Win32 + Miniblink,
  Native AOT, owner decision of 2026-11-04), see `docs/roadmap/windows7.md`.
- The desktop shell owns Windows integration such as process lifetime,
  protected token storage, environment configuration, native packaging, and
  safe host-to-web bridges. Business state remains backend-authoritative.
- Floor map must be the default working screen.
- Organization Admin must show pending and failed states explicitly.
- Critical actions must wait for backend confirmation.
- Organization Admin must support fast workflows for session actions, POS, players,
  shifts, and settings.
- Local cache may improve UI responsiveness but must not be financial or
  session authority.

### Agent Service And Player Shell

- Agent Service must run on Windows 7 to 11 gaming PCs, x86 and x64 (owner,
  2026-10-29 and 2026-11-04: nearly half of the club PCs in Tajikistan run
  Windows 7). Windows XP is not supported. Plan and state: `docs/roadmap/windows7.md`.
- Agent Service must maintain outgoing cloud communication.
- Agent Service must send heartbeat, device state, active session state, and
  local event backlog.
- Agent Service must execute backend-approved commands.
- Agent Service must enforce lock/unlock state and restore expected state after
  reboot.
- Agent Service must supervise Player Shell and restart it; the Windows
  service itself must restart on failure.
- The Player Shell replaces explorer.exe for a dedicated Windows player account
  with autologon: players get no Windows desktop, taskbar, or Start menu.
- Player Shell must show the free PC as a club showcase with the PC number, a
  sign-in window (phone and PIN, or QR from the player app), time selection,
  the session with a game library, bar, top-up, extend, call-an-admin and
  stand-up actions, warnings over games, and an end-of-session summary with a
  visit rating and optional tips to the admin.
- Player Shell must provide a system bar (interface language, keyboard layout,
  volume, microphone, network, clock), because there is no taskbar.
- Locking the PC signs the player out and revokes their tokens on the server.
- The agent applies server-driven security profiles (removable storage, browser
  downloads, blocked windows, lock and user switching), wipes launcher and
  browser sign-ins after a session, and reports what it actually enforced.
- The shell hides and suspends its web view while a game is in the foreground,
  and its animations use compositor-only properties so they never cost the
  game a frame.
- Player Shell must not be trusted for billing, authorization, or session
  rights.

### Club Showcase And Platform Advertising

- The free PC shows a showcase: club news marked for the PC screen, tariffs
  and products the owner marks as featured, and automatic cards (packages,
  bar, the next tournament).
- On the free plan every third showcase card is a platform ad sold by AFK4.
  Ads are labelled «Реклама» and name the advertiser; they never advertise
  another club, alcohol, tobacco, or betting; they are targeted by city and
  club only, never by player; and they appear only on the lock screen and the
  end-of-session summary, never during a paid session.
- Platform Control manages advertisers, campaigns, creatives, moderation, and
  impression reports. The agent counts impressions in aggregate, without
  linking them to players.

### SaaS Plans And Onboarding

- Free plan: up to 10 PCs, 1 branch, up to 3 staff, with platform ads.
- Paid: 10 TJS per PC per month above the first 10. Current reading, to be
  confirmed in the billing spec: only PCs beyond ten are billed, counted across
  the organization; the free-plan limits are lifted and platform ads are off.
- A club starts a 30-day trial and a 7-day promised payment itself. An unpaid
  subscription falls back to the free plan instead of blocking the club.
- A club moving from other software imports its guests with balances and
  bonuses as opening balances in the ledger; the club owner provides the export
  under a data-processing agreement.
- A referred club that starts paying earns the referring club a free month.
- A public demo of the Organization Admin runs on sample data and resets
  nightly.

### Player App

- The player app (Flutter, Android and web) is the player-facing product: club
  catalogue, booking, top-up, packages, shop orders, cashback, referral,
  reviews, friends, tournaments, and remote session control.
- The app signs a gaming PC in by scanning the QR on its sign-in window.
- Clubs may run a monthly leaderboard (club-scoped and opt-in, never across
  clubs) and quests with rewards.
- Booking a specific PC is a club setting; by default the club assigns the
  seat.

## 7. Non-Functional Requirements

### Security

- Platform-admin authentication and authorization must be separate from branch
  staff authentication and device authentication.
- Staff authentication and device authentication must be separate.
- Operator tokens must be stored using Windows-protected storage.
- Refresh token rotation is required for long-lived operator sessions.
- Device enrollment must use short-lived enrollment token, QR, or code flow.
- Device credentials must be revocable.
- Backend must reject requests where route identity, credential identity, and
  payload identity conflict.
- Platform-admin support actions that cross organization boundaries must be explicit,
  permission-checked, reasoned, and audited.
- Secrets must not be stored in repository config files.

### Reliability

- Backend is the source of truth for sessions, money, POS, and device commands.
- Realtime updates are not final confirmation for critical actions.
- Idempotency is required for critical money, POS, session, and device commands.
- Agent reconnect must support reconciliation.
- Grace mode must only continue already active sessions within signed lease
  limits.

### Performance

- Floor map should update quickly enough for front-desk operation.
- Common operator actions should avoid unnecessary multi-screen navigation.
- Reports should not depend on fragile live joins in critical workflows.
- Backend should be structured to add read models and caching without changing
  business authority.

### Observability

- Backend logs must be structured and include organization, branch, actor, device,
  session, and correlation context where applicable.
- Backend must expose health checks.
- Agent must expose or log heartbeat state, last successful cloud connection,
  command status, update status, and local event backlog size.
- Organization Admin must display actionable errors for network, permission, payment,
  and device command failures.

### Data Protection

- PostgreSQL backups are mandatory before production.
- Migrations must be tested in staging before production rollout.
- Audit and ledger records must be append-only.
- Destructive operations should be represented as reversals, voids, or
  corrections rather than deletes.
- Signing keys and production secrets must be stored outside source control.

## 8. MVP Release Phases

### Phase 1: Vertical Slice Foundation

Repository, solution, shared contracts, health endpoint, floor map endpoint,
heartbeat endpoint, SignalR foundation, Agent skeleton, Operator shell, Player
Shell skeleton.

### Phase 2: Identity, Tenancy, And RBAC

Organizations, branches, staff authentication, predefined roles, permissions,
organization-aware pipeline, token storage, and audit for privileged actions.

### Phase 3: Platform Control And Organization Onboarding

Internal platform-admin authentication, organization lifecycle/status, organization
and branch slug provisioning, owner invite flow, plan metadata, basic limits,
support notes, organization health views, and suspend/reactivate enforcement.

### Phase 4: Club Layout And Device Management

Zones, seats, device enrollment, device credentials, device state, command log,
command status, installed apps, and device detail workflows.

### Phase 5: Session Lifecycle And Grace Mode

Start, extend, transfer, end, session state machine, signed leases, Agent lease
validation, reconnect reconciliation, session audit.

### Phase 6: Billing, Ledger, Tariffs, And Packages

Immutable ledger, prepaid and postpaid flows, wallet, packages, bonuses, debts,
refunds, manual corrections, tariff versioning, and idempotency.

### Phase 7: POS, Inventory, Shifts, And Receipts

Product catalog, stock, sales, returns, shift open/close, cash reconciliation,
receipt/payment provider abstraction, and mock/manual providers.

### Phase 8: Organization Admin Production UX

Realtime floor map state, context panel actions, POS workflow, player search,
shift workflow, settings, role-aware navigation, and hotkeys.

### Phase 9: Agent Enforcement And Player Shell

Lock/unlock enforcement, watchdog, Windows policies, process allow/deny lists,
reboot recovery, Player Shell session screen, and basic launcher.

### Phase 10: Updates, Reports, And Operations

Signed packages, channels, rollout targeting, rollback, installers, audit
search, reports, diagnostics, backup/restore runbooks.

## 9. Success Metrics

The MVP should be evaluated by operational correctness and speed, not only by
feature count.

Product success indicators:

- operator can start a normal session from floor map with minimal steps;
- Platform Admin can provision a new organization, first branch, and owner invite
  without a database edit;
- Organization Admin can connect to an organization/branch using slug or setup code rather
  than copied GUIDs;
- operator can extend and end sessions without state ambiguity;
- device lock state is visible and reconciles with backend session state;
- shift close report matches gameplay, POS, refunds, and cash movements;
- ledger-derived balances remain consistent after refunds and corrections;
- device heartbeat and command state are visible to operator/technician;
- temporary connectivity loss does not break already active sessions inside
  lease limits;
- update rollout status is visible and rollback path exists;
- audit trail can explain who changed money, sessions, devices, tariffs, roles,
  and inventory.

Candidate measurable targets for later validation:

- start guest session in under 15 seconds for a trained operator;
- provision organization, first branch, and owner invite in under 5 minutes for a
  platform admin;
- floor map state update visible within 2 seconds under normal connectivity;
- 100 percent of money-changing operations represented by ledger entries;
- 100 percent of critical admin actions represented by audit records;
- shift close report generated in under 5 seconds for a normal branch day;
- successful staged update status reported for every targeted device.

## 10. Risks And Open Decisions

### Pricing And Platform Advertising

At 10 TJS per PC above ten, one club brings little money, and if most clubs in
the market run ten PCs or fewer the free plan takes almost all of them. Ads on
a club's own screen may annoy owners, and the Tajik advertising law (labelling,
banned categories, an audience with many teenagers) must be checked before the
first campaign. Langame already operates in Dushanbe through the Colizeum
chain; the first targets are independent clubs.

### Windows Enforcement Complexity

Enhanced Windows control without a kernel driver is required for the MVP, but
bypass resistance and reboot recovery need focused design and testing.

### Fiscal And Payment Providers

The MVP starts with mock/manual providers. Country-specific fiscal integrations
are intentionally deferred, but the provider abstraction must not block them.

### Offline Expectations

Because there is no local server, offline behavior is intentionally limited.
This must be communicated clearly to operators and owners to avoid mismatched
expectations.

Since the pilot plan of 2026-10-25 the front desk is the exception: the
Organization Admin seats a guest, settles a session and sells goods for cash
without internet, then syncs without double charges. Design and stages:
`docs/roadmap/offline-front-desk.md`. Gaming PCs still only continue sessions
that were already active.

### Organization Isolation

Organization isolation is required from the start. Mistakes here are high impact and
must be covered by architecture, tests, and review.

### Platform Control Security

Platform-admin capability crosses organization boundaries by design. Platform
Control must keep platform-admin identity, staff identity, support actions,
organization status changes, and support notes separated and audited so AFK4 can
manage customers without creating hidden database-side operations. The
implemented boundary for cross-organization access is support mode: a
platform admin requests a grant against one organization with a required
reason and a capped duration, redeems a one-time, short-lived access ticket to
open a session inside that organization's admin app, gets read access across
the app but write access limited to a small allowed set of operational areas
(branch settings, devices, staff, floor map, branch profile), is excluded from
every money-related area, and has each action in the session written to the
organization's own audit log alongside the platform admin's identity, the
grant, and the stated reason: rather than platform admins holding standing
credentials inside customer organizations.

### Update Safety

Agent updates must not leave a PC unmanaged, unlocked, or half-updated. Rollback
and status reporting need dedicated implementation plans.

### UI Workflow Complexity

The Organization Admin must stay fast and dense without becoming confusing. Complex
flows such as refunds, transfer, postpaid debt, package consumption, and shift
close need focused UX design.

### Organization Admin UI Runtime Migration

The Organization Admin runtime moved from WPF-rendered screens to a .NET desktop
shell with a React/TypeScript UI, and then from WebView2 to `AFK4.WebHost`
(Win32 + Miniblink, Native AOT) so that one build runs on Windows 7 to 11
(`docs/roadmap/windows7.md`). Both steps preserved the native Windows app boundary, protected token storage,
packaging/update model, backend-authoritative critical actions, and staging
smoke capability.

### Realtime Agent Protocol

The vertical slice includes HTTP heartbeat plus backend SignalR broadcast. The
full MVP requires an outgoing Agent SignalR/WebSocket connection for command and
state flow. This needs a dedicated follow-up plan.

## 11. References

- [Project README](../../README.md)
- [Architecture spec](../design/2026-05-12-afk4-platform-architecture-design.md)
