---
title: Tracked
---

# Tracked

**Values you have chosen to follow over time**, such as gold per character, gold across all your
characters, level or item level. You pick them on the [Addons](addons.md) page.

<!-- Screenshot coming soon: save it as docs/images/screens/tracked.webp and add it here. -->
> A screenshot of this page is coming soon.

## What it shows

Each tracked value gets a chart with **one point per SavedVariables flush**, which is each time the
game writes addon data: when you log out, exit or type `/reload`. A flat line means nothing changed
between logins, not that PortalStone stopped reading.

Below the chart, **recent flushes** lists each reading with the change since the one before.

You can track two kinds of value:

- **Numbers**, such as gold, level or a count. These are charted over time.
- **Sets**, such as the items in your equipment slots. PortalStone shows what was in the set at each
  flush and what was added or removed since the last one.

## How to use it

1. Open [Addons](addons.md) and click an addon, such as *PortalStoneDB*.
2. Find the number or list you want and click **Track** (or **Track as set** for a list).
3. Log out or `/reload` in game. The first point appears on this page.

Tracked values are also available as cards on your [Dashboards](dashboards.md).

[← Dashboards](dashboards.md) · [Addons →](addons.md)
