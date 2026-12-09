import { mkdirSync, mkdtempSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { clearAddonCache, listAddons } from '../src/addons';
import type { InstallInfo } from '../src/discover';
import { Store } from '../src/store';
import { encodePath } from '../src/ui/pages/addon';
import { startTestServer, type TestServer } from './harness';

/** The advanced view's Data and Lua source tabs, end to end. */
const DIR = mkdtempSync(join(tmpdir(), 'portalstone-data-'));
const now = Date.now();

const quests = Array.from({ length: 450 }, (_, i) => `[${i + 1}] = ${1000 + i}`).join(', ');
const ONE = `BrotherBags = {
  ["forever"] = {
    ["Al Dric"] = { ["money"] = 15207900, ["equip"] = { "6713", "6511" }, ["deep"] = { ["a"] = { ["b"] = { ["c"] = 1 } } } },
    ["<script>x</script>"] = { ["money"] = 1 },
  },
  ["quests"] = { ${quests} },
}
BrotherBagsSettings = { ["scale"] = 1 }
`;
const TWO = 'BrotherBags = { ["forever"] = { ["Morwen"] = { ["money"] = 3104500 } } }\n';

function account(name: string, body: string, mtimeMs: number) {
  const dir = join(DIR, name);
  mkdirSync(join(dir, 'SavedVariables'), { recursive: true });
  const path = join(dir, 'SavedVariables', 'BagBrother.lua');
  writeFileSync(path, body);
  utimesSync(path, new Date(mtimeMs), new Date(mtimeMs));
  return { name, dir, savedVariables: [{ name: 'BagBrother.lua', bytes: Buffer.byteLength(body), mtimeMs }] };
}

const installs: InstallInfo[] = [
  {
    root: DIR,
    flavors: [{ name: '_forever_', dir: DIR, logs: [], addons: [], accounts: [account('ONE', ONE, now), account('TWO', TWO, now - 60_000)] }],
  },
];

let store: Store;
let srv: TestServer;
let id: string;

beforeAll(async () => {
  clearAddonCache();
  store = new Store(join(DIR, 'db.sqlite'));
  srv = await startTestServer(store, installs);
  id = listAddons(installs)[0]!.id; // newest: account ONE
});

afterAll(() => {
  srv.close();
  store.close();
});

describe('the simple page', () => {
  it('has one button into the advanced view, no setting needed', async () => {
    const html = await srv.get(`/addon?f=${id}`);
    expect(html).toContain(`href="/addon?f=${id}&view=data"`);
    expect(html).toContain('Explore data and write queries');
  });
});

describe('the Data tab', () => {
  it('shows every global as a tree with query paths, and a way back', async () => {
    const html = await srv.get(`/addon?f=${id}&view=data`);
    expect(html).toContain('Advanced view');
    expect(html).toContain('← Back to simple view');
    expect(html).toContain('BrotherBagsSettings');
    expect(html).toContain('data-q="BrotherBags.forever.`Al Dric`.money"');
    // a 1..n list is an array in a query
    expect(html).toContain('data-q="BrotherBags.forever.`Al Dric`.equip"');
    expect(html).toContain('[ 2 items ]');
    // hostile keys are escaped, never markup
    expect(html).not.toContain('<script>x</script>');
    expect(html).toContain('&lt;script&gt;x&lt;/script&gt;');
    // the third level waits for a click: a link that also works without script
    expect(html).toMatch(/class="lazy" href="[^"]*view=data[^"]*" data-src="\/addon\/data\/node\?/);
    expect(html).toContain('/assets/addons.js');
  });

  it('pages a long list instead of rendering it all', async () => {
    const path = encodePath(['BrotherBags', 'quests']);
    const html = await srv.get(`/addon?f=${id}&view=data&path=${path}`);
    expect(html).toContain('showing 1–200 of 450');
    expect(html).toContain('<code class="mono">BrotherBags.quests</code>');
    const next = await srv.get(`/addon?f=${id}&view=data&path=${path}&offset=400`);
    expect(next).toContain('BrotherBags.quests[449]');
    expect(next).not.toMatch(/next \d+ →/);
  });

  it('serves one subtree as a fragment for lazy loading', async () => {
    const path = encodePath(['BrotherBags', 'forever', 'Al Dric', 'deep', 'a']);
    const res = await fetch(`${srv.base}/addon/data/node?f=${id}&path=${path}`);
    expect(res.status).toBe(200);
    const html = await res.text();
    expect(html.startsWith('<ul class="tree">')).toBe(true);
    expect(html).not.toContain('<html');
    expect((await fetch(`${srv.base}/addon/data/node?f=${id}&path=${encodePath(['BrotherBags', 'nope'])}`)).status).toBe(404);
  });

  it('switches to another account copy of the same file', async () => {
    const html = await srv.get(`/addon?f=${id}&view=data&acct=TWO`);
    expect(html).toContain('Morwen');
    expect(html).not.toContain('Al Dric');
    expect(html).toMatch(/<option value="TWO"[^>]* selected>/);
  });

  it('is a 404 for an unknown file', async () => {
    expect((await fetch(`${srv.base}/addon?f=nope&view=data`)).status).toBe(404);
  });
});

describe('the Lua source tab', () => {
  it('shows numbered lines, a page at a time, with the asked-for line marked', async () => {
    const html = await srv.get(`/addon?f=${id}&view=source&from=3`);
    expect(html).toContain('<tr class="hit" id="hit"><td class="ln">3</td>');
    expect(html).toContain('&lt;script&gt;');
    expect(html).toMatch(/lines 1–\d+ of \d+/);
  });
});
