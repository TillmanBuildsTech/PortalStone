# Changelog

Notable changes to PortalStone. Versions follow [semver](https://semver.org). Betas between stable
releases are listed on the [releases page](https://github.com/TillmanBuildsTech/PortalStone/releases)
with their generated notes; this file records each stable release.

## [1.4.1] - 2026-12-16

Installer polish: a desktop shortcut and a branded setup wizard.

### Added

- **Desktop shortcut** (optional, on by default). Setup offers "Put a PortalStone shortcut on my
  desktop". Like the Start menu entry, it starts PortalStone if it is not running and opens the
  dashboard. Uninstalling removes both shortcuts.

### Changed

- Both shortcuts now show the PortalStone icon and carry a tooltip.
- The setup wizard shows the PortalStone mark in its side panel and corner instead of Inno Setup's
  default images.

## [1.4.0] - 2026-12-12

An opt-in log archive that keeps the Logs folder small, and Runs that recognise WoW Forever's own
dungeons.

### Added

- **Log archive** (Diagnostics page, off until you turn it on). WoW never removes combat logs, so
  the Logs folder grows by gigabytes a month. PortalStone can zip logs older than 3, 7, 14 or 30 days
  (7 by default) into `Logs\Archive`, one zip per log, instead of deleting them. A log is only
  zipped once it has been read without error, is not the newest, and has not changed for a day.
  Each zip is unpacked again and checked against the original before the text file is removed, and
  a log the game still has open is left alone and retried later. Archived logs are still read from
  their zips, so nothing in your history changes, and zips you make yourself next to the logs are
  read too. **Restore all** unzips everything back to text and turns archiving off.
- A **progress bar** for archiving and restoring: which log of how many, size done, a time
  estimate and the current file. A backlog is worked through in one go, in the background, and
  saving the setting starts at once.

### Changed

- **Diagnostics layout.** Updates and Log archive sit side by side near the top on wide screens.
  The combat logs table starts folded behind a heading with the file count; it opens when an error
  card's "Show in the log list" points at it, and stays open once you open it.

### Fixed

- **WoW Forever's own dungeons now show on Runs.** Instances that are not in the classic list, such
  as Krol'dok Stronghold, were treated as open world and never listed. A zone the game marks with a
  dungeon or raid difficulty now counts as a dungeon or raid. The app re-reads your logs once after
  updating so earlier runs there appear.

## [1.3.0] - 2026-12-11

Instance costs, Scorecards and queries over addon data. This is the first stable release since
1.0.0, so it also brings everything previewed in the 1.1.0 and 1.2.0 betas, which were never
released as stable on their own.

### Highlights

- **Instance costs** (new page under Insights): every dungeon, raid and battleground run with the
  gold its flasks, potions, elixirs, food and weapon oils cost, a bar per run split by group, cost
  per boss kill, and one page per run with each item, each boss pull and the purchases it came from.
  Filter by Raids, Dungeons or Battlegrounds, and price by what you paid (oldest purchase first) or
  by the market now. Conjured food and water count as free.
- **Scorecards** (new page under Insights): name up to five tiers, such as gold, silver and bronze,
  and the checks each needs, and PortalStone grades every dungeon run, boss fight, raid night,
  session, day or week from what it already records, with your latest tier, streak, tier over time
  and what the next tier up missed. A **raid roster** view grades every raid member your log saw,
  each role against its own tiers.
- **Queries over addon data**: browse everything an addon saves, write
  [JSONata](https://docs.jsonata.org) against it, and track, pin and chart the results like any
  other value. **Compare cards** put up to six series from any addons on one dashboard card.

![The Instance costs page: cost per run, split by consumable group](https://raw.githubusercontent.com/TillmanBuildsTech/PortalStone/main/docs/images/screens/instance-costs.webp)

![One raid night: each item used, the cost of each boss pull, and the purchases it came from](https://raw.githubusercontent.com/TillmanBuildsTech/PortalStone/main/docs/images/screens/instance-costs-run.webp)

### Instance costs

- **Sensor addon 1.1.1** logs vendor and auction house purchases with what you paid, and
  consumables you use with the instance they were used in. No other addon is needed.
  `/psense ledger` shows what the ledger has recorded and what it can see; `/psense ledger trace`
  explains each bag change in chat.
- **Auctionator prices** are read when it is installed (its packed price database), for the market
  price and for items you have no purchase for.

### Scorecards

- **Checks** are picked from a list (DPS while engaged, deaths, time against your average there,
  overheal, interrupts, wipes, your output against the group's median and more), or written as
  JSONata expressions over the occasion, your earlier grades and addon numbers. They run in the same
  sandbox as queries, so a bad check fails on its own.
- **Raid roster** covers the last six raid nights, with partial and absent nights marked. Roles are
  worked out from what each player cast, or set by hand on their People page.
- **Live preview and suggested thresholds** in the editor, from your own history. Saving re-grades
  the whole history under the new rules.
- **Templates**: Dungeon DPS, Clean raid night, Raid roster by role, Healer efficiency, and Weekly
  gold (once gold is tracked from an addon).
- Scorecards on **dashboards** (medal and recent grades), and as series for compare cards.

### Addon data and queries

- **Track dialog**: *options…* next to Track shows every character's value and lets you track the
  sum, one character, or each character separately, in plain, money, time or percent, and add it to
  dashboards in the same step.
- **Advanced view** for every addon (*Explore data and write queries* on its page): the whole saved
  data as a tree with each row's query path, the Lua source with line numbers, and the Query tab.
- **Queries**: highlighting, suggestions, error positions and a live preview of the card. Results
  can be a number, a breakdown by name, rows, or text. Saved queries are recorded every time the game
  saves the file, like tracked values, and can be pinned to the addon's page, listed on Tracked, and
  added to dashboards. Number queries show their change in session reports.
- **Ready-made queries** for BagBrother (total gold, gold by character) and the PortalStone addon
  (played time and level by character), tracked in one click.
- **Compare cards** show their series as lines on a shared time axis (a second axis when units
  differ), bars grouped by character, or a table. Tracking each character separately now adds one
  compare card instead of a card per character.
- **Text** and **rows** cards for queries that answer in words or with a table.
- Queries run in a sandboxed worker with time, step, depth and memory limits, so a runaway query
  fails on its own and never slows the app.

### Added

- **App icons.** The browser tab now uses a favicon redrawn for 16 and 32 px, so it stays sharp.
  Adding the dashboard to a phone's home screen shows the PortalStone gem (Apple touch icon and a
  web app manifest with maskable icons), and the installer and `PortalStone.exe` carry the icon too.
  The full set, from 16 to 1024 px plus a 400 px avatar, is in `assets/brand/icons`.

### Changed

- **New default backdrop: Warcraft key art.** Pages now sit on Blizzard's "Forever" key art,
  dimmed under the text and bundled with the app (©Blizzard Entertainment, used under its fan-use
  terms and not covered by the MIT License; see THIRD-PARTY-NOTICES.md). The other themes and your
  own images work as before, and a picked or legacy `art/background.*` image still wins over the
  default.
- The combat log reader now keeps per-player numbers for your party and raid members (damage,
  healing, damage taken, deaths, interrupts, time in combat, abilities cast) for each run and boss
  fight. Logs already read are read once more on the first start.

### Fixed

- **Addon no longer spams played time in chat.** The sensor asked the game for played time on every
  snapshot, so each profession skill-up (every cooking craft, for instance) printed "Total time
  played" in chat. It now asks once at login, on level-up and at most every 15 minutes, and those
  answers are kept out of chat. Typing `/played` yourself still shows it.
- **No false wipe when two bosses are pulled together.** Zul'Farrak's Nekrum Gutchewer and
  Shadowpriest Sezz'ziz start in the same moment; the second start closed the first fight as a pull
  with no result, which showed as a wipe. Each boss now keeps its own fight and result. The app
  re-reads your logs once after updating to fix stored runs.
- **"Share of spell" no longer reads 100% on every row.** In the casts by spell and rank table, the
  column only appears when a spell was cast from two or more ids (ranks), and only those spells
  fill it in.

## [1.0.0] - 2026-12-09

The first stable release. PortalStone reads the combat log and addon data World of Warcraft already
writes to your PC, keeps the history, and shows it in your browser. Nothing leaves your computer.

### Highlights

- **Sessions**: every play session with damage, healing, kills, deaths, a timeline of where you
  went, boss fights, who you grouped with, and what killed you.
- **Runs**: each dungeon, raid and battleground, compared with your earlier runs of the same place.
- **PvP** and **People**: your player-versus-player record, and everyone you have played with.
- **Dashboards**: your own boards of charts, dragged and resized, with a chosen time window.
- **Tracked**: follow any number an addon saves (gold per character and across accounts, item
  level, played time) over time. Characters can be hidden from every page.
- **Sensor**: the PortalStone in-game addon records spec, gear, professions, lockouts and stats the
  combat log never has, and keeps combat logging on.
- **Connect a phone**: serve the UI to your local network and open it from a QR code.
- **Setup and updates**: a per-user Windows setup wizard, a one-line PowerShell install, and
  one-click self-update that rolls back if the new version will not start. Every download is
  virus-scanned and carries a build provenance attestation.

### Changed since the last beta

- New **Appearance** page: pick a dark colour theme, or upload your own wallpaper and choose how
  much it is darkened behind the text.
- A red dot on **Diagnostics** (and on the menu button) when a newer version is available.
- Run badges (Dungeon, Raid, Battleground) always sit under the run name.
- Deleting a dashboard or removing a card asks first.
- Sensor stats show chances as percentages (7.25%, not 7).
- "Runs in this session" fits the page: 9 columns instead of 14, cards on a phone.
- The app and addon downloads include the MIT license and third-party notices.
