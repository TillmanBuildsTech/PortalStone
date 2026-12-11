/**
 * What a raid or dungeon run cost in consumables.
 *
 * Three inputs, joined per item:
 *   - purchases (the PortalStone addon's ledger): what the character paid, in lots
 *   - uses (the same ledger): which consumables left the bags, when, and in which instance
 *   - market prices (Auctionator, when installed): what each item costs to replace now
 *
 * Each use is matched to the oldest purchase of that item that still has stock ("what I paid"),
 * and to the market price ("market now"). Uses are then gathered into runs: the combat log's own
 * instanced runs when the time lines up (so boss pulls are known), else runs built from the
 * ledger's instance names alone, so the page works without combat logs too.
 *
 * Pure functions: the page builds the inputs from the store and the addon files.
 */
import type { SensorBuy, SensorUse } from '../sensor';

/** A flask taken at the entrance counts toward the run it was taken for. */
export const PRE_RUN_MS = 20 * 60_000;
/** A use in the same instance shortly after the log's run ended (the log closed first) still counts. */
export const POST_RUN_MS = 30 * 60_000;
/** Uses this far apart in one instance are two visits, when no combat log says otherwise. */
const VISIT_GAP_MS = 2 * 60 * 60_000;
/** A use this close outside a pull still belongs to it (a potion as the boss dies). */
const PULL_SLACK_MS = 10_000;

export type Basis = 'paid' | 'market';

export interface PricedUse {
  use: SensorUse;
  /** units matched to a purchase, and what those units cost */
  paidUnits: number;
  paidCopper: number;
  /** per-item market price now, or null when no price source knows the item */
  marketEach: number | null;
  /** the most recent price this character paid, for items the market source has never seen */
  lastPaidEach: number | null;
}

/** The cost of one use under a basis, or null when nothing prices it. */
export function useCost(p: PricedUse, basis: Basis): number | null {
  const fallbackEach = p.marketEach ?? p.lastPaidEach;
  if (basis === 'market') return fallbackEach === null ? null : fallbackEach * p.use.count;
  const unpaid = p.use.count - p.paidUnits;
  if (unpaid === 0) return p.paidCopper;
  if (fallbackEach === null) return p.paidUnits > 0 ? p.paidCopper : null;
  return p.paidCopper + unpaid * fallbackEach;
}

/**
 * Match uses to purchases, oldest lot first, per item. A lot bought after a use cannot have paid
 * for it. Uses and buys may come in any order.
 */
export function priceUses(
  uses: SensorUse[],
  buys: SensorBuy[],
  marketEach: (itemId: number) => number | null,
): PricedUse[] {
  const lots = new Map<number, { atMs: number; left: number; each: number }[]>();
  const lastPaid = new Map<number, number>();
  for (const b of [...buys].sort((a, c) => a.atMs - c.atMs)) {
    const each = b.copper / b.count;
    const list = lots.get(b.itemId) ?? [];
    list.push({ atMs: b.atMs, left: b.count, each });
    lots.set(b.itemId, list);
    lastPaid.set(b.itemId, each);
  }
  const out: PricedUse[] = [];
  for (const use of [...uses].sort((a, b) => a.atMs - b.atMs)) {
    let need = use.count;
    let paidUnits = 0;
    let paidCopper = 0;
    for (const lot of lots.get(use.itemId) ?? []) {
      if (need === 0) break;
      if (lot.atMs > use.atMs || lot.left === 0) continue;
      const take = Math.min(lot.left, need);
      lot.left -= take;
      need -= take;
      paidUnits += take;
      paidCopper += take * lot.each;
    }
    out.push({
      use,
      paidUnits,
      paidCopper: Math.round(paidCopper),
      marketEach: marketEach(use.itemId),
      lastPaidEach: lastPaid.has(use.itemId) ? Math.round(lastPaid.get(use.itemId)!) : null,
    });
  }
  return out;
}

/** An instanced run from the combat log, as far as costs need it. */
export interface LogRun {
  segmentId: number;
  sessionId: number;
  zone: string;
  kind: string;
  startMs: number;
  endMs: number;
  bosses: Pull[];
}

export interface Pull {
  name: string;
  startMs: number;
  endMs: number;
  killed: boolean;
}

export interface CostRun {
  /** `s<segment id>` for a combat-log run, `a<first use ms>` for one built from the ledger */
  key: string;
  segmentId: number | null;
  sessionId: number | null;
  zone: string;
  /** `raid` or `dungeon` */
  kind: string;
  startMs: number;
  endMs: number;
  bosses: Pull[];
  uses: PricedUse[];
}

