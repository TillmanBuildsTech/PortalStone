/**
 * Builds the inputs for the Instance costs pages from the addon files and the store.
 */
import { isCharacter } from '../characters';
import type { InstallInfo } from '../discover';
import { readSensor, type SensorCharacter, type SensorItem } from '../sensor';
import type { SegmentRow, Store } from '../store';
import { houseFor, readAuctionator, type PriceBook, type PriceHouse } from './auctionator';
import { groupRuns, priceUses, type CostRun, type LogRun, type Pull } from './model';

export interface CharacterCosts {
  char: SensorCharacter;
  house: PriceHouse | null;
  runs: CostRun[];
}

export interface CostsData {
  sensorState: string;
  book: PriceBook;
  chars: CharacterCosts[];
  /** every character the ledger has any line for, before the scope is applied */
  ledgerChars: number;
  items: Map<number, SensorItem>;
}

const RUN_KINDS = new Set(['raid', 'dungeon', 'battleground']);

/** Conjured food and water is made by a mage for free and cannot be sold, so it costs nothing. */
export function isConjured(name: string | null | undefined): boolean {
  return typeof name === 'string' && name.startsWith('Conjured ');
}

export function buildCosts(
  store: Store,
  installs: InstallInfo[],
  scope: { name: string | null; guid: string | null } | null,
): CostsData {
  const sensor = readSensor(installs);
  const book = readAuctionator(installs);
  const withLedger = sensor.chars.filter((c) => c.uses.length > 0 || c.buys.length > 0);
  const scoped = scope?.name || scope?.guid ? withLedger.filter((c) => isCharacter(scope, { name: c.meta.name, guid: c.meta.guid })) : withLedger;
  const segments = scoped.length ? store.instancedRuns(5000, null).filter((s) => RUN_KINDS.has(s.kind)) : [];

  const chars: CharacterCosts[] = scoped.map((char) => {
    const house = houseFor(book, char.meta.realm, char.meta.faction);
    const priced = priceUses(char.uses, char.buys, (id) =>
      isConjured(sensor.items.get(id)?.name) ? 0 : (house?.items.get(id)?.copper ?? null),
    );
    const mine = segments.filter((s) =>
      isCharacter({ name: s.character_name, guid: s.character_guid }, { name: char.meta.name, guid: char.meta.guid }),
    );
    const runs = groupRuns(priced, mine.map(toLogRun));
    for (const run of runs) if (run.sessionId !== null) run.bosses = pulls(store, run);
    return { char, house, runs };
  });

  // Names the ledger did not record (an item first seen before the client had it cached).
  const items = new Map(sensor.items);
  const missing = new Set<number>();
  for (const c of chars) for (const r of c.runs) for (const p of r.uses) if (!items.get(p.use.itemId)?.name) missing.add(p.use.itemId);
  for (const c of chars) for (const b of c.char.buys) if (!items.get(b.itemId)?.name) missing.add(b.itemId);
  if (missing.size) {
    for (const [id, name] of store.itemNames([...missing])) items.set(id, { name, subclass: items.get(id)?.subclass ?? null });
  }

  return { sensorState: sensor.state, book, chars, ledgerChars: withLedger.length, items };
}

function toLogRun(s: SegmentRow): LogRun {
  return {
    segmentId: s.id,
    sessionId: s.session_id,
    zone: s.zone_name,
    kind: s.kind,
    startMs: s.start_ms,
    endMs: s.end_ms,
    bosses: [],
  };
}

function pulls(store: Store, run: CostRun): Pull[] {
  return store
    .encounters(run.sessionId!)
    .filter((e) => typeof e.start_ms === 'number' && e.start_ms >= run.startMs && e.start_ms <= run.endMs)
    .map((e) => ({
      name: String(e.boss_name ?? 'Unknown boss'),
      startMs: e.start_ms as number,
      endMs: (e.end_ms as number | null) ?? (e.start_ms as number),
      killed: e.success === 1,
    }));
}
