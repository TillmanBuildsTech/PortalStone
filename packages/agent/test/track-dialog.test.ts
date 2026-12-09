import { mkdirSync, mkdtempSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { clearAddonCache, listAddons } from '../src/addons';
import type { InstallInfo } from '../src/discover';
import { Store } from '../src/store';
import { quantity } from '../src/ui/format';
import { encodePath } from '../src/ui/pages/addon';
import { trackPreview } from '../src/ui/pages/trackDialog';
import { compareSeriesIds } from '../src/ui/dashboardData';
import { startTestServer, type TestServer } from './harness';

/**
 * The track dialog: see every character's value, then track the sum, one character, or each one
 * separately, and put it on a dashboard in the same step.
 */
const DIR = mkdtempSync(join(tmpdir(), 'portalstone-trackdlg-'));
const now = Date.now();

function account(name: string, body: string) {
  const dir = join(DIR, name);
  mkdirSync(join(dir, 'SavedVariables'), { recursive: true });
  const path = join(dir, 'SavedVariables', 'BagBrother.lua');
  writeFileSync(path, body);
  utimesSync(path, new Date(now), new Date(now));
  return { name, dir, savedVariables: [{ name: 'BagBrother.lua', bytes: Buffer.byteLength(body), mtimeMs: now }] };
}

const installs: InstallInfo[] = [
  {
    root: DIR,
    flavors: [
      {
        name: '_forever_',
        dir: DIR,
        logs: [],
        addons: [],
        accounts: [
          account('ONE', 'BrotherBags = { ["forever"] = { ["Aldric"] = { ["money"] = 15207900 }, ["Tsk"] = { ["money"] = 98000 } } }\n'),
          account('TWO', 'BrotherBags = { ["forever"] = { ["Morwen"] = { ["money"] = 3104500 } } }\n'),
        ],
      },
    ],
  },
];

const PATH = ['BrotherBags', 'forever', '*', 'money'];
let store: Store;
let srv: TestServer;
let fileId: string;

beforeAll(async () => {
  clearAddonCache();
  store = new Store(join(DIR, 'db.sqlite'));
  srv = await startTestServer(store, installs);
  fileId = listAddons(installs)[0]!.id;
});

afterAll(() => {
  srv.close();
  store.close();
});

describe('track preview', () => {
  it('reads every account copy, one row per character, and the sum', () => {
    const files = listAddons(installs);
    const preview = trackPreview(files, files[0]!, PATH);
    expect(preview.entities.map((e) => [e.entity, e.account, e.value])).toEqual([
      ['Aldric', 'ONE', 15207900],
      ['Morwen', 'TWO', 3104500],
      ['Tsk', 'ONE', 98000],
    ]);
    expect(preview.total).toBe(15207900 + 3104500 + 98000);
  });
});

describe('the track dialog', () => {
  it('shows each character now, the choices, and existing dashboards', async () => {
    const board = store.createDashboard('Overview');
    const html = await srv.get(`/track/new?f=${fileId}&path=${encodePath(PATH)}`);
    expect(html).toContain('Track money');
    expect(html).toContain(quantity(15207900, 'copper'));
    expect(html).toContain('value="each"');
    expect(html).toContain(`name="dashboard" value="${board}"`);
    // money guesses gold
    expect(html).toMatch(/<option value="copper" selected>/);
  });

  it('is a 404 for an unknown file', async () => {
    const res = await fetch(`${srv.base}/track/new?f=nope&path=a`);
    expect(res.status).toBe(404);
  });

  it('tracks each character separately and puts every series on the chosen dashboard', async () => {
    const board = store.createDashboard('Gold');
    const res = await srv.post('/track', {
      f: fileId,
      path: encodePath(PATH),
      mode: 'each',
      label: 'Gold',
      unit: 'copper',
      dashboard: [String(board), '99999'],
    });
    expect(res.status).toBe(303);
    const metrics = store.trackedMetrics().filter((m) => m.label.startsWith('Gold · '));
    expect(metrics.map((m) => m.entity).sort()).toEqual(['Aldric', 'Morwen', 'Tsk']);
    expect(metrics.every((m) => m.unit === 'copper')).toBe(true);
    const cards = store.dashboardCards(board);
    // one compare card holds every character's line
    expect(cards).toHaveLength(1);
    expect(compareSeriesIds(cards[0]!.metric)?.sort()).toEqual(metrics.map((m) => `tracked:${m.id}`).sort());
    const html = await srv.get(`/dashboard?id=${board}`);
    expect(html).toContain('series-legend');
    expect(html).toContain('Gold · Morwen');
    // sampled straight away, from whichever account holds the character
    expect(store.latestSample(metrics.find((m) => m.entity === 'Morwen')!.id)?.value).toBe(3104500);
    // doing it again lands on the same series instead of duplicating them
    await srv.post('/track', { f: fileId, path: encodePath(PATH), mode: 'each', label: 'Gold', unit: 'copper' });
    expect(store.trackedMetrics().filter((m) => m.label.startsWith('Gold · '))).toHaveLength(3);
  });

  it('tracks one chosen character with a percent unit', async () => {
    const res = await srv.post('/track', { f: fileId, path: encodePath(PATH), mode: 'one', entity: 'Tsk', label: 'Tsk share', unit: 'percent' });
    expect(res.status).toBe(303);
    const m = store.trackedMetrics().find((x) => x.label === 'Tsk share')!;
    expect(m.entity).toBe('Tsk');
    expect(m.unit).toBe('percent');
  });

  it('refuses a character the addon does not hold', async () => {
    const res = await srv.post('/track', { f: fileId, path: encodePath(PATH), mode: 'one', entity: 'Nobody', label: 'x' });
    expect(res.status).toBe(400);
  });
});

describe('percent unit', () => {
  it('reads as a percentage', () => {
    expect(quantity(87, 'percent')).toBe('87%');
    expect(quantity(12.5, 'percent')).toBe('12.5%');
    expect(quantity(0.25, 'percent')).toBe('0.25%');
  });
});
