import { mkdirSync, mkdtempSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { clearAddonCache, listAddons } from '../src/addons';
import type { InstallInfo } from '../src/discover';
import { expressionFor } from '../src/query/fromTracked';
import { queryPool } from '../src/query/pool';
import { sampleQueries } from '../src/query/sample';
import { latestBySeries, listSeries, seriesSamples } from '../src/series';
import { Store } from '../src/store';
import { startTestServer, type TestServer } from './harness';

/** Saved queries end to end: run, save, sample per flush, dashboards and the series catalog. */
const DIR = mkdtempSync(join(tmpdir(), 'portalstone-qroutes-'));
const now = Date.now() - 120_000;

const ONE = `BrotherBags = { ["forever"] = {
  ["Aldric"] = { ["money"] = 15207900, ["level"] = 60 },
  ["Tsk"] = { ["money"] = 98000, ["level"] = 34 },
} }
`;
const TWO = 'BrotherBags = { ["forever"] = { ["Morwen"] = { ["money"] = 3104500, ["level"] = 60 } } }\n';

function write(name: string, body: string, mtimeMs: number) {
  const dir = join(DIR, name);
  mkdirSync(join(dir, 'SavedVariables'), { recursive: true });
  const path = join(dir, 'SavedVariables', 'BagBrother.lua');
  writeFileSync(path, body);
  utimesSync(path, new Date(mtimeMs), new Date(mtimeMs));
  return { name, dir, savedVariables: [{ name: 'BagBrother.lua', bytes: Buffer.byteLength(body), mtimeMs }], path };
}

const one = write('ONE', ONE, now);
const two = write('TWO', TWO, now - 60_000);
const installs: InstallInfo[] = [
  { root: DIR, flavors: [{ name: '_forever_', dir: DIR, logs: [], addons: [], accounts: [one, two] }] },
];

let store: Store;
let srv: TestServer;
let fid: string;

beforeAll(async () => {
  clearAddonCache();
  store = new Store(join(DIR, 'db.sqlite'));
  srv = await startTestServer(store, installs);
  fid = listAddons(installs)[0]!.id;
});

afterAll(async () => {
  srv.close();
  store.close();
  await queryPool().close();
});

const SUM = '$sum(BrotherBags.forever.*.money)';
const BY = '$merge($entries(BrotherBags.forever).{ key: value.money })';

describe('the Query tab', () => {
  it('renders the editor, the fields and the helpers', async () => {
    const html = await srv.get(`/addon?f=${fid}&view=query`);
    expect(html).toContain('class="query-form');
    expect(html).toContain('data-insert="BrotherBags.forever"');
    expect(html).toContain('$gold(copper)');
  });

  it('starts from a path sent by the Data tab', async () => {
    const html = await srv.get(`/addon?f=${fid}&view=query&insert=${encodeURIComponent('BrotherBags.forever.Aldric.money')}`);
    expect(html).toContain('>BrotherBags.forever.Aldric.money</textarea>');
  });

  it('runs without JavaScript and shows the result', async () => {
    const res = await srv.post('/addon/query/run', { f: fid, expression: SUM, accounts: 'combine' });
    const html = await res.text();
    expect(res.status).toBe(200);
    expect(html).toContain('18410400');
    expect(html).toContain('2 accounts combined');
  });
});

describe('/api/query/run', () => {
  it('returns the result as HTML snippets', async () => {
    const res = await srv.postJson('/api/query/run', { f: fid, expression: BY, accounts: 'combine', display: 'pie', unit: 'copper' });
    const json = (await res.json()) as Record<string, unknown>;
    expect(json).toMatchObject({ ok: true, kind: 'breakdown' });
    expect(json.viewsHtml).toContain('value="pie" checked');
    expect(json.previewHtml).toContain('Aldric');
  });

  it('points at the error', async () => {
    const json = (await (await srv.postJson('/api/query/run', { f: fid, expression: '$summ(1)' })).json()) as { ok: boolean; error: { message: string } };
    expect(json.ok).toBe(false);
    expect(json.error.message).toContain('Did you mean $sum?');
  });

  it('refuses a cross-origin request', async () => {
    const res = await fetch(`${srv.base}/api/query/run`, {
      method: 'POST',
      body: JSON.stringify({ f: fid, expression: SUM }),
      headers: { 'content-type': 'application/json', origin: 'http://evil.example' },
    });
    expect(res.status).toBe(403);
  });
});

describe('saving', () => {
  it('rejects a display the result cannot take', async () => {
    const res = await srv.post('/query/save', { f: fid, expression: SUM, name: 'Gold', display: 'pie', unit: 'copper' });
    expect(res.status).toBe(400);
    expect(await res.text()).toContain('cannot be shown as pie');
  });

  it('saves, records the first point, and adds a card', async () => {
    const board = store.createDashboard('Gold');
    const res = await srv.post('/query/save', { f: fid, expression: SUM, name: 'All gold', display: 'line', unit: 'copper', record: ['0', '1'], dashboard: String(board) });
    expect(res.status).toBe(303);
    const q = store.queries().find((x) => x.name === 'All gold')!;
    expect(q).toMatchObject({ kind: 'number', unit: 'copper', display: 'line', record: 1, source_file: 'BagBrother.lua' });
    expect(store.latestQuerySample(q.id)).toMatchObject({ value: 18410400 });
    const cards = store.dashboardCards(board);
    expect(cards).toMatchObject([{ metric: `query:${q.id}`, view: 'line' }]);
    const html = await srv.get(`/dashboard?id=${board}`);
    expect(html).toContain('All gold');
    expect(html).not.toContain('no longer exists');
  });

  it('records one point per flush, and a new one after the game saves', async () => {
    const q = store.queries().find((x) => x.name === 'All gold')!;
    await sampleQueries(store, installs, queryPool());
    expect(store.querySamples(q.id)).toHaveLength(1);
    const later = now + 30_000;
    writeFileSync(one.path, ONE.replace('15207900', '15307900'));
    utimesSync(one.path, new Date(later), new Date(later));
    one.savedVariables[0]!.mtimeMs = later;
    one.savedVariables[0]!.bytes = Buffer.byteLength(ONE) ;
    clearAddonCache();
    const results = await sampleQueries(store, installs, queryPool());
    expect(results.find((r) => r.query.id === q.id)).toMatchObject({ recorded: true, value: 18510400 });
    expect(store.querySamples(q.id).map((s) => s.value)).toEqual([18410400, 18510400]);
  });

  it('saves a breakdown that dashboards show per character', async () => {
    const board = store.createDashboard('By char');
    await srv.post('/query/save', { f: fid, expression: BY, name: 'Gold by character', display: 'bar', unit: 'copper', dashboard: String(board) });
    const q = store.queries().find((x) => x.name === 'Gold by character')!;
    expect(q.kind).toBe('breakdown');
    const html = await srv.get(`/dashboard?id=${board}`);
    expect(html).toContain('Morwen');
  });

  it('deletes a query, and its cards say so', async () => {
    const q = store.queries().find((x) => x.name === 'All gold')!;
    const board = store.dashboards().find((d) => d.name === 'Gold')!.id;
    const res = await srv.post('/query/delete', { id: String(q.id), f: fid });
    expect(res.status).toBe(303);
    expect(store.query(q.id)).toBeUndefined();
    expect(store.querySamples(q.id)).toHaveLength(0);
    expect(await srv.get(`/dashboard?id=${board}`)).toContain('no longer exists');
  });
});

describe('the series catalog', () => {
  it('lists a breakdown per key, with the character, and leaves out set metrics', () => {
    store.addTrackedMetric({ addonFile: 'BagBrother.lua', globalName: 'BrotherBags', path: ['BrotherBags', 'forever', '*', 'level'], label: 'Level', unit: 'plain', entity: 'Aldric' });
    store.addTrackedMetric({ addonFile: 'BagBrother.lua', globalName: 'BrotherBags', path: ['BrotherBags', 'forever', '*', 'equip'], label: 'Gear', unit: 'plain', kind: 'set' });
    const series = listSeries(store, installs);
    const q = store.queries().find((x) => x.name === 'Gold by character')!;
    const ids = series.map((s) => s.id);
    expect(ids).toContain(`query:${q.id}`);
    expect(ids).toContain(`query:${q.id}/Aldric`);
    expect(series.find((s) => s.label === 'Gear')).toBeUndefined();
    const level = series.find((s) => s.label === 'Level')!;
    const gold = series.find((s) => s.id === `query:${q.id}/Aldric`)!;
    // the same character from a tracked value and from a query lines up
    expect(level.character).toBe(gold.character);
    expect(seriesSamples(store, `query:${q.id}/Aldric`).at(-1)?.value).toBe(15307900);
    expect(latestBySeries(store, [`query:${q.id}`]).get(`query:${q.id}`)?.value).toBe(18510400);
  });

  it('leaves out a hidden character', () => {
    store.hideCharacter('addon:morwen', 'Morwen');
    const q = store.queries().find((x) => x.name === 'Gold by character')!;
    expect(listSeries(store, installs).map((s) => s.id)).not.toContain(`query:${q.id}/Morwen`);
    store.unhideCharacter('addon:morwen');
  });

  it('serves the catalog as JSON', async () => {
    const json = JSON.parse(await srv.get('/api/series?comparable=1')) as { id: string; comparable: boolean }[];
    expect(json.length).toBeGreaterThan(0);
    expect(json.every((s) => s.comparable)).toBe(true);
  });
});

describe('compare cards', () => {
  it('puts a query series beside a tracked value, as lines, bars and a table', async () => {
    const q = store.queries().find((x) => x.name === 'Gold by character')!;
    const level = store.trackedMetrics().find((m) => m.label === 'Level')!;
    const board = store.createDashboard('Compare');
    const series = [`query:${q.id}/Aldric`, `tracked:${level.id}`];
    const preview = await srv.get(`/dashboard/card/preview?metric=compare&view=bar&${series.map((x) => `series=${encodeURIComponent(x)}`).join('&')}`);
    expect(preview).toContain('Gold by character · Aldric');
    const res = await srv.post('/dashboard/card/add', { dashboard: String(board), metric: 'compare', series, view: 'line', range: '0' });
    expect(res.status).toBe(303);
    const card = store.dashboardCards(board)[0]!;
    expect(card.metric.startsWith('compare:')).toBe(true);
    let html = await srv.get(`/dashboard?id=${board}`);
    expect(html).toContain('series-legend');
    expect(html).toContain('(right axis)'); // copper and a plain number: two axes
    for (const view of ['bar', 'table']) {
      await srv.post('/dashboard/card/update', { id: String(card.id), dashboard: String(board), metric: 'compare', series, view, range: '0' });
      html = await srv.get(`/dashboard?id=${board}`);
      expect(html).toContain('Gold by character · Aldric');
      expect(html).not.toContain('does not fit');
    }
  });

  it('refuses a pie for a compare card', async () => {
    const q = store.queries().find((x) => x.name === 'Gold by character')!;
    const board = store.createDashboard('Bad');
    const res = await srv.post('/dashboard/card/add', { dashboard: String(board), metric: 'compare', series: [`query:${q.id}/Aldric`, `query:${q.id}/Tsk`], view: 'pie' });
    expect(res.status).toBe(400);
  });
});

describe('on the simple page and the Tracked page', () => {
  it('offers ready-made queries for a known addon and tracks one in a click', async () => {
    let html = await srv.get(`/addon?f=${fid}`);
    expect(html).toContain('Ready-made queries');
    expect(html).toContain('Total gold');
    const res = await srv.post('/query/save', {
      f: fid,
      name: 'Total gold',
      expression: '$sum(BrotherBags.*.*.money)',
      unit: 'copper',
      display: 'line',
      recipe: 'gold-total',
      surfaces: 'addon',
    });
    expect(res.status).toBe(303);
    const q = store.queries().find((x) => x.recipe === 'gold-total')!;
    expect(store.latestQuerySample(q.id)?.value).toBeGreaterThan(0);
    html = await srv.get(`/addon?f=${fid}`);
    expect(html).toContain('Tracking ✓ open');
    expect(html).toContain('class="query-tile"'); // pinned to this page
    expect(html).toMatch(/1,851g/); // 18,510,400 copper shown as gold
  });

  it('opens a recipe in the editor without saving it', async () => {
    const html = await srv.get(`/addon?f=${fid}&view=query&recipe=gold-by-character`);
    expect(html).toContain('value="Gold by character"');
    expect(html).toContain('name="recipe" value="gold-by-character"');
  });

  it('lists queries surfaced on the Tracked page', async () => {
    const q = store.queries().find((x) => x.name === 'Gold by character')!;
    store.saveQuery({ ...q, id: q.id, sourceFile: q.source_file, record: true, surfaces: ['tracked'], accounts: q.accounts, kind: q.kind });
    const html = await srv.get('/tracked');
    expect(html).toContain('Gold by character');
    expect(html).toContain(`/query?id=${q.id}`);
  });

  it('links to a saved query wherever its file is', async () => {
    const q = store.queries()[0]!;
    const res = await fetch(`${srv.base}/query?id=${q.id}`, { redirect: 'manual' });
    expect(res.status).toBe(303);
    expect(res.headers.get('location')).toContain(`view=query&q=${q.id}`);
  });
});

describe('open a tracked value as a query', () => {
  it('writes the same path in JSONata', () => {
    const base = { global_name: 'BrotherBags', kind: 'number' };
    expect(expressionFor({ ...base, path: '["forever","*","money"]', entity: null })).toBe('$sum(BrotherBags.forever.*.money)');
    expect(expressionFor({ ...base, path: '["BrotherBags","forever","*","money"]', entity: 'Al Dric' })).toBe('BrotherBags.forever.`Al Dric`.money');
    expect(expressionFor({ ...base, kind: 'set', path: '["forever","*","equip"]', entity: 'Aldric' })).toBe('$entries(BrotherBags.forever.Aldric.equip)');
  });
});
