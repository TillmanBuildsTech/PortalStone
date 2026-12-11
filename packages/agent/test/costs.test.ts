/**
 * Instance costs: Auctionator's packed prices, matching uses to purchases, gathering them into runs,
 * and the pages that show it.
 */
import { mkdirSync, mkdtempSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { BagSnapshot } from '../../core/src/combatlog/aggregate';
import type { SessionSnapshot } from '../../core/src/combatlog/ingest';
import { clearAddonCache } from '../src/addons';
import { dayToMs, houseFor, parseAuctionator } from '../src/costs/auctionator';
import { decodeCbor, encodeCbor, type Cbor } from '../src/costs/cbor';
import { isConjured } from '../src/costs/data';
import { categoryOf, groupRuns, priceUses, pullOf, runTotal, useCost, type LogRun } from '../src/costs/model';
import type { InstallInfo } from '../src/discover';
import type { SensorBuy, SensorUse } from '../src/sensor';
import { Store } from '../src/store';
import { resolveScope, type Ctx } from '../src/ui/context';
import { renderCostRun, renderCosts } from '../src/ui/pages/costs';

const DIR = mkdtempSync(join(tmpdir(), 'portalstone-costs-'));
const open: Store[] = [];
afterEach(() => {
  while (open.length) open.pop()!.close();
});
beforeEach(() => clearAddonCache());

/** Bytes as WoW writes them inside a Lua string: only quote, backslash, newline, CR and NUL escaped. */
function luaString(bytes: Uint8Array): Buffer {
  const out: number[] = [0x22];
  for (const b of bytes) {
    if (b === 0x22 || b === 0x5c) out.push(0x5c, b);
    else if (b === 10) out.push(0x5c, 0x6e);
    else if (b === 13) out.push(0x5c, 0x72);
    else if (b === 0) out.push(0x5c, 0x30, 0x30, 0x30);
    else out.push(b);
  }
  out.push(0x22);
  return Buffer.from(out);
}

const item = (m: number, h: Record<number, number>): Cbor =>
  new Map<string | number, Cbor>([
    ['a', new Map(Object.keys(h).map((d) => [d, 5]))],
    ['l', []],
    ['m', m],
    ['h', new Map(Object.entries(h).map(([d, c]) => [d, c]))],
  ]);

function auctionatorFile(houses: Record<string, Map<string | number, Cbor>[]>): Buffer {
  const parts: Buffer[] = [Buffer.from('AUCTIONATOR_CONFIG = {\n["debug"] = false,\n}\nAUCTIONATOR_PRICE_DATABASE = {\n["__dbversion"] = 8,\n')];
  for (const [key, maps] of Object.entries(houses)) {
    parts.push(Buffer.from(`["${key}"] = {\n["serialized"] = true,\n`));
    for (const m of maps) parts.push(luaString(encodeCbor(m)), Buffer.from(',\n'));
    parts.push(Buffer.from('},\n'));
  }
  parts.push(Buffer.from('}\nAUCTIONATOR_POSTING_HISTORY = {\n}\n'));
  return Buffer.concat(parts);
}

describe('Auctionator prices', () => {
  it('decodes what it encodes, including bytes that need escaping', () => {
    const v = new Map<string | number, Cbor>([['13444', item(12490, { 2525: 12490 })], ['x', new Uint8Array([0, 10, 13, 34, 92, 255])]]);
    const back = decodeCbor(encodeCbor(v)) as Map<string, Cbor>;
    expect((back.get('13444') as Map<string, Cbor>).get('m')).toBe(12490);
    expect([...(back.get('x') as Uint8Array)]).toEqual([0, 10, 13, 34, 92, 255]);
  });

  it('reads each house from its packed parts, consumables only, with the day history', () => {
    const a = new Map<string | number, Cbor>([
      ['13444', item(12490, { 2525: 13000, 2531: 12490 })],
      ['gr:15231:15', item(5020, { 2525: 5020 })],
    ]);
    // 2570 is 0x0A0A: newline bytes inside the packed data, which the Lua string has to escape.
    const b = new Map<string | number, Cbor>([['13454', item(2570, { 2534: 2570 })], ['12662', item(13, { 2535: 13 })]]);
    const book = parseAuctionator(auctionatorFile({ 'PvP Alliance': [a, b], 'PvP Horde': [new Map([['13444', item(9000, { 2530: 9000 })]])] }));
    expect(book.state).toBe('ok');
    const house = houseFor(book, 'Somewhere', 'Alliance')!;
    expect(house.key).toBe('PvP Alliance');
    expect([...house.items.keys()].sort()).toEqual([12662, 13444, 13454]);
    expect(house.items.get(13444)).toEqual({
      copper: 12490,
      seenMs: dayToMs(2531),
      history: [
        { dayMs: dayToMs(2525), copper: 13000 },
        { dayMs: dayToMs(2531), copper: 12490 },
      ],
    });
    expect(house.lastScanMs).toBe(dayToMs(2535));
    expect(new Date(dayToMs(2535)).toISOString().slice(0, 10)).toBe('2026-12-10');
    expect(houseFor(book, 'PvP', 'Horde')!.items.get(13444)!.copper).toBe(9000);
  });

  it('says why when the file has no price database', () => {
    const book = parseAuctionator(Buffer.from('AUCTIONATOR_CONFIG = {}\n'));
    expect(book.state).toBe('unreadable');
    expect(book.reason).toMatch(/AUCTIONATOR_PRICE_DATABASE/);
  });
});

const H = 3_600_000;
const T0 = Date.UTC(2026, 11, 9, 2, 0, 0);
const use = (atMs: number, itemId: number, count = 1, kind: string | null = 'raid', zone = 'Blackwing Lair'): SensorUse => ({
  atMs,
  itemId,
  count,
  zone,
  kind,
  difficulty: 9,
});
const buy = (atMs: number, itemId: number, count: number, copper: number): SensorBuy => ({ atMs, itemId, count, copper, source: 'ah' });

describe('pricing uses', () => {
  it('spends the oldest purchase first, never one made after the use', () => {
    const priced = priceUses(
      [use(T0, 13444, 3), use(T0 + H, 13444, 2)],
      [buy(T0 - 48 * H, 13444, 2, 4000), buy(T0 - 24 * H, 13444, 10, 30000), buy(T0 + 2 * H, 13444, 5, 1)],
      () => 3500,
    );
    // 2 at 2000 from the first lot, 1 at 3000 from the second.
    expect(priced[0]).toMatchObject({ paidUnits: 3, paidCopper: 7000 });
    expect(priced[1]).toMatchObject({ paidUnits: 2, paidCopper: 6000 });
    expect(useCost(priced[0]!, 'paid')).toBe(7000);
    expect(useCost(priced[0]!, 'market')).toBe(10500);
  });

  it('prices units with no purchase at the market, then at the last price paid', () => {
    const [withMarket] = priceUses([use(T0, 1, 3)], [buy(T0 - H, 1, 1, 100)], () => 500);
    expect(useCost(withMarket!, 'paid')).toBe(100 + 2 * 500);
    const [noMarket] = priceUses([use(T0, 1, 3)], [buy(T0 - H, 1, 1, 100)], () => null);
    expect(useCost(noMarket!, 'paid')).toBe(300);
    expect(useCost(noMarket!, 'market')).toBe(300);
    const [nothing] = priceUses([use(T0, 2, 1)], [], () => null);
    expect(useCost(nothing!, 'paid')).toBeNull();
  });
});

describe('gathering uses into runs', () => {
  const bwl: LogRun = {
    segmentId: 7,
    sessionId: 3,
    zone: 'Blackwing Lair',
    kind: 'raid',
    startMs: T0,
    endMs: T0 + 2 * H,
    bosses: [
      { name: 'Razorgore the Untamed', startMs: T0 + 600_000, endMs: T0 + 900_000, killed: true },
      { name: 'Vaelastrasz the Corrupt', startMs: T0 + 1_800_000, endMs: T0 + 2_100_000, killed: false },
    ],
  };

  it('joins a log run, counts a flask taken at the entrance, and places potions on pulls', () => {
    const priced = priceUses(
      [use(T0 - 10 * 60_000, 13512, 1, 'none', 'Burning Steppes'), use(T0 + 700_000, 13444), use(T0 + 1_900_000, 13444)],
      [],
      () => 1000,
    );
    const runs = groupRuns(priced, [bwl]);
    expect(runs).toHaveLength(1);
    expect(runs[0]!.key).toBe('s7');
    expect(runs[0]!.uses).toHaveLength(3);
    expect(pullOf(runs[0]!, T0 + 700_000)?.name).toBe('Razorgore the Untamed');
    expect(pullOf(runs[0]!, T0 - 10 * 60_000)).toBeNull();
    expect(runTotal(runs[0]!, 'market')).toMatchObject({ copper: 3000, kills: 1, units: 3, unpriced: 0 });
  });

  it('builds runs from the addon log alone, split by instance and long gaps, and skips the open world', () => {
    const priced = priceUses(
      [
        use(T0, 1, 1, 'party', 'Stratholme'),
        use(T0 + H, 1, 1, 'party', 'Stratholme'),
        use(T0 + 4 * H, 1, 1, 'party', 'Stratholme'),
        use(T0 + 5 * H, 1, 1, 'raid', 'Molten Core'),
        use(T0 + 6 * H, 1, 1, 'none', 'Orgrimmar'),
        use(T0 + 7 * H, 1, 1, 'pvp', 'Warsong Gulch'),
      ],
      [],
      () => 10,
    );
    const runs = groupRuns(priced, []);
    expect(runs.map((r) => [r.zone, r.kind, r.uses.length])).toEqual([
      ['Warsong Gulch', 'battleground', 1],
      ['Molten Core', 'raid', 1],
      ['Stratholme', 'dungeon', 1],
      ['Stratholme', 'dungeon', 2],
    ]);
  });

  it('treats conjured food and water as free', () => {
    expect(isConjured('Conjured Mineral Water')).toBe(true);
    expect(isConjured('Morning Glory Dew')).toBe(false);
    expect(isConjured(null)).toBe(false);
  });

  it('groups items by consumable subclass', () => {
    expect([3, 1, 2, 5, 6, null].map(categoryOf)).toEqual(['flask', 'potion', 'elixir', 'elixir', 'enhance', 'potion']);
  });
});

// ------------------------------------------------------------------- the pages ---

function bag(over: Partial<BagSnapshot> = {}): BagSnapshot {
  return {
    damageDone: 0, damageTaken: 0, healingDone: 0, overheal: 0, hits: 0, crits: 0, casts: 0, interrupts: 0,
    kills: 0, fieldKills: 0, deaths: 0, myDeaths: 0, playersDied: 0, durationS: 0, engagedS: 0, dps: 0,
    dpsEngaged: 0, hps: 0, topAbilities: [], topHealing: [], topDamageTaken: [], topCasts: [], misses: [],
    castFailures: [], topKills: [], pvpKills: [], pvpDeaths: [], yourDeaths: [], companions: [],
    ...over,
  };
}

function raidNight(): SessionSnapshot {
  const stats = bag({ durationS: 7200 });
  return {
    startMs: T0,
    endMs: T0 + 2 * H,
    startByte: 0,
    offsetMin: 0,
    zoneId: 469,
    zoneName: 'Blackwing Lair',
    zones: [{ zoneId: 469, name: 'Blackwing Lair', kind: 'raid', startMs: T0, endMs: T0 + 2 * H, ...stats }],
    open: stats,
    encounters: [
      { ...bag(), bossId: 610, bossName: 'Razorgore the Untamed', difficulty: 9, size: 40, success: true, startMs: T0 + 600_000, endMs: T0 + 900_000 },
    ],
  };
}

function installWith(files: Record<string, Buffer | string>): InstallInfo[] {
  const dir = join(DIR, `wow-${Math.random().toString(36).slice(2)}`, '_forever_', 'WTF', 'Account', 'ACC');
  const sv = join(dir, 'SavedVariables');
  mkdirSync(sv, { recursive: true });
  const savedVariables = Object.entries(files).map(([name, body]) => {
    const path = join(sv, name);
    writeFileSync(path, body);
    utimesSync(path, new Date(T0 + 3 * H), new Date(T0 + 3 * H));
    return { name, bytes: Buffer.byteLength(body), mtimeMs: T0 + 3 * H };
  });
  return [
    {
      root: join(dir, '..', '..', '..', '..'),
      flavors: [{ name: '_forever_', dir: join(dir, '..', '..', '..'), logs: [], addons: [], accounts: [{ name: 'ACC', dir, savedVariables }] }],
    },
  ] as InstallInfo[];
}

const s = (ms: number): number => Math.round(ms / 1000);
const SENSE = `PortalStoneDB = {
["schema"] = 2,
["items"] = {
[13444] = { ["name"] = "Major Mana Potion", ["sub"] = 1 },
[13512] = { ["name"] = "Flask of Supreme Power", ["sub"] = 3 },
},
["chars"] = {
["Ashveil Brightwater-PvP"] = {
["meta"] = { ["name"] = "Ashveil Brightwater", ["realm"] = "PvP", ["faction"] = "Alliance", ["guid"] = "Player-1-0001", ["updated"] = ${s(T0 + 3 * H)} },
["buys"] = {
{ ["t"] = ${s(T0 - 48 * H)}, ["id"] = 13444, ["n"] = 5, ["c"] = 10000, ["src"] = "ah" },
{ ["t"] = ${s(T0 - 30 * H)}, ["id"] = 13512, ["n"] = 1, ["c"] = 680000, ["src"] = "vendor" },
},
["uses"] = {
{ ["t"] = ${s(T0 - 5 * 60_000)}, ["id"] = 13512, ["n"] = 1, ["zone"] = "Burning Steppes", ["kind"] = "none" },
{ ["t"] = ${s(T0 + 700_000)}, ["id"] = 13444, ["n"] = 1, ["zone"] = "Blackwing Lair", ["kind"] = "raid", ["diff"] = 9 },
{ ["t"] = ${s(T0 + 750_000)}, ["id"] = 13444, ["n"] = 1, ["zone"] = "Blackwing Lair", ["kind"] = "raid", ["diff"] = 9 },
},
},
},
}
`;

function ctxFor(store: Store, installs: InstallInfo[]): Ctx {
  return { store, installs, lastScan: { at: 0, entries: 0, errors: 0 }, dbPath: ':memory:', ...resolveScope(store, null) };
}

function storeWithRaid(): Store {
  const store = new Store(join(DIR, `db-${Math.random().toString(36).slice(2)}.sqlite`));
  open.push(store);
  store.replaceSessionsFrom('/logs/raid.txt', 0, [raidNight()], { guid: 'Player-1-0001', name: 'Ashveil Brightwater-PvP-US' });
  return store;
}

describe('Instance costs pages', () => {
  it('lists the raid with its cost at what was paid and at market', () => {
    const store = storeWithRaid();
    const auc = auctionatorFile({ 'PvP Alliance': [new Map([['13444', item(2500, { 2534: 2500 })], ['13512', item(750000, { 2534: 750000 })]])] });
    const installs = installWith({ 'PortalStone.lua': SENSE, 'Auctionator.lua': auc });
    const html = renderCosts(ctxFor(store, installs));
    expect(html).toContain('Blackwing Lair');
    // Paid: flask 68g + two potions at 20s = 68g 40s. One boss kill.
    expect(html).toContain('68g 40s 0c');
    expect(html).toContain('Auctionator');
    expect(html).toContain('2 items priced for PvP Alliance');
    const market = renderCosts(ctxFor(store, installs), { basis: 'market' });
    // Market: 75g + 2 × 25s = 75g 50s.
    expect(market).toContain('75g 50s 0c');

    const run = renderCostRun(ctxFor(store, installs), `s${store.instancedRuns()[0]!.id}`, 'Ashveil Brightwater-PvP', null)!;
    expect(run).toContain('Major Mana Potion');
    expect(run).toContain('Flask of Supreme Power');
    expect(run).toContain('Razorgore the Untamed');
    expect(run).toContain('Between pulls');
    expect(renderCostRun(ctxFor(store, installs), 'nope', 'Ashveil Brightwater-PvP', null)).toBeNull();
  });

  it('works with no Auctionator, and explains an empty ledger', () => {
    const store = storeWithRaid();
    const html = renderCosts(ctxFor(store, installWith({ 'PortalStone.lua': SENSE })));
    expect(html).toContain('68g 40s 0c');
    expect(html).toContain('not installed');
    const empty = renderCosts(ctxFor(store, installWith({ 'PortalStone.lua': 'PortalStoneDB = { ["chars"] = {} }\n' })));
    expect(empty).toContain('No consumables logged yet');
  });
});
