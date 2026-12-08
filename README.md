<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/brand/portalstone-lockup.svg">
  <img alt="PortalStone" src="assets/brand/portalstone-lockup-light.svg" height="56">
</picture>

# PortalStone

**See what your World of Warcraft sessions actually looked like.** PortalStone reads the combat log
and addon data the game already writes to your PC, keeps the history, and shows it in your browser.
Your data stays on your computer: no account, no upload.

PortalStone is in beta.

## What you get

| Page | What it shows |
| --- | --- |
| **Sessions** | Every play session: damage, healing, kills, deaths and a timeline of where you went |
| **Runs** | Each dungeon, raid and battleground, with comparisons against your earlier runs |
| **PvP** | Your battleground and player-versus-player record |
| **People** | Who you have been playing with |
| **Dashboards** | Your own views: drag, resize and choose the chart and time window |
| **Tracked** | Values you follow over time, such as gold per character and across accounts |
| **Addons** | What your installed addons have saved, with any number available to track |
| **Sensor** | Each character's spec, gear, professions, lockouts and played time |

## What you need

- Windows 10 or 11
- World of Warcraft. PortalStone is built and tested against **WoW Forever** (`_forever_`).
- [Node.js](https://nodejs.org) version 24 or newer

## Install

There are two downloads on the [releases page](https://github.com/TillmanBuildsTech/PortalStone/releases).
Take the newest version of each.

| Download | What it is |
| --- | --- |
| `portalstone-<version>.zip` | The app |
| `PortalStone-addon-<version>.zip` | The in-game addon (recommended) |

You do not need the "Source code" files.

### 1. The addon

The combat log has no record of your talents, gear, professions or gold. The addon saves those, and
keeps combat logging switched on so you never lose a session.

1. Close the game.
2. Unzip `PortalStone-addon-<version>.zip` into
   `World of Warcraft\_forever_\Interface\AddOns`.
3. Check that you now have `AddOns\PortalStone\PortalStone.toc`.
4. Start the game and make sure **PortalStone Sensor** is ticked in the AddOns list.

Without the addon, type `/combatlog` in game each time you log in. Sessions still work; the Sensor
page and per-character gold do not.

### 2. The app

1. Install Node.js 24 or newer.
2. Unzip `portalstone-<version>.zip` into a folder you will keep, such as `Documents\PortalStone`.
3. Double-click `portalstone.cmd`.

Your browser opens at <http://127.0.0.1:48120>. Leave the black window open while you use
PortalStone; close it to stop. It looks for new data every 60 seconds.

## Everyday use

Play as usual, then open the page. Combat results appear while you play. Character details such as
gear and gold are written by the game only when you **log out, exit or type `/reload`**.

### In-game commands

| Command | What it does |
| --- | --- |
| `/psense` | Show the current character snapshot and whether logging is on |
| `/psense write` | Take a snapshot now |
| `/psense newlog` | Start a new combat log file, for example before a raid you want to upload |
| `/psense log off` | Stop the addon keeping combat logging on |
| `/psense log on` | Resume it |

If you use another addon that only logs inside instances, such as AutoCombatLogger, turn it off.
More detail is in the [addon guide](addons/PortalStone/README.md).

### View it on your phone

Open **Connect a phone**, tick **Serve to my local network** and scan the QR code. Your phone must
be on the same network. While this is on, anyone on that network can open your dashboard and change
it, so leave it off on shared or public Wi-Fi.

## Updating

PortalStone shows a banner when a new version is out.

- **App:** close it, unzip the new version into a new folder and run `portalstone.cmd` from there.
  Your history is stored separately and carries over.
- **Addon:** close the game and unzip the new version over the old one.

## Your data and privacy

Your history is one file: `%LOCALAPPDATA%\PortalStone\portalstone.db`. Copy it to back it up.
PortalStone never writes inside your game folder.

It does use the internet for these things, none of which uploads your history:

- Checking GitHub for a new version, at startup and every six hours.
- Looking up the appearance of your equipped items on Wowhead (item numbers only), for the 3D model.
- Loading the 3D model viewer from Wowhead's and public script servers when you open a model.
- Fetching item names, only if you configure a source for them.

## Troubleshooting

| Problem | What to do |
| --- | --- |
| The window says Node is not recognized, or mentions `node:sqlite` | Install Node.js 24 or newer, then try again |
| "No World of Warcraft install found" | Open a terminal, run `setx PORTALSTONE_WOW_DIR "D:\Games\World of Warcraft"` with your own game folder, then double-click `portalstone.cmd` again |
| "Port already in use" | PortalStone is probably already running. Open <http://127.0.0.1:48120> |
| No sessions | Check that combat logging was on while you played (`/psense`) |
| Sensor page is empty | Check the addon is enabled, then `/reload` |
| Numbers look wrong or a log failed | Open **Diagnostics** and include what it shows in a [bug report](https://github.com/TillmanBuildsTech/PortalStone/issues) |

## Removing it

Close the app and delete its folder, then delete `Interface\AddOns\PortalStone`. To erase your
history too, delete `%LOCALAPPDATA%\PortalStone`.

## For developers

See [docs/DEVELOPING.md](docs/DEVELOPING.md). To run PortalStone as an always-on Windows service,
see [docs/SERVICE.md](docs/SERVICE.md).
