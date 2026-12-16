<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/brand/portalstone-lockup.svg">
  <img alt="PortalStone" src="assets/brand/portalstone-lockup-light.svg" height="56">
</picture>

# PortalStone

[![Latest release](https://img.shields.io/github/v/release/TillmanBuildsTech/PortalStone?include_prereleases&sort=semver&filter=v*&label=release)](https://github.com/TillmanBuildsTech/PortalStone/releases)
[![CI](https://github.com/TillmanBuildsTech/PortalStone/actions/workflows/release.yml/badge.svg?branch=main&event=push)](https://github.com/TillmanBuildsTech/PortalStone/actions/workflows/release.yml?query=branch%3Amain)
[![Virus scan](https://img.shields.io/github/check-runs/TillmanBuildsTech/PortalStone/main?nameFilter=virus-scan&label=virus%20scan)](https://github.com/TillmanBuildsTech/PortalStone/actions/workflows/release.yml?query=branch%3Amain)

**See what your World of Warcraft sessions actually looked like.** PortalStone reads the combat log
and addon data the game already writes to your PC, keeps the history, and shows it in your browser.
Your data stays on your computer: no account, no upload. Free and open source under the
[MIT License](LICENSE).

<a href="https://github.com/TillmanBuildsTech/PortalStone/releases/download/downloads/PortalStone-Setup.exe"><img alt="Download the PortalStone app for Windows" src="assets/brand/download-app.svg" height="84"></a>
<a href="https://github.com/TillmanBuildsTech/PortalStone/releases/download/downloads/PortalStone-addon.zip"><img alt="Download the PortalStone in-game addon" src="assets/brand/download-addon.svg" height="84"></a>

[How to install](#install) · [All versions](https://github.com/TillmanBuildsTech/PortalStone/releases)

<img width="1080" height="1080" alt="portalstone-app-1080x1080" src="https://github.com/user-attachments/assets/aba6c77a-5f20-455f-a284-77a58fccdbc1" />

**[Read the user guide →](https://tillmanbuildstech.github.io/PortalStone/)** It walks through
installing PortalStone and every page of the app, with screenshots.

<p align="center">
  <img src="docs/images/demo.gif" alt="A tour of PortalStone: the Sessions page, a raid session, Runs, Instance costs for a raid run, the Dungeon DPS and Raid roster scorecards, a dashboard, a tracked gold chart, and the phone layout" width="960">
</p>

## Install the addon and it all just works

Install the app and the free in-game addon, then play as you normally do. You need no other addon
and nothing to configure: every page below fills itself in from what the game writes to your PC.

### Instance costs: what your raid night really cost

<p align="center">
  <a href="docs/guide/instance-costs.md"><img src="docs/images/screens/instance-costs.webp" alt="The Instance costs page: cost per run as stacked bars of flasks, potions, elixirs and food, and weapon oils, with last run, cost per boss kill and total cards above a table of runs" width="960"></a>
</p>

Flasks, potions, elixirs, food and weapon oils add up fast, and the game never tells you what a run
actually cost. The addon keeps a ledger of what you buy from vendors and the auction house (and what
you paid), and of every consumable you use, when and in which instance. PortalStone turns that into
the gold each **dungeon, raid or battleground run** took:

- **Cost per run and per boss kill**, charted over the weeks, split into flasks, potions and runes,
  elixirs and food, and weapon oils.
- **Every boss pull priced.** With the run in your combat log, each potion lands on the pull it was
  drunk in; flasks and food sit between pulls.
- **What you paid, or what it would cost today.** Uses are matched to your own purchases, oldest
  first. If you use [Auctionator](https://www.curseforge.com/wow/addons/auctionator), its scanned
  prices add a "market now" view and show how much you saved by buying early. It is optional.
- **Only real uses count.** Selling, mailing, banking or trading a potion is not a use, and conjured
  food and water is free.

[Read the Instance costs guide →](docs/guide/instance-costs.md)

### Scorecards: set the bar, and see who clears it

<p align="center">
  <a href="docs/guide/scorecards.md"><img src="docs/images/screens/scorecard-roster.webp" alt="A raid roster scorecard: every raid member graded gold, silver or bronze for each of the last six raid nights, with roles and a rising or slipping trend" width="960"></a>
</p>

Decide what a good run looks like, and PortalStone grades every one against it, past and future,
from the combat log you already have:

- **Tiers you define.** Gold, silver and bronze, or up to five of your own, each with checks such as
  damage while engaged, deaths, interrupts, overheal, boss kills, wipes or clear time against your
  own average.
- **Any grain.** Each dungeon run, boss fight, raid night, session, day or week.
- **A raid roster.** Grade every member your log saw, each role (damage, healing, tank) against its
  own bar, night after night, with who is rising and who is slipping.
- **Ready-made templates** (Dungeon DPS, Clean raid night, Raid roster by role, Healer efficiency,
  Weekly gold), and **Suggest thresholds** sets the bars from your own history.
- **Streaks and history.** Your current and best streak, a tier-over-time chart, what the next tier
  up missed, and a dashboard card. Change the rules and all your history is graded again.

[Read the Scorecards guide →](docs/guide/scorecards.md)

### For raiders and group leaders

| Feature | What it does |
| --- | --- |
| [**Runs**](docs/guide/runs.md) | Each dungeon, raid and battleground, with boss kills and wipes, and comparisons against your earlier clears |
| [**People**](docs/guide/people.md) | Everyone you have grouped with, how often, and the role they played |

### Every session, automatically

| Feature | What it does |
| --- | --- |
| [**Sessions**](docs/guide/sessions.md) | Every sitting at the game: damage, healing, kills, deaths and a timeline of where you went |
| [**PvP**](docs/guide/pvp.md) | Who killed you, who you killed, and your K/D |
| **Never lose a log** | The addon keeps combat logging on everywhere, all the time. `/psense newlog` gives a raid its own file to upload |

### Your characters, recorded

The combat log has no record of talents, gear, gold or lockouts. The addon saves them each time you
log out or `/reload`.

| Feature | What it does |
| --- | --- |
| [**Sensor**](docs/guide/sensor.md) | Each character's spec and talent build (with every respec), gear and item level, stats, professions, lockouts, XP and played time |
| [**Tracked**](docs/guide/tracked.md) | Gold per character and across every account, level, played time and item level, charted over time |

### Make it yours

| Feature | What it does |
| --- | --- |
| [**Dashboards**](docs/guide/dashboards.md) | Your own views: drag, resize and choose the chart and time window |
| [**Addons**](docs/guide/addons.md) | What your other installed addons have saved, with any number available to track |
| [**Queries**](docs/guide/queries.md) | Your own logic over any addon's data, such as total gold across characters or quests done, kept as history |
| [**Connect a phone**](docs/guide/connect-a-phone.md) | Open PortalStone on your phone over your home Wi-Fi |
| [**Appearance**](docs/guide/appearance.md) | A colour theme, or your own wallpaper, behind every page |

**[See everything the addon adds →](docs/guide/the-addon.md)**

## What you need

- Windows 10 or 11
- World of Warcraft. PortalStone is built and tested against **WoW Forever** (`_forever_`).

## Install

Get both files with the buttons at the top of this page:

| Download | What it is |
| --- | --- |
| `PortalStone-Setup.exe` | The app |
| `PortalStone-addon.zip` | The in-game addon (recommended) |

### 1. The addon

The combat log has no record of your talents, gear, professions, gold or the consumables you buy
and use. The addon saves those, and keeps combat logging switched on so you never lose a session.

1. Close the game.
2. Unzip `PortalStone-addon.zip` into
   `World of Warcraft\_forever_\Interface\AddOns`.
3. Check that you now have `AddOns\PortalStone\PortalStone.toc`.
4. Start the game and make sure **PortalStone Sensor** is ticked in the AddOns list.

Without the addon, type `/combatlog` in game each time you log in. Sessions, Runs, PvP, People and
Scorecards still work; Instance costs, the Sensor page and per-character gold do not.

### 2. The app

1. Run `PortalStone-Setup.exe`. Windows may warn that it is from an unknown publisher:
   choose **More info**, then **Run anyway**.
2. Follow the wizard. Check the World of Warcraft folder it found.
3. Finish. Your browser opens at <http://127.0.0.1:48120>.

Or do the same from PowerShell. This downloads the newest setup file, checks it against its
published checksum and runs it:

```powershell
irm https://raw.githubusercontent.com/TillmanBuildsTech/PortalStone/main/install.ps1 | iex
```

It installs for your Windows account only, needs nothing else installed, and runs quietly in the
background from the time you sign in. Open it any time from the **PortalStone** shortcut on your
desktop or in the Start menu, or at <http://127.0.0.1:48120>. It looks for new data every 60 seconds.

### Verify your download

Every release is scanned with Microsoft Defender before it is published. No scan can promise a file
is safe, so you can also check for yourself:

- **It arrived intact.** Run `Get-FileHash <file>` and compare the result with the matching `.sha256`
  file of the newest version on the [releases page](https://github.com/TillmanBuildsTech/PortalStone/releases).
- **It was built from this code.** With the [GitHub CLI](https://cli.github.com) installed and signed
  in, run `gh attestation verify <file> -R TillmanBuildsTech/PortalStone`.
- **Other antivirus engines.** Upload the file to [VirusTotal](https://www.virustotal.com).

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
| `/psense ledger` | Show how many purchases and consumable uses are recorded for this character |

If you use another addon that only logs inside instances, such as AutoCombatLogger, turn it off.
More detail is in the [addon guide](addons/PortalStone/README.md).

### View it on your phone

Open **Connect a phone**, tick **Serve to my local network** and scan the QR code. Your phone must
be on the same network. While this is on, anyone on that network can open your dashboard and change
it, so leave it off on shared or public Wi-Fi.

## Updating

PortalStone shows a banner when a new version is out.

- **App:** click **Update & restart** in the banner. If the new version will not start, the old one
  is put back. Your history is stored separately and carries over.
- **Addon:** close the game and unzip the new version over the old one.

## Your data and privacy

Your history is one file: `%LOCALAPPDATA%\PortalStone\portalstone.db`. Copy it to back it up.
PortalStone never writes inside your game folder.

It does use the internet for these things, none of which uploads your history:

- Checking GitHub for a new version, at startup and every six hours.
- Fetching item names, only if you configure a source for them.

Item names on the Sensor page link to Wowhead, which opens only when you click one.

## Troubleshooting

More answers are in the [troubleshooting guide](docs/guide/troubleshooting.md).

| Problem | What to do |
| --- | --- |
| The page does not load | Open **PortalStone** from the desktop or the Start menu. If it still fails, check `%LOCALAPPDATA%\PortalStone\logs\portalstone.log` |
| The wrong game folder was chosen | Run setup again and pick the right one |
| No sessions | Check that combat logging was on while you played (`/psense`) |
| Sensor page is empty | Check the addon is enabled, then `/reload` |
| Numbers look wrong or a log failed | Open **Diagnostics** and include what it shows in a [bug report](https://github.com/TillmanBuildsTech/PortalStone/issues) |

## Removing it

Uninstall **PortalStone** from Windows Settings, then delete `Interface\AddOns\PortalStone`. To erase
your history too, delete `%LOCALAPPDATA%\PortalStone`.

## For developers

See [docs/DEVELOPING.md](docs/DEVELOPING.md). To run PortalStone as an always-on Windows service,
see [docs/SERVICE.md](docs/SERVICE.md).

Contributions are welcome: read [CONTRIBUTING.md](CONTRIBUTING.md) first. Report security problems
privately as described in [SECURITY.md](SECURITY.md). What changed in each release is in
[CHANGELOG.md](CHANGELOG.md).

## License

PortalStone is released under the [MIT License](LICENSE). It includes third-party code and a
font-derived wordmark under their own licenses, listed in
[THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md). The default page backdrop,
`packages/agent/src/ui/assets/backdrop-forever.webp`, is Blizzard Entertainment artwork: it is
**not** covered by the MIT License and may not be reused outside PortalStone.

World of Warcraft, Warcraft and Blizzard Entertainment are trademarks or registered trademarks of
Blizzard Entertainment, Inc. in the U.S. and/or other countries. PortalStone is an independent fan
project. It is not affiliated with, endorsed by or sponsored by Blizzard Entertainment. PortalStone
is free, with no ads, purchases or paid tiers. Apart from the default backdrop above, it includes no
Blizzard art. It only reads files the game writes to your own PC and never
changes the game or its files.
