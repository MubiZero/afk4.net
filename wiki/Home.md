**Русская версия: [[О проекте]]**

# AFK4.NET

AFK4.NET is open-source software for running Windows computer clubs (cyber clubs, gaming cafés). It covers the whole club: the gaming PCs, the front desk and the owner's reports, with a cloud server that keeps the books.

Website: [afk4.net](https://afk4.net) · Download: [afk4.net/download](https://afk4.net/en/download.html) · Demo admin panel: [demo.afk4.net](https://demo.afk4.net) · License: [AGPL-3.0-or-later](https://github.com/MubiZero/afk4.net/blob/main/LICENSE)

## Who it is for

- **Club owners**: one place for sessions, payments, the cash desk, stock and reports across branches.
- **Club staff** (administrators, cashiers, technicians): a Windows app with the floor map of the hall, where they open and close PCs, sell time and goods, and run shifts.
- **Players**: the club screen on each gaming PC and a mobile app (Android and web) for their balance and visits.

## Parts

| Part | What it does |
|---|---|
| Platform server | Cloud backend (ASP.NET Core, PostgreSQL): accounts, devices, sessions, billing ledger, POS, shifts, reports, audit, updates. |
| Organization Admin ("Panel") | Native Windows app for club staff. The main screen is the floor map. |
| Agent service | Windows service on every club PC: talks to the server, opens and closes the PC by session, applies the kiosk restrictions and installs signed updates. |
| Player Shell | The screen a player sees on a gaming PC: locked, active session, warnings, end of time, game launcher. It replaces Explorer for the player account. |
| Setup wizard | First-run wizard that enrolls a PC into a club branch and sets its role. |
| Player app | Flutter app for players (Android and web). |

One installer covers every PC in the club; the setup wizard asks whether the PC is a gaming seat or an admin workstation. See [[Installation]].

## Project status

AFK4.NET is under active development and is being prepared for its first pilot clubs. Releases are published on [GitHub Releases](https://github.com/MubiZero/afk4.net/releases); the current state of work is tracked in the repository ([pilot plan](https://github.com/MubiZero/afk4.net/blob/main/docs/roadmap/pilot-plan-2026-10.md)).

## Pages

- [[Installation]]: installing AFK4.NET in a club
- [[Kiosk mode]]: what setup changes in Windows on gaming PCs and how to remove it
- [[Code signing and releases]]: how installers are built, signed and published
- [[Privacy and data]]: what data the software sends and where

## Contact

- Email: hello@afk4.net
- Telegram: [@MubiDev](https://t.me/MubiDev)
- Bugs and questions: [GitHub Issues](https://github.com/MubiZero/afk4.net/issues)