/** The ledger's instance type, in the app's words. */
export function kindOf(instanceType: string | null): string | null {
  if (instanceType === 'raid') return 'raid';
  if (instanceType === 'party') return 'dungeon';
  if (instanceType === 'pvp') return 'battleground';
  return null;
}

/**
 * Gather priced uses into runs. A use inside a log run's window (or just before it) joins that run;
 * an in-instance use with no log run around it joins a ledger-only run of the same instance. A use
 * in the open world with no run nearby is not a run cost and is left out.
 */
export function groupRuns(priced: PricedUse[], logRuns: LogRun[]): CostRun[] {
  const byKey = new Map<string, CostRun>();
  const runs = [...logRuns].sort((a, b) => a.startMs - b.startMs);
  const loose: PricedUse[] = [];
  for (const p of priced) {
    const t = p.use.atMs;
    const inside = runs.find((r) => t >= r.startMs && t <= r.endMs);
    const before = inside ? undefined : runs.find((r) => t < r.startMs && r.startMs - t <= PRE_RUN_MS);
    const after =
      inside || before
        ? undefined
        : [...runs].reverse().find((r) => t > r.endMs && t - r.endMs <= POST_RUN_MS && sameZone(r.zone, p.use.zone));
    const run = inside ?? before ?? after;
    if (run) {
      const key = `s${run.segmentId}`;
      let cost = byKey.get(key);
      if (!cost) {
        cost = {
          key,
          segmentId: run.segmentId,
          sessionId: run.sessionId,
          zone: run.zone,
          kind: run.kind,
          startMs: run.startMs,
          endMs: run.endMs,
          bosses: run.bosses,
          uses: [],
        };
        byKey.set(key, cost);
      }
      cost.uses.push(p);
    } else if (kindOf(p.use.kind)) loose.push(p);
  }

  // Ledger-only runs: consecutive uses in one instance, split where the gap is long.
  let current: CostRun | null = null;
  for (const p of loose) {
    const zone = p.use.zone ?? 'Unknown instance';
    const kind = kindOf(p.use.kind)!;
    if (!current || current.zone !== zone || p.use.atMs - current.endMs > VISIT_GAP_MS) {
      current = {
        key: `a${p.use.atMs}`,
        segmentId: null,
        sessionId: null,
        zone,
        kind,
        startMs: p.use.atMs,
        endMs: p.use.atMs,
        bosses: [],
        uses: [],
      };
      byKey.set(current.key, current);
    }
    current.uses.push(p);
    current.endMs = p.use.atMs;
  }
  return [...byKey.values()].sort((a, b) => b.startMs - a.startMs);
}

function sameZone(a: string, b: string | null): boolean {
  return !!b && a.trim().toLowerCase() === b.trim().toLowerCase();
}

/** The boss pull a use happened in, or null for one between pulls. */
export function pullOf(run: CostRun, atMs: number): Pull | null {
  return run.bosses.find((b) => atMs >= b.startMs - PULL_SLACK_MS && atMs <= b.endMs + PULL_SLACK_MS) ?? null;
}

export interface RunTotal {
  copper: number;
  /** uses nothing could price */
  unpriced: number;
  /** units priced from a purchase, out of all units */
  paidUnits: number;
  units: number;
  kills: number;
}

export function runTotal(run: CostRun, basis: Basis): RunTotal {
  let copper = 0;
  let unpriced = 0;
  let paidUnits = 0;
  let units = 0;
  for (const p of run.uses) {
    const c = useCost(p, basis);
    if (c === null) unpriced++;
    else copper += c;
    paidUnits += p.paidUnits;
    units += p.use.count;
  }
  return { copper: Math.round(copper), unpriced, paidUnits, units, kills: run.bosses.filter((b) => b.killed).length };
}

/**
 * Consumable groups, by the item's subclass (WoW's consumable subclasses: 1 potion, 2 elixir,
 * 3 flask, 4 scroll, 5 food and drink, 6 item enhancement, 7 bandage, 0 and 8 other).
 */
export const CATEGORIES = [
  { key: 'flask', label: 'Flasks', color: '#a98bf0' },
  { key: 'potion', label: 'Potions and runes', color: '#5b93e6' },
  { key: 'elixir', label: 'Elixirs, food and scrolls', color: '#5fcf6b' },
  { key: 'enhance', label: 'Weapon oils and stones', color: '#f0a64a' },
] as const;
export type CategoryKey = (typeof CATEGORIES)[number]['key'];

export function categoryOf(subclass: number | null | undefined): CategoryKey {
  switch (subclass) {
    case 3:
      return 'flask';
    case 2:
    case 4:
    case 5:
      return 'elixir';
    case 6:
      return 'enhance';
    default:
      return 'potion';
  }
}
