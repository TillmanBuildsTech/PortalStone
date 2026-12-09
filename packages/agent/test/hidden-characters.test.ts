/**
 * Hiding a character from the Tracked page.
 *
 * The rule: a hidden character is left out of every list, chart and total in the app (nothing is
 * deleted), the Tracked page lists it under Hidden so it can come back, and unhiding restores it all.
 */
import { mkdtempSync } from 'node:fs';
import { createServer, type AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import type { BagSnapshot } from '../../core/src/combatlog/aggregate';
import type { SessionSnapshot } from '../../core/src/combatlog/ingest';
import { listening, startServer, type ServerOptions } from '../src/server';
import { Store } from '../src/store';
import { resolveScope, type Ctx } from '../src/ui/context';
import { cardData, findMetric, metricScope } from '../src/ui/dashboardData';
import { hiddenMetricIds } from '../src/ui/owners';
import { renderHome } from '../src/ui/pages/home';
import { renderTracked } from '../src/ui/pages/tracked';
import { scopeSwitcher } from '../src/ui/shell';
import { initialState } from '../src/update';

const DIR = mkdtempSync(join(tmpdir(), 'portalstone-hidden-'));
const open: Store[] = [];

function store(): Store {
  const s = new Store(join(DIR, `db-${Math.random().toString(36).slice(2)}.sqlite`));
  open.push(s);
  return s;
}

afterEach(() => {
  while (open.length) open.pop()!.close();
});

function bag(over: Partial<BagSnapshot> = {}): BagSnapshot {
  return {
    damageDone: 0, damageTaken: 0, healingDone: 0, overheal: 0, hits: 0, crits: 0, casts: 0, interrupts: 0,
    kills: 0, fieldKills: 0, deaths: 0, myDeaths: 0, playersDied: 0, durationS: 0, engagedS: 0, dps: 0,
    dpsEngaged: 0, hps: 0, topAbilities: [], topHealing: [], topDamageTaken: [], topCasts: [], misses: [],
    castFailures: [], topKills: [], pvpKills: [], pvpDeaths: [], yourDeaths: [], companions: [],
    ...over,
  };
}

/** A dungeon run with one PvP kill and one companion, so every kind of page has a row for it. */
function night(start: number, damage: number, who: string): SessionSnapshot {
  const stats = bag({
    damageDone: damage,
    durationS: 600,
    engagedS: 300,
    kills: 1,
    pvpKills: [{ ms: start + 1000, name: `Victim of ${who}`, guid: `Player-9-${who}`, spell: 'Fireball' }],
    companions: [{ guid: `Player-8-${who}`, name: `Friend of ${who}`, affiliation: 2, events: 10, firstMs: start, lastMs: start + 1000 }],
  });
  return {
    startMs: start,
    endMs: start + 600_000,
    startByte: 0,
    offsetMin: 0,
    zoneId: 1,
    zoneName: 'Deadmines',
    zones: [{ zoneId: 1, name: 'Deadmines', kind: 'dungeon', startMs: start, endMs: start + 600_000, ...stats }],
    open: stats,
    encounters: [],
  };
}

/** A main (Player-1) and an alt (Player-2), each with an evening, and a tracked level for each. */
function twoCharacters(): { s: Store; mainLevel: number; altLevel: number } {
  const s = store();
  s.replaceSessionsFrom('/logs/main.txt', 0, [night(1_000_000, 90_000, 'Main')], { guid: 'Player-1', name: 'Dead Sadfatkid' });
  s.replaceSessionsFrom('/logs/alt.txt', 0, [night(2_000_000, 4_000, 'Alt')], { guid: 'Player-2', name: 'Slouch Mage' });
  const level = (entity: string, value: number) => {
    const id = s.addTrackedMetric({
      addonFile: 'BagBrother.lua',
      globalName: 'BrotherBags',
      path: ['BrotherBags', 'forever', '*', 'level'],
      label: `Level · ${entity}`,
      unit: 'plain',
      kind: 'number',
      entity,
    });
    s.recordSample({ metricId: id, tsMs: 1_700_000_000_000, value, instances: 1, minValue: value, maxValue: value, sourceFile: 'x', sourceMtimeMs: 1_700_000_000_000 });
    return id;
  };
  return { s, mainLevel: level('Dead Sadfatkid', 32), altLevel: level('Slouch Mage', 10) };
}

function ctxFor(s: Store, character: string | null = null): Ctx {
  return {
    store: s,
    installs: [],
    lastScan: { at: 0, entries: 0, errors: 0 },
    dbPath: ':memory:',
    ...resolveScope(s, character),
  };
}

describe('hiding a character in the store', () => {
  it('leaves it out of every list and total, and unhiding brings it back', () => {
    const { s } = twoCharacters();
    const before = {
      sessions: s.listSessions().length,
      damage: s.totals().damage,
      runs: s.instancedRuns().length,
      pvp: s.pvpSummary().kills,
      people: s.companions().length,
    };
    expect(before).toEqual({ sessions: 2, damage: 94_000, runs: 2, pvp: 2, people: 2 });

    s.hideCharacter('Player-2', 'Slouch Mage');
    expect(s.characters().map((c) => c.key)).toEqual(['Player-1']);
    expect(s.characters({ includeHidden: true })).toHaveLength(2);
    expect(s.listSessions().map((r) => r.character_name)).toEqual(['Dead Sadfatkid']);
    expect(s.totals().damage).toBe(90_000);
    expect(s.instancedRuns().map((r) => r.character_guid)).toEqual(['Player-1']);
    expect(s.recentRuns().map((r) => r.character_guid)).toEqual(['Player-1']);
    expect(s.runsForZone('Deadmines')).toHaveLength(1);
    expect(s.zoneAggregates()[0]!.damage_done).toBe(90_000);
    expect(s.pvpSummary().kills).toBe(1);
    expect(s.pvpOpponents('kill').map((o) => o.opponent_name)).toEqual(['Victim of Main']);
    expect(s.pvpEvents()).toHaveLength(1);
    expect(s.companions().map((c) => c.name)).toEqual(['Friend of Main']);
    expect(s.companionSummary().people).toBe(1);
    expect(s.companion('Player-8-Alt')).toBeUndefined();
    // a hidden character's own session still opens from a direct link: nothing is deleted
    expect(s.session(2)).toBeDefined();
    expect(s.listSessions(60, null, { includeHidden: true })).toHaveLength(2);

    s.unhideCharacter('Player-2');
    expect({
      sessions: s.listSessions().length,
      damage: s.totals().damage,
      runs: s.instancedRuns().length,
      pvp: s.pvpSummary().kills,
      people: s.companions().length,
    }).toEqual(before);
  });

  it('keeps the setting in the database across restarts', () => {
    const path = join(DIR, 'persist.sqlite');
    const a = new Store(path);
    a.hideCharacter('Player-2', 'Slouch Mage');
    a.close();
    const b = new Store(path);
    open.push(b);
    expect(b.hiddenCharacters()).toEqual([expect.objectContaining({ key: 'Player-2', name: 'Slouch Mage' })]);
  });

  it('does not hide sessions that never named a character unless that is what was hidden', () => {
    const s = store();
    s.replaceSessionsFrom('/logs/x.txt', 0, [night(1_000_000, 500, 'Nobody')], { guid: null, name: null });
    s.hideCharacter('Player-2', 'Slouch Mage');
    expect(s.listSessions()).toHaveLength(1);
    s.hideCharacter('unknown', 'unknown');
    expect(s.listSessions()).toHaveLength(0);
  });
});

describe('a hidden character across the pages', () => {
  it('is gone from the switcher, the sessions page and a stale ?char= link', () => {
    const { s } = twoCharacters();
    s.hideCharacter('Player-2', 'Slouch Mage');
    // one character left, so the switcher is not even offered
    expect(scopeSwitcher(ctxFor(s), '/')).toBe('');
    const home = renderHome(ctxFor(s));
    expect(home).not.toContain('Slouch Mage');
    expect(home).not.toContain('/session?id=2');
    // a bookmark scoped to the hidden character falls back to everyone visible, not to them
    const scoped = ctxFor(s, 'Player-2');
    expect(scoped.character).toBeNull();
    expect(renderHome(scoped)).not.toContain('Slouch Mage');
  });

  it('drops their tracked values from home and dashboards', () => {
    const { s, altLevel } = twoCharacters();
    expect(renderHome(ctxFor(s))).toContain('level · slouch mage');
    s.hideCharacter('Player-2', 'Slouch Mage');
    expect(hiddenMetricIds(s, [])).toEqual(new Set([altLevel]));
    expect(renderHome(ctxFor(s))).not.toContain('slouch mage');
    const metric = findMetric(s, `tracked:${altLevel}`)!;
    expect(cardData(s, metric, 0, Date.now(), metricScope(null, null, null, [], s)).points).toEqual([]);
  });

  it('moves them to Hidden on the Tracked page, with a way back', () => {
    const { s } = twoCharacters();
    s.hideCharacter('Player-2', 'Slouch Mage');
    const html = renderTracked(ctxFor(s));
    const [shown, hidden] = html.split('<h2>hidden');
    expect(shown).toContain('Dead Sadfatkid');
    expect(shown).not.toContain('Slouch Mage');
    expect(hidden).toContain('Slouch Mage');
    expect(hidden).toContain('action="/tracked/unhide"');
    expect(html).toContain('1 hidden');
  });
});

describe('the hide and unhide routes', () => {
  let s: Store;
  let server: ReturnType<typeof startServer>;
  let base: string;

  beforeAll(async () => {
    s = new Store(join(DIR, 'routes.sqlite'));
    s.replaceSessionsFrom('/logs/main.txt', 0, [night(1_000_000, 90_000, 'Main')], { guid: 'Player-1', name: 'Dead Sadfatkid' });
    s.replaceSessionsFrom('/logs/alt.txt', 0, [night(2_000_000, 4_000, 'Alt')], { guid: 'Player-2', name: 'Slouch Mage' });
    const probe = createServer();
    await new Promise<void>((done) => probe.listen(0, '127.0.0.1', done));
    const { port } = probe.address() as AddressInfo;
    await new Promise((done) => probe.close(done));
    server = startServer(s, [], {
      port,
      dbPath: ':memory:',
      installs: [],
      lastScan: () => ({ at: 0, errors: 0 }) as ReturnType<ServerOptions['lastScan']>,
      update: { state: () => initialState('beta', false), apply: async () => ({ ok: true }), setChannel: async () => {}, recheck: async () => {} },
      lan: { state: () => ({ enabled: false, addresses: [] }), setEnabled: async () => {} },
    });
    await listening(server, port);
    base = `http://127.0.0.1:${port}`;
  });

  afterAll(() => {
    server.closeAllConnections();
    server.close();
    s.close();
  });

  const post = (path: string, form: Record<string, string>) =>
    fetch(`${base}${path}`, { method: 'POST', body: new URLSearchParams(form), redirect: 'manual' });

  it('hides from the picker and unhides again', async () => {
    const hide = await post('/tracked/hide', { key: 'Player-2', name: 'Slouch Mage', back: '/tracked' });
    expect(hide.status).toBe(303);
    expect(hide.headers.get('location')).toBe('/tracked');
    expect(s.isHidden('Player-2')).toBe(true);
    expect(await (await fetch(`${base}/runs`)).text()).not.toContain('Slouch Mage');
    expect(await (await fetch(`${base}/pvp`)).text()).not.toContain('Victim of Alt');
    expect(await (await fetch(`${base}/people`)).text()).not.toContain('Friend of Alt');

    const unhide = await post('/tracked/unhide', { key: 'Player-2', back: '/tracked?who=Player-2' });
    expect(unhide.headers.get('location')).toBe('/tracked?who=Player-2');
    expect(s.isHidden('Player-2')).toBe(false);
    expect(await (await fetch(`${base}/runs`)).text()).toContain('Slouch Mage');
  });

  it('only redirects back to a Tracked page, and refuses GET', async () => {
    const res = await post('/tracked/unhide', { key: 'Player-2', back: 'https://example.com/' });
    expect(res.headers.get('location')).toBe('/tracked');
    expect((await fetch(`${base}/tracked/hide`)).status).toBe(405);
    expect(s.isHidden('Player-2')).toBe(false);
  });
});
