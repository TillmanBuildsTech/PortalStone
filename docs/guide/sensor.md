---
title: Sensor
---

# Sensor

**What the PortalStone addon recorded about each of your characters**: level, spec and talents,
item level, gear, stats, played time, gold and location. The combat log has none of this, so this
page needs the [addon](getting-started.md#2-install-the-addon).

![The Sensor page](../images/screens/sensor.webp)

## What it shows

The line under the title names the file read (`PortalStone.lua`), when the game last wrote it
("flushed") and how many characters it holds. Each character then gets its own section:

**The tiles:** level, race and class; spec with its talent build (such as *3/0/0*) and points spent;
item level and how many slots are filled; total played time and time at this level; gold; and zone.

**Spec and talents** shows points per talent tree as the game reported them, then every change of
spec the addon saw, newest first. A respec and a respec back between two logouts leaves no trace.

**Paper doll** lists the character's stats: agility, armor, attack power, crit chances, dodge,
health, intellect and more. A stat that is missing means the game client could not report it, not
that it is zero.

Further down you will find equipped items, professions, saved instances (lockouts) and other details the
addon recorded. Item names link to Wowhead.

## How to use it

- The page updates when the game writes addon data: **log out, exit or type `/reload`**. The
  section header says when that character was last observed.
- To force a snapshot without logging out, type `/psense write` and then `/reload`.
- Empty page? Check **PortalStone Sensor** is enabled in the game's AddOns list, then `/reload`.

[← Queries](queries.md) · [Connect a phone →](connect-a-phone.md)
