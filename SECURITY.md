# Security policy

PortalStone runs on your own PC, reads your game files and serves a web page on your computer
(and, only if you switch it on, to your local network). Reports that help keep that safe are very
welcome.

## Supported versions

Only the newest stable release, and the newest beta, get security fixes. The app shows a banner
when a newer version is out; **Update & restart** installs it.

## Reporting a vulnerability

Please **do not open a public issue** for a security problem.

Report it privately through GitHub:
[Report a vulnerability](https://github.com/TillmanBuildsTech/PortalStone/security/advisories/new).
Include the version (shown at the bottom of every page), what you did, and what happened.

You can expect an acknowledgement within a week. Once a fix is released, the advisory is published
and you are credited unless you would rather not be.

## What is in scope

- The local web server: anything that lets another site, another user on the PC, or a device on
  the network read or change your data when it should not.
- The updater and installer: anything that could make PortalStone install files that are not an
  official release.
- The in-game addon.

Out of scope: problems that need someone who already controls your Windows account, and anything
that needs LAN access switched on while you are on a network you do not trust (the
**Connect a phone** page warns about this).
