# PortalStone Sensor

**Records what the combat log can't see (spec and talents, gear, professions, lockouts, played time,
gold, and every consumable you buy and use) and keeps combat logging on so no raid night is missed.**

The addon is the in-game half of **PortalStone**, a free, open-source desktop app for Windows that
turns your combat logs and addon data into session reports, raid run history, instance costs and
scorecards in your browser. The addon works on its own, but its data is read and shown by the app.
**On its own it shows very little in game**, so install both.

## What you need

- **This addon**, in `Interface\AddOns\PortalStone`.
- **The PortalStone app** (Windows), from the project page linked at the bottom. It reads the files
  the game already writes on your PC: your combat log and this addon's saved data. Nothing is
  uploaded, and it needs no account.

## What the addon does

**Keeps combat logging on.** It turns combat logging (and advanced combat logging) on and keeps it
on everywhere. If another addon turns it off, it is back on within two seconds. You stay in charge:

- `/combatlog` works as always. Off stays off until you turn it back on or next log in.
- `/psense log off` stops the addon forcing logging, across logins. `/psense log on` resumes it.
- `/psense newlog` starts a fresh log file, for example before a raid you want to upload on its own.

Turn off any addon that logs only inside instances (such as AutoCombatLogger): it switches logging
off on every zone change and splits your log into many files.

**Records your character** each time the game saves addon data (log out, exit or `/reload`):

- Spec and talent build, and every respec it saw
- Gear with item level and quality, and average item level
- Stats, professions, saved instances and their resets
- Played time, XP and rested XP, gold
- Your party or raid with each member's class and role

**Keeps a ledger for Instance costs:**

- What you buy from vendors and the auction house, and what you actually paid. A purchase counts only
  when the gold leaves, so a failed buy or a lost bid doesn't.
- Every consumable you use (flasks, potions, elixirs, food, weapon oils), when, and in which dungeon,
  raid or battleground. Selling, mailing, banking or trading a potion is not a use.

The app turns that into the gold each run cost, per boss pull and over the weeks.

## Commands

| Command | What it does |
| --- | --- |
| `/psense` | Show the current snapshot and whether logging is on |
| `/psense write` | Take a snapshot now |
| `/psense newlog` | Start a new combat log file |
| `/psense log off` / `on` | Stop or resume keeping combat logging on |
| `/psense ledger` | Show the purchases and uses recorded for this character |
| `/psense ledger trace` | Explain each consumable that leaves your bags, in chat |

## Privacy

The addon only writes its own saved data (`WTF\...\SavedVariables\PortalStone.lua`), which the game
stores for every addon. It never sends anything anywhere and never posts in chat channels or whispers. The app
reads that file on your own PC.

## Supported game version

World of Warcraft: Forever. It guards every game API it calls, so a missing function means a missing
number, not an error.

---

Source code, the PortalStone app and the user guide:
[github.com/TillmanBuildsTech/PortalStone](https://github.com/TillmanBuildsTech/PortalStone) ·
[User guide](https://tillmanbuildstech.github.io/PortalStone/)

Free and open source under the MIT License.
