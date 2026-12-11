---
title: What the addon adds
---

# What the addon adds

**The combat log records what you cast and what it hit, and little else.** The free PortalStone
addon (it shows as **PortalStone Sensor** in the game's AddOns list) fills in the rest. Install it
once and these all work with no other addon and nothing to configure.

| With the addon | Without it |
| --- | --- |
| [Instance costs](instance-costs.md): the gold each dungeon, raid or battleground run took in consumables | Not available |
| [Sensor](sensor.md): spec and talents, gear, stats, professions, lockouts, XP and played time | Not available |
| [Tracked](tracked.md) gold per character and across accounts, level, played time and item level | Only values other addons save |
| Combat logging kept on everywhere, with advanced logging, so no session is missed | Type `/combatlog` every time you log in |
| [Sessions](sessions.md), [Runs](runs.md), [PvP](pvp.md), [People](people.md), [Scorecards](scorecards.md) | Work, as long as logging was on |

Install it from [Getting started](getting-started.md#2-install-the-addon).

## Instance costs

The headline for raiders. The addon keeps two short logs for each character:

- **What you buy** from vendors and the auction house, and what you actually paid. A purchase is
  logged only when the gold leaves your bags, so a failed buy or a lost bid does not count.
- **Which consumables you use**, when, and in which dungeon, raid or battleground. Selling, mailing,
  banking or trading a potion is not a use.

PortalStone prices each run from those logs: what you paid, oldest purchase first, or what replacing
the stock would cost today if you also use Auctionator. With the run in your combat log, each
potion lands on the boss pull it was drunk in. See [Instance costs](instance-costs.md).

`/psense ledger` shows how many purchases and uses are recorded for the character you are on.

## Your characters

Each time the game saves addon data (when you **log out, exit or type `/reload`**), the addon
records, for every character you play:

- Level, race, class, guild and zone
- Spec and talent build, and every respec it saw
- Gear with item level and quality, and the average item level
- Stats: strength, agility, stamina, intellect, spirit, armor, attack power, spell power, crit,
  dodge, parry and block
- Professions with their skill
- Saved instances (lockouts) and when they reset
- Played time, total and at this level, and XP with rested XP
- Gold, which the app charts per character and as a total across accounts
- Your party or raid, with each member's class and assigned role

These fill the [Sensor](sensor.md) page and the gold, level, played time and item level values on
[Tracked](tracked.md), which you can put on [dashboards](dashboards.md) or grade with
[scorecards](scorecards.md).

## Logging that never misses a night

The addon turns combat logging on and keeps it on, everywhere, all the time. If another addon turns
it off, it turns it back on within two seconds. It also switches on **advanced combat logging**,
which adds the health and item level details PortalStone reads and lets
[raid roster scorecards](scorecards.md#raid-roster) grade other players. You stay in charge:

| Command | What it does |
| --- | --- |
| `/psense` | Show the current character snapshot and whether logging is on |
| `/psense write` | Take a snapshot now |
| `/psense newlog` | Start a new combat log file, for example before a raid you want to upload |
| `/psense log off` | Stop the addon keeping combat logging on (lasts across logins) |
| `/psense log on` | Resume it |
| `/psense ledger` | Show the purchases and consumable uses recorded for this character |

Turn off any addon that logs only inside instances, such as AutoCombatLogger: it switches logging
off on every zone change and splits your log into many files.

## What it never does

- It only writes its own saved data, `PortalStone.lua`, which the game stores for every addon.
- It never sends anything anywhere. The app reads that file on your own PC.
- It never takes a snapshot in combat. The only thing it does mid-fight is note a consumable you
  just used.

The full record of what it saves is in the
[addon's README](https://github.com/TillmanBuildsTech/PortalStone/blob/main/addons/PortalStone/README.md).

[← Getting started](getting-started.md) · [Sessions →](sessions.md)
