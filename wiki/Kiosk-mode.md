**Русская версия: [[Киоск режим]]**

# Kiosk mode

To turn a club PC into a gaming seat, AFK4.NET changes Windows settings. This page lists everything it changes and how it is undone. The same list is on the [download page](https://afk4.net/en/download.html#changes); both follow the code of the Agent service and the setup wizard.

## What setup changes on a gaming PC

**Player account and club screen.** A local account `AFK4 Player` is created with automatic sign-in. For that account the Player Shell replaces Explorer, so the player sees only the club screen. The lock screen and the first sign-in animation are turned off, and Windows Hello passwordless sign-in is turned off so automatic sign-in works on Windows 11. The autologon password is kept as an LSA secret, not as plain text in the registry.

**Restrictions for the player** (Windows policies, applied to the player account where Windows allows it):

- always: no locking the PC, no changing the password, no switching users, no signing out;
- Task Manager is blocked while the PC is locked;
- if the club turns them on in its settings: the Run dialog, USB and other removable storage, downloads and private mode in Chrome and Edge, a list of blocked websites in Chrome and Edge, and hidden drives in Explorer.

**AFK4.NET Agent service.** Runs as the system, talks to the club server, opens and closes the PC by session and installs signed updates.

**Firewall rules.** Open only to the club's local network: TCP 47615 (desk commands without internet) and TCP 80 on the admin PC (game cache).

**hosts file.** While the club's game cache is on, a block between the "AFK4 game cache" markers is added to route Steam and Epic downloads to the cache. Other lines are left untouched.

**Wake over the network.** Windows Fast Startup is turned off and the network card may wake the PC with a magic packet, so the club can turn PCs on before opening.

**Idle and scheduled shutdown.** If the club enables it, free PCs turn themselves off.

AFK4.NET does not install drivers and does not change anything outside this list.

## How to remove it

**Uninstall** AFK4.NET in **Settings → Apps**. Uninstalling the Agent:

- removes the kiosk: deletes the player account and returns Windows sign-in to how it was before;
- removes the firewall rules, the "AFK4 game cache" block in hosts and the Windows restrictions;
- turns Fast Startup back on if AFK4.NET turned it off.

Updates do not trigger this cleanup; only a full uninstall does.

**What stays:** the network card's permission to wake the PC (it opens nothing) and the `C:\ProgramData\AFK4` folder with logs and the PC key, so a reinstall does not need a new enrollment. If the PC leaves the club, delete that folder.

**Remove only the kiosk** and keep the software: run the setup wizard with `--remove-kiosk` from an elevated command prompt. The PC then shows in the Panel as not a gaming seat until the wizard is run again.
