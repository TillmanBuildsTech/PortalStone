---
title: Queries
---

# Queries

**Your own logic over an addon's data.** When the suggested values on an addon's page are not
quite what you want, write a short query instead: total gold across every character, gold by
character, how many quests are done, which characters are level 60. PortalStone runs it every time
the game saves the addon's file, keeps the history, and shows it on dashboards like any tracked
value.

Queries are written in [JSONata](https://docs.jsonata.org/overview.html), a small, well documented
language for picking values out of nested data. You can try expressions on
[try.jsonata.org](https://try.jsonata.org) too.

![The Query tab](../images/screens/queries.webp)

## Getting there

Open an addon from [Addons](addons.md) and press **Explore data and write queries**. That opens the
advanced view with three tabs:

| Tab | What it shows |
| --- | --- |
| Data | Everything the addon saved, as a tree. Every row has a **query** link and a copy button for its path. |
| Lua source | The file itself, as the game wrote it, with line numbers. |
| Query | The editor. |

![The Data tab](../images/screens/addon-data.webp)

When you play on more than one account, the account picker chooses which copy the Data and Lua
source tabs show. A query reads every account's copy unless you pick **newest account only**.

**Back to simple view** returns to the addon's page.

## Writing a query

Type in the editor. The query runs as you type (or press **Ctrl+Enter**) and the result appears
below it, with the kind of result, how long it took and how many accounts it read.

- **Fields** on the left are the addon's top-level tables. Click one to insert it at the cursor.
- As you type a path, the editor suggests the next step from the file. **Tab** or **Enter** takes
  the highlighted one.
- Mistakes are underlined, and the message names the line and column. A misspelt function gets a
  suggestion, such as *There is no function called $summ. Did you mean $sum?*

Without JavaScript the page still works: press **Run** and the page comes back with the result.

## What a query can return

| Result | Example | Can be shown as |
| --- | --- | --- |
| A number | `18410400` | static value, line, bar, table |
| A breakdown: names with a number each | `{"Aldric": 15207900, "Morwen": 3104500}` | bar, pie, table, static value (the total) |
| Rows: a list of objects | `[{"character": "Aldric", "gold": 1520.79}]` | table; bar and pie when there is one text and one number column |
| Text | `"Onyxia"`, or yes/no for true/false | text |

A list of plain numbers is not a result on its own: wrap it in `$sum(…)`, `$max(…)` or `$count(…)`.

**Show it as** offers only the displays that fit the result, and the preview below it is the card
exactly as a dashboard will draw it.

## Examples

These use BagBrother's data, where each realm holds a table of characters:

```
BrotherBags = { ["forever"] = { ["Aldric"] = { ["money"] = 15207900, ["level"] = 60 }, … } }
```

| Question | Query | Result |
| --- | --- | --- |
| Total gold, every character | `$sum(BrotherBags.*.*.money)` | number |
| The same, in gold rather than copper | `$sum(BrotherBags.*.*.money) ~> $gold()` | number |
| Gold by character | `$merge(BrotherBags.*.$entries($)[$exists(value.money)].{ key: value.money })` | breakdown |
| Richest character's gold | `$max(BrotherBags.*.*.money)` | number |
| How many characters | `$count(BrotherBags.*.*)` | number |
| Characters at level 60 | `BrotherBags.*.$entries($)[value.level = 60].{ "character": key, "gold": $gold(value.money) }` | rows |
| Share of gold on one character | `$pct(BrotherBags.forever.Aldric.money, $sum(BrotherBags.*.*.money))` | number |
| Is anyone level 60? | `$count(BrotherBags.*.*[level = 60]) > 0` | text (yes/no) |

Names with spaces or odd characters go in backticks: ``BrotherBags.forever.`Slouch Mage`.money``.
Lua lists (`{ "6713", "6511" }`) become lists counted from 0, so Lua's first item is `equip[0]`, or
`$lua(equip, 1)` if you prefer Lua's numbering.

## PortalStone functions

Besides all of JSONata's own functions (`$sum`, `$count`, `$max`, `$filter`, `$sort`, `$map`, …):

| Function | Does | Example |
| --- | --- | --- |
| `$entries(object)` | each key and value as `{key, value}`, so you can filter by value and keep the name | `$entries(BrotherBags.forever)` |
| `$gold(copper)` | copper to gold | `$gold(15207900)` = 1520.79 |
| `$hours(seconds)` | seconds to hours | `$hours(5400)` = 1.5 |
| `$pct(part, whole)` | a percentage; nothing when whole is 0 | `$pct(3, 12)` = 25 |
| `$lua(list, n)` | an item by Lua's 1-based index | `$lua(equip, 1)` |
| `$num(value)` | a number written as text, as a number | `$num("31")` = 31 |

Inside a query, `$account`, `$savedAt` and `$file` tell you which account's copy is being read.

## Saving

Give the query a name and press **Save query**. Then:

- **Unit** decides how numbers are written: plain, money (copper shown as gold), time (seconds) or
  percent.
- **Keep history** records a point every time the game saves the file. Without it only the latest
  result is kept.
- **Pin to this addon's page** shows the latest value as a tile at the top of the addon's page.
- **Show on the Tracked page** lists it under *queries* on [Tracked](tracked.md), with a small chart.
- **Add a card to** puts it on any of your [dashboards](dashboards.md) straight away.

A saved number query also appears in a session's report, beside tracked values, with what changed
across the session.

Saved queries are listed on the left of the Query tab. Open one to change it; **Save as a new
query** keeps the original. **Delete this query** removes it and its history. Dashboard cards that
used it then say so.

To share a query, copy it from the editor and paste it wherever you like.

## Ready-made queries

Some addons come with queries ready to use, shown on the addon's page under **Ready-made queries**:
gold totals for BagBrother, played time and level by character for the PortalStone addon.
**Track this** saves one as it is; **Open as query** puts it in the editor to change first.

On [Tracked](tracked.md), every value also has an **open as query** link that starts a query reading
the same thing.

## Comparing across addons

A query reads one addon. To put numbers from different addons side by side, use a dashboard
**compare** card: pick *compare series side by side* as the card's data, then tick up to six series,
from tracked values and saved queries of any addon. A breakdown query offers each of its names as
its own series, so *Gold by character · Aldric* can sit beside the PortalStone addon's
*Level · Aldric*.

## Limits

Queries run in a separate, sandboxed worker so a mistake cannot slow PortalStone down:

- a query may take at most 1.5 seconds in the editor and 4 seconds when it runs in the background;
- it stops after 200,000 steps, or when it nests more than 300 calls deep (a function calling
  itself forever);
- results larger than 5,000 rows or 1 MB are cut short;
- `$eval` is not available, and a query can only read the addon file it belongs to.

Hidden characters (see [Tracked](tracked.md)) are left out of `$entries` and of results.

[← Addons](addons.md) · [Sensor →](sensor.md)
