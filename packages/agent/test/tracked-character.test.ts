import { mkdirSync, mkdtempSync, utimesSync, writeFileSync } from 'node:fs';
import { createServer, type AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ingest } from '../../core/src/combatlog/ingest';
import { makeLog } from '../../core/src/testing/makeLog';
import { clearAddonCache } from '../src/addons';
import type { InstallInfo } from '../src/discover';
import { listening, startServer, type ServerOptions } from '../src/server';
import { Store } from '../src/store';
import { sampleTracked } from '../src/tracking';
import { initialState } from '../src/update';

/**
 * Level was tracked for one character by name. That account stopped being written, so the series sat
 * at its last value with nothing on the page saying whose it was or offering anyone else.
 */
const DIR = mkdtempSync(join(tmpdir(), 'portalstone-who-'));
const DAY = 86_400_000;

function account(name: string, character: string, level: number, mtimeMs: number) {
  const dir = join(DIR, name);
  mkdirSync(join(dir, 'SavedVariables'), { recursive: true });
  // Two accounts can file their characters under different realm names.
  const body = `BrotherBags = { ["${name}-realm"] = { ["${character}"] = { ["level"] = ${level} } } }\n`;
  const path = join(dir, 'SavedVariables', 'BagBrother.lua');
  writeFileSync(path, body);
  utimesSync(path, new Date(mtimeMs), new Date(mtimeMs));
  return { name, dir, savedVariables: [{ name: 'BagBrother.lua', bytes: Buffer.byteLength(body), mtimeMs }] };
}

const now = Date.now();
const installs: InstallInfo[] = [
  {
    root: DIR,
    flavors: [
      {
        name: '_forever_',
        dir: DIR,
        logs: [],
        addons: [],
        accounts: [account('OLD', 'Old Timer', 34, now - 18 * DAY), account('NEW', 'Fresh Face', 45, now)],
      },
    ],
  },
];

let store: Store;
let server: ReturnType<typeof startServer>;
let base: string;

beforeAll(async () => {
  clearAddonCache();
  store = new Store(join(DIR, 'db.sqlite'));
  // The page recognises a character name in a path because the combat logs have seen that character.
  const log = join(DIR, 'log.txt');
  writeFileSync(log, makeLog({ format: 'forever', playerDamage: [1, 2, 3, 4, 5], player: { guid: 'Player-1-1', name: '"Old-Timer-PvP-US"' } }));
  const read = await ingest({ path: log });
  if (!read.ok) throw new Error(read.reason);
  store.replaceSessionsFrom(log, 0, read.sessions);
  store.addTrackedMetric({
    addonFile: 'BagBrother.lua',
    globalName: 'BrotherBags',
    path: ['BrotherBags', 'OLD-realm', 'Old Timer', 'level'],
    label: 'Level',
    unit: 'plain',
    kind: 'number',
  });
  sampleTracked(store, installs);
  const probe = createServer();
  await new Promise<void>((done) => probe.listen(0, '127.0.0.1', done));
  const { port } = probe.address() as AddressInfo;
  await new Promise((done) => probe.close(done));
  server = startServer(store, installs, {
    port,
    dbPath: ':memory:',
    installs,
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
  store.close();
});

const get = async (path: string) => (await fetch(`${base}${path}`)).text();
const firstSeries = () => get(`/tracked?id=${store.trackedMetrics()[0]!.id}`);

describe('finding a tracked value', () => {
  it('goes from the character, to their values, to one series', async () => {
    const picker = await get('/tracked');
    expect(picker).not.toContain('recent flushes');
    const who = picker.match(/href="(\/tracked\?who=[^"]*)">Old-Timer/)![1]!;
    const list = await get(who);
    expect(list).not.toContain('recent flushes');
    const series = await get(list.match(/href="(\/tracked\?id=\d+)">Level/)![1]!);
    expect(series).toContain('recent flushes');
    expect(series).toContain(`href="${who}"`);
  });

  it('lands on the picker from a link to something gone', async () => {
    expect(await get('/tracked?id=999')).toContain('pick a character');
    expect(await get('/tracked?who=nobody')).toContain('pick a character');
  });
});

describe('a tracked value about one character', () => {
  it('names them, says it stopped updating, and offers the others', async () => {
    const html = await firstSeries();
    expect(html).toContain('Old Timer</span>');
    expect(html).toContain('Not updating.');
    expect(html).toContain('Fresh Face — 45</option>');
  });

  it('starts a series for the character picked, from whichever account holds them', async () => {
    const html = await firstSeries();
    const unescape = (s: string) => s.replaceAll('&quot;', '"').replaceAll('&amp;', '&');
    const form = html.slice(html.lastIndexOf('<form', html.indexOf('name="pick"')));
    const sent = Object.fromEntries(
      [...form.slice(0, form.indexOf('<select')).matchAll(/name="(\w+)" value="([^"]*)"/g)].map(([, k, v]) => [k!, unescape(v!)]),
    );
    sent.pick = unescape(form.match(/<option value="([^"]*)">Fresh Face/)![1]!);
    const res = await fetch(`${base}/track`, {
      method: 'POST',
      body: new URLSearchParams(sent),
      redirect: 'manual',
    });
    expect(res.status).toBe(303);
    const added = store.trackedMetrics().find((m) => m.label === 'Level · Fresh Face')!;
    expect(store.latestSample(added.id)?.value).toBe(45);
    expect(res.headers.get('location')).toBe(`/tracked?id=${added.id}`);
  });
});
