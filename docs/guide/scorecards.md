---
title: Scorecards
---

# Scorecards

**Set the bar, and see how often you clear it.** A scorecard names tiers (gold, silver and bronze,
or anything you like, up to five) and the checks each one needs. PortalStone grades every dungeon
run, raid night, boss fight, session, day or week against them, from the numbers it already
records, and keeps grading as you play.

![The Scorecards page](../images/screens/scorecards.webp)

Use it to:

- **Hold yourself to a standard.** Grade every dungeon run on damage, deaths and clear time, and
  watch your streak of gold runs.
- **Run a raid roster.** Grade every member your log saw, each role against its own bar, night after
  night, and spot who is rising or slipping.
- **Track anything over a week.** Gold earned, quests done or any other addon number you track.

## What it needs

Nothing beyond the combat log for most scorecards: damage, healing, deaths, interrupts, boss kills
and wipes all come from it. The PortalStone addon keeps logging switched on so no night is missed.
Scorecards that read addon data, such as **Weekly gold**, need that value tracked first (see
[Tracked](tracked.md)). Grading other raid members needs **advanced combat logging**, which the
addon turns on for you (without the addon, tick it in the game's settings).

## Quick start

1. Open **Scorecards** under *Insights* and pick a template, such as **Dungeon DPS** or **Raid
   roster by role**.
2. Press **Suggest thresholds** to set the bars from your own history, or type your own.
3. Press **Save and re-grade history**. Every past run, night or week is graded straight away, and
   new ones are graded as you play.

## What a scorecard grades

| Scored | Each grade covers | Who |
| --- | --- | --- |
| Character | a session, a day, or a week | one of your characters, or each of them |
| Dungeon runs | a run, or each boss fight in one | you |
| Raids | a raid night (raids in one zone less than two hours apart), or each boss fight | you, or **every raid member your log saw** |

**Only in** limits a scorecard to the places you name, such as `Stratholme, Scholomance` or
`Molten Core`. Leave it empty to grade everywhere.

A tier is met when all its checks pass (or any of them, if you choose). Tiers are tried best first,
and the first one met is the grade. When none is met the grade is **No tier**, shown in grey.

## Making one

Press **New scorecard**, or start from a template:

- **Dungeon DPS**: damage while engaged, deaths, and run time against your own average there.
- **Clean raid night**: your deaths and the raid's wipes.
- **Raid roster by role**: everyone in your raids, each against the others in their role.
- **Healer efficiency**: healing while engaged and how much of it was overheal.
- **Weekly gold**: how much your gold went up each week. It appears once you track gold from an
  addon (see [Tracked](tracked.md); BagBrother has a ready-made query).

![The scorecard editor](../images/screens/scorecard-editor.webp)

Each check is a number, a comparison (at least, at most, equals, between) and a value. The
**Preview** on the right grades your recent history with the rules as you type, and lists the checks
that fail most. **Suggest thresholds** sets the values from your own history: for the best tier the
value 90% of your runs fall below, for the last tier the middle one, and evenly between. Nothing is
saved until you press **Save and re-grade history**.

Changing the checks grades every past occasion again under the new rules, so the history always
shows one set of rules.

### The numbers a check can read

| Field | What it is |
| --- | --- |
| `dpsActive`, `hpsActive` | damage or healing per second while you were in combat |
| `dps`, `hps` | the same over the whole run, night or session |
| `damageDone`, `healingDone`, `damageTaken`, `takenPerMin` | totals, and damage taken per minute |
| `overhealPct` | share of your healing that was overheal, 0 to 100 |
| `deaths`, `kills`, `interrupts`, `casts` | counts (`kills` is killing blows) |
| `durationS`, `engagedS` | time taken and time in combat, in seconds |
| `timeVsAvg` | the run's time against your average for that place (last 20 runs), 100 = average |
| `bossKills`, `wipes`, `encounters[]` | boss fights: each with `boss`, `success`, `durationS`, `dps`, `deaths` |
| `vsGroupPct`, `group.medianDps`, `group.medianHps`, `group.rank` | you against the group's median in your role, 100 = median |
| `activePct` | raid members: how much of the night they were in your log |
| `inputs.<name>.latest`, `.delta`, `.min`, `.max` | addon numbers you added under **Addon data** |
| `recent[]` | your previous 10 grades on this scorecard, newest first, each with `tier` and the same numbers |

Pick **Expression…** to write a check in [JSONata](queries.md), the same language as queries. It must
come out `true`. For example:

```
dps >= group.medianDps * 1.1
$count(encounters[success = false]) = 0
$count(recent[[0..2]][tier = "Gold"]) = 3
inputs.gold.delta >= 3000000
```

Write `a and b` in one check and the scorecard shows them as two rows, so you can see which half was
missed. A check that reads something an occasion does not have (addon data from before you tracked
it, say) shows **no data** and does not pass.

## One scorecard

![One scorecard](../images/screens/scorecard.webp)

- The medal is your latest grade, with how many in a row and your best streak.
- **What each tier needs** puts your last numbers beside every tier's checks.
- **Tier over time** steps between the tiers; **Overlay** adds one of the numbers as a dashed line.
- The table lists every graded run (or night, or week), its tier, and what the next tier up missed.

When a scorecard grades all your characters, pick one with **Character**.

## Raid roster

A raids scorecard that grades **every raid member** opens on the roster: everyone your log saw over
the last six raid nights, a cell per night with their tier.

![The raid roster](../images/screens/scorecard-roster.webp)

- Each role (damage, healing, tank) can have its own tiers. A role without its own tiers is graded
  on the "All roles" tiers.
- Roles are worked out from what each player cast (a talent-only ability), then from what they did.
  Set one by hand on the player's page under [People](people.md); that always wins.
- A **dashed** cell is partial: the player was in your log for less than 70% of the night. A dot
  means they were not in your log that night.
- **Trend** shows a player rising or slipping over their last three nights.

Everything on the roster comes from **your own** combat log. Players out of range of you are missing
or partial, a pet's damage is not credited to its owner, and other players' numbers need advanced
combat logging on. Logs read before version 1.2 are read once more on the first start, to pick up
other players' numbers.

## Elsewhere

- **Dashboards**: add a scorecard as a card. The *static value* view shows the medal and recent
  grades; a line shows the tier over time.
- **Compare cards** and anything else that reads series see each scorecard subject as
  `scorecard:<id>/<subject>`: the best tier is the number of tiers, the next one less, no tier 0.

[← Dashboards](dashboards.md) · [Instance costs →](instance-costs.md)
