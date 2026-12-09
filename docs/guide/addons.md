---
title: Addons
---

# Addons

**What every installed addon has saved**, and which of those numbers you can follow over time.
Most addons store their data in *SavedVariables* files that the game writes when you log out.
PortalStone reads them; it never changes them.

![The Addons page](../images/screens/addons.webp)

## What it shows

The badge under the title is the game folder being read, such as `_forever_`. The tiles count your
addons by state:

| Tile | Meaning |
| --- | --- |
| Configured | Addons with at least one tracked value, and how many values in total |
| Available | Addons whose data can be read and has numbers that change, but nothing tracked yet |
| No saved data | Addons that are installed but have not written anything |
| Unreadable | Files PortalStone could not read. This should be 0 |

**Configured for tracking** lists each configured addon with a green chip for every value it
tracks, such as *Played · Canthave Nicethings* or *Level*.

**Available to configure** lists every other addon with readable data. The first line names the
saved variables, the second line the addon they belong to.

## How to use it

- **Click an addon** to open its page. You will see its saved variables, the **numbers that look
  trackable**, the **lists you can track as a set**, and its text values. You can also browse the
  raw contents.
- **Click Track** next to a number to start following it. If the addon keeps that number for each
  character, pick the character first. The value then shows up on [Tracked](tracked.md) and can be
  added to a [Dashboard](dashboards.md).
- **options…** next to Track opens the track dialog: see every character's value, then track the
  sum, one character, or **each character separately** (one series each, drawn together on one
  compare card), choose the unit (plain, money, time or percent) and add it to dashboards in the
  same step.
- New values appear after the game next writes the file: log out, exit or `/reload`.

## Going deeper

**Explore data and write queries** on an addon's page opens the advanced view: the addon's whole
saved data as a tree, its Lua source, and a query editor for your own logic. Known addons also list
**ready-made queries** there that you can track in one click. See [Queries](queries.md).
Queries you pin to the addon's page show as tiles at the top.

[← Tracked](tracked.md) · [Queries →](queries.md)
