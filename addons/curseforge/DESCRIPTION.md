# PortalStone Sensor

**Know what your raid night really cost, grade every run against your own bar, and never miss a
combat log again.**

PortalStone Sensor is the in-game half of **PortalStone**, a free, open-source desktop app for
Windows that turns your combat logs into session reports, raid and dungeon history, instance costs
and scorecards, right in your browser. The addon records everything the combat log can't see and
keeps logging switched on, so the app always has the full picture.

> **You need the PortalStone app to see your data.** The addon records and saves; the app reads and
> shows. On its own the addon only prints a short summary in chat. Both are free, and the app is
> linked at the bottom of this page.

## Why an addon?

The combat log records what you cast and what it hit, and little else. It has no record of your
talents, your gear, your gold, the potions you bought or the flask you drank before the pull. This
addon fills that gap, and the app puts it next to every fight in your logs.

## Instance costs: what your raid night really cost

Flasks, potions, elixirs, food and weapon oils add up fast, and the game never tells you what a run
cost. The addon keeps a ledger, and the app turns it into the gold each **dungeon, raid or
battleground run** took:

- **What you bought and what you paid.** Vendor and auction house purchases are logged only when
  the gold actually leaves your bags, so a failed buy or a lost bid never counts.
- **Every consumable you used**, when, and in which instance. Selling, mailing, banking or trading a
  potion is not a use, and conjured food and water is free.
- **Cost per run and per boss kill**, charted over the weeks and split into flasks, potions,
  elixirs and food, and weapon oils.
- **Every boss pull priced.** Each potion lands on the pull it was drunk in.
- **What you paid, or what it would cost today.** Uses are matched to your own purchases, oldest
  first. With Auctionator installed, the app adds a "market now" price and shows what you saved by
  buying early. Auctionator is optional.

## Scorecards: set the bar, and see who clears it

Decide what a good run looks like, and PortalStone grades every one against it, past and future:

- **Tiers you define.** Gold, silver and bronze, or up to five of your own, with checks such as
  damage while engaged, deaths, interrupts, overheal, boss kills, wipes or clear time.
- **Raid roster grading.** Grade every member of your raid, each role against its own bar, night
  after night, and spot who is rising and who is slipping. This needs advanced combat logging,
  which the addon turns on for you.
- **Ready-made templates** such as Dungeon DPS, Clean raid night and Raid roster by role, and
  **Suggest thresholds** sets the bars from your own history.
- **Streaks and history.** Your current and best streak, and what the next tier up missed.

## Never miss a log

The addon turns combat logging on and keeps it on, everywhere, all the time. If another addon turns
it off, it is back on within two seconds. You stay in charge:

- `/combatlog` works as it always has. If you turn logging off, it stays off until you turn it back
  on or next log in.
- `/psense log off` stops the addon keeping logging on, across logins. `/psense log on` resumes it.
- `/psense newlog` starts a fresh log file, for example before a raid you want to upload on its own.

Turn off any addon that logs only inside instances (such as AutoCombatLogger). It switches logging
off on every zone change and splits your night into many files.

## Your characters, recorded

Each time the game saves addon data (when you log out, exit or `/reload`), the addon records for
every character you play:

- Spec and talent build, and every respec it saw
- Gear with item level and quality, and your average item level
- Stats, professions, and saved instances with their resets
- Played time, XP and rested XP
- Gold, which the app charts per character and as a total across accounts
- Your party or raid, with each member's class and assigned role

## And everything else in the app

- **Sessions:** every sitting at the game, with damage, healing, kills, deaths and where you went.
- **Runs:** each dungeon, raid and battleground, with boss kills and wipes, compared with your
  earlier clears.
- **PvP:** who killed you, who you killed, and your K/D.
- **Dashboards and tracked values:** chart gold, level, item level or played time over time.
- **On your phone:** open the app from your phone on the same Wi-Fi.

## Getting started

1. Install this addon.
2. Install the PortalStone app for Windows from the project page (link below).
3. Play as you normally do. Log out or `/reload`, and your data shows up in the app.

## Commands

| Command | What it does |
| --- | --- |
| `/psense` | Show the current snapshot and whether logging is on |
| `/psense write` | Take a snapshot now |
| `/psense newlog` | Start a new combat log file |
| `/psense log off` | Stop keeping combat logging on (lasts across logins) |
| `/psense log on` | Resume it |
| `/psense ledger` | Show the purchases and uses recorded for this character |
| `/psense ledger trace` | Explain in chat each consumable that leaves your bags |

## Privacy

Your data stays on your PC. The addon only writes its own saved data file, which the game keeps for
every addon. It never sends anything anywhere, and never posts in chat channels or whispers. The app
reads that file on your own computer and needs no account.

## Supported game version

World of Warcraft: Forever. Every game function the addon calls is checked first, so a missing one
means a missing number, never an error.

---

**Get the PortalStone app, the source code and the user guide:**
[github.com/TillmanBuildsTech/PortalStone](https://github.com/TillmanBuildsTech/PortalStone) ·
[User guide](https://tillmanbuildstech.github.io/PortalStone/)

Free and open source under the MIT License. Bugs and ideas are welcome on the
[issue tracker](https://github.com/TillmanBuildsTech/PortalStone/issues).
