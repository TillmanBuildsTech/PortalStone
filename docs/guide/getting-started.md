---
title: Getting started
---

# Getting started

You need Windows 10 or 11 and World of Warcraft. PortalStone is built and tested against
**WoW Forever** (the `_forever_` folder).

## 1. Download

Download both files. These links always give you the newest version:

| Download | What it is |
| --- | --- |
| [`PortalStone-Setup.exe`](https://github.com/TillmanBuildsTech/PortalStone/releases/download/downloads/PortalStone-Setup.exe) | The app |
| [`PortalStone-addon.zip`](https://github.com/TillmanBuildsTech/PortalStone/releases/download/downloads/PortalStone-addon.zip) | The in-game addon (recommended) |

They are also the **Get the app** and **Get the addon** buttons at the top of every page.

## 2. Install the addon

The combat log has no record of your talents, gear, professions, gold or the consumables you buy and
use. The addon saves those, and
keeps combat logging switched on so you never lose a session.

1. Close the game.
2. Unzip the addon into `World of Warcraft\_forever_\Interface\AddOns`.
3. Check that `AddOns\PortalStone\PortalStone.toc` now exists.
4. Start the game and make sure **PortalStone Sensor** is ticked in the AddOns list.

Skipping the addon? Then type `/combatlog` each time you log in. Sessions still work, but
[Instance costs](instance-costs.md), the [Sensor](sensor.md) page and per-character gold do not. See
[what the addon adds](the-addon.md).

## 3. Install the app

1. Run `PortalStone-Setup.exe`. If Windows warns that it is from an unknown publisher,
   choose **More info**, then **Run anyway**.
2. Follow the wizard and check the World of Warcraft folder it found.
3. Finish. Your browser opens at <http://127.0.0.1:48120>.

Prefer PowerShell? This downloads the newest setup, checks its published checksum and runs it:

```powershell
irm https://raw.githubusercontent.com/TillmanBuildsTech/PortalStone/main/install.ps1 | iex
```

PortalStone runs quietly in the background from the time you sign in to Windows. Open it any time
from the **PortalStone** shortcut on your desktop or in the Start menu, or go to
<http://127.0.0.1:48120> in your browser.

## 4. Play, then look

Play as usual. Your first session appears on the [Sessions](sessions.md) page within a minute or so
of combat. Log out or `/reload` once to fill in the [Sensor](sensor.md) page.

### In-game commands

| Command | What it does |
| --- | --- |
| `/psense` | Show the current character snapshot and whether logging is on |
| `/psense write` | Take a snapshot now |
| `/psense newlog` | Start a new combat log file, for example before a raid you want to upload |
| `/psense log off` | Stop the addon keeping combat logging on |
| `/psense log on` | Resume it |
| `/psense ledger` | Show the purchases and consumable uses recorded for this character |

If you use another addon that only logs inside instances, such as AutoCombatLogger, turn it off.

## Updating

PortalStone shows a banner when a new version is out. Click **Update & restart**. Tick
**Include pre-releases** on the banner, or on [Diagnostics](diagnostics.md), if you want betas too. If the new version
will not start, the old one is put back, and your history carries over either way. To update the
addon, close the game and unzip the new version over the old one.

[← Home](../index.md) · [What the addon adds →](the-addon.md)
