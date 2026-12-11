---
title: Instance costs
---

# Instance costs

**What each dungeon, raid or battleground cost you in consumables.** Instance costs adds up the
flasks, potions, elixirs, food, bandages and weapon oils you used in each run and prices them, so
you can see the gold a raid night took, what each boss kill cost, and how it moves over the weeks.
It works out of the box with the PortalStone Sensor addon: no auction or mailbox addon is required.

![The Instance costs page: cost per run, split by consumable group](../images/screens/instance-costs.webp)

## What it needs

- **The PortalStone Sensor addon, 1.1 or newer.** It now keeps two short logs: what you buy from
  vendors and the auction house (and what you paid), and which consumables you use, when, and in
  which instance. Nothing else is required.
- **Auctionator, if you use it.** Its saved prices fill in the "market now" price and price items
  you have no purchase for. Without it, those use the last price you paid. Any scan you run in
  Auctionator adds prices; items you never scanned have none.
- **Combat logs, as usual.** When a run is in your logs, each potion is placed on the boss pull it
  was drunk in. Runs with no log are still listed, from the addon's instance names.

Logs start when you install the new addon. Stock you bought before then has no purchase on record
and is priced from the market.

## Reading the page

Two ways to price what you used, switched with **Price by**:

- **What I paid**: each item is matched to your oldest purchase of it that still had stock. Items
  with no purchase (crafted, looted, traded) use the market price, and **priced from** says how much
  of a run came from each.
- **Market now**: everything at today's lowest buyout from Auctionator, which is what replacing the
  stock would cost.

Conjured food and water (from a mage) is free under both.

The cards show the last run, the cost per boss kill, the total and, when you bought below today's
prices, how much you saved. The chart has one bar per run, split into flasks, potions and runes,
elixirs and food, and weapon oils. Filter to **Raids**, **Dungeons** or **Battlegrounds** at the top.

## Battlegrounds

Potions, bandages and food used in a battleground count as a run of that battleground, so you can
see what a Warsong Gulch or Arathi Basin cost you. Battlegrounds have no boss pulls: the per-boss
columns stay empty, and the second card shows the cost per run instead of per boss kill.

![Instance costs filtered to battlegrounds](../images/screens/instance-costs-bg.webp)

Open a run to see each item used, what it cost, the cost of each boss pull (potions and runes used
during the fight; flasks, elixirs, food and oils sit under **between pulls**), and the purchases
they came from.

![One raid night: each item used, its price, and the cost of each boss pull](../images/screens/instance-costs-run.webp)

## What counts as a use

A consumable counts when it leaves your bags right after you cast or use an item, with no vendor,
mailbox, bank, trade or auction window open. Selling, mailing, banking or deleting a potion is not
a use. A flask drunk at the entrance up to 20 minutes before the run starts counts toward that run.

## Limits

- Auction purchases are logged for buyouts. Bids you win later are not.
- Gold spent while a purchase is pending (a repair in the same second, say) can be read as part of
  it. This is rare.
- Only your own characters: other raiders' purchases live on their own PCs.
