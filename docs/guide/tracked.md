---
title: Tracked
---

# Tracked

**Values you have chosen to follow over time**, such as gold, level, played time, XP or item level,
for each character. You pick them on the [Addons](addons.md) page.

A value only gets a new reading when the game writes its addon data: when you **log out, exit or
type `/reload`**. A flat line means nothing changed between logins, not that PortalStone stopped
reading.

## Pick a character

![The Tracked page: a list of characters with how many values each has](../images/screens/tracked.webp)

The first page lists every character, with how many values are tracked for it and when its data
was last written (**last flush**). **Shared and totals** holds values that belong to no single
character, such as a total across all of them. **Add another** takes you to [Addons](addons.md).

Click a character to see its values.

## A character's values

![One character's tracked values: item level, played, XP and gold](../images/screens/tracked-character.webp)

Each row is one tracked value, with its **current** reading, its **last change** and when it was
last written. Click a value for its chart and history.

## One value

![The Gold page for one character: tiles, a line chart and recent flushes](../images/screens/tracked-value.webp)

**The line under the title** says where the value comes from (the addon, its file and the property),
its unit, how many readings there are, and when the last one was taken.

**The tiles** show the current value, the change since the previous reading, the change since
tracking began, and the number of readings.

**Series** charts one point per reading.

**Recent flushes** lists each reading, newest first, with the change from the one before. *Values*
is how many entries were added up to make that reading, usually 1.

### What you can do here

- **Another character:** pick a character from the list and click **Track** to follow the same
  value for them too.
- **Stop:** stops taking new readings. The history is kept, and tracking the same value again
  resumes it.
- **Get a reading now:** type `/reload` in game.

## Tracking something new

1. Open [Addons](addons.md) and click an addon, such as *PortalStoneDB*.
2. Find the number you want and click **Track**. If the addon keeps it per character, pick the
   character first. For a list, such as your equipped items, click **Track as set**: PortalStone
   then shows what was added or removed at each reading instead of a chart.
3. Log out or `/reload` in game. The first reading appears here.

Tracked values can also be added as cards on your [Dashboards](dashboards.md).

[← Instance costs](instance-costs.md) · [Addons →](addons.md)
