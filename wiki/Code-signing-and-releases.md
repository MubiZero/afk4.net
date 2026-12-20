**Русская версия: [[Подпись кода и выпуски]]**

# Code signing and releases

## Where releases come from

- Installers are built by [GitHub Actions](https://github.com/MubiZero/afk4.net/actions) from the source code in this repository, on GitHub-hosted Windows runners.
- Every change goes through a pull request; `main` is protected and nothing merges without a green `PR Verification Result` check.
- Releases are published on [GitHub Releases](https://github.com/MubiZero/afk4.net/releases). The download button on [afk4.net](https://afk4.net/en/download.html) points to the latest release.

## What is signed

The AFK4.NET installer and the MSI packages of its parts: the Agent service, the Player Shell, the Organization Admin app (Panel) and the setup wizard. We do not sign anyone else's software.

Free code signing provided by [SignPath.io](https://signpath.io), certificate by [SignPath Foundation](https://signpath.org).

Full policy: [Code signing policy](https://afk4.net/en/code-signing.html).

## Roles

- **Committers and reviewers**: repository members with write access ([contributors](https://github.com/MubiZero/afk4.net/graphs/contributors)). Outside contributions are reviewed by a member before merging.
- **Approvers**: the project owner ([@MubiZero](https://github.com/MubiZero)), who approves every signing request by hand.

All members use multi-factor authentication on GitHub and SignPath.

## Updates

Besides the Authenticode signature on installers, every update package carries signed metadata. The Agent service on each club PC checks that signature before installing an update.

## Verify a download

Right-click the installer, open **Properties → Digital Signatures**, and check that the signature is valid. Report anything suspicious to hello@afk4.net.
