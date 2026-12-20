**Русская версия: [[Установка в клубе]]**

# Installation

## Requirements

- Windows 10 or 11, 64-bit (current release). Support for Windows 7 to 11, including 32-bit, is being built: see [docs/roadmap/windows7.md](https://github.com/MubiZero/afk4.net/blob/main/docs/roadmap/windows7.md).
- Administrator rights during setup.
- Internet for sign-in and updates.
- A club organization and branch on the AFK4.NET server, and a staff account with the right to enroll PCs (owner or technician).

## Get the installer

Download the latest `afk4-client-<version>.exe` from [GitHub Releases](https://github.com/MubiZero/afk4.net/releases/latest) (the [download page](https://afk4.net/en/download.html) links there). The same installer is used on every PC in the club.

## Install one PC (with the wizard)

1. Run the installer as administrator.
2. When setup finishes, the setup wizard opens. If it cannot open right away, it opens at the next administrator sign-in, or from the Start menu.
3. Sign in with your club staff account.
4. Pick the branch and a free seat on the floor map. A missing seat can be created right in the wizard.
5. Pick the role:
   - **Gaming PC**: installs the Player Shell and sets up the [[Kiosk mode]];
   - **Admin workstation**: installs the Organization Admin app for the front desk.
6. The wizard enrolls the PC and starts the Agent service. The PC appears in the Panel.
7. Restart a gaming PC: it signs in to the player account and shows the club screen.

## Install a whole hall at once (silent, by code)

1. In the Panel open **Network → Install → A whole hall at once**, pick the branch, how long the code lives (a day, three days or a week) and how many PCs it may install, then press **Issue code**. The code is shown once, together with the ready command.
2. On each gaming PC, from a deployment tool or an elevated console:

   ```
   afk4-client-<version>.exe /quiet AFK4_INSTALL_CODE=XXXX-XXXX-XXXX-XXXX [AFK4_SEAT=PC-07]
   ```

   Without `AFK4_SEAT` the seat is matched by the PC's Windows name. If no seat matches, the PC still enrolls and can be placed on the floor map later.
3. Restart the PC.

The result is written to `%ProgramData%\AFK4\logs\setup-wizard.log`. The code only allows installing gaming PCs in its branch; it is stored on the server as a hash and never written to installer logs.

## Updates

After the first install, every part updates itself: the Agent service downloads update packages from the club's server, checks their signature and installs them. Clubs do not need to run the installer again.

## Uninstall

Open **Settings → Apps** and uninstall AFK4.NET (and AFK4.NET Agent, Player Shell, Panel or Setup Payload if they are still listed). Uninstalling the Agent removes the kiosk and every Windows change listed in [[Kiosk mode]].

More detail for operators: [Agent installer enrollment runbook](https://github.com/MubiZero/afk4.net/blob/main/docs/operations/agent-installer-enrollment.md).
