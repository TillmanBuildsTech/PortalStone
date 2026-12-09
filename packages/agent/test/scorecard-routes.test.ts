/** Scorecard pages and routes, end to end through the server, with JavaScript off. */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { queryPool } from '../src/query/pool';
import { gradedCount, scorecard, scorecards } from '../src/scorecards/db';
import { gradeCard } from '../src/scorecards/evaluate';
import type { Store } from '../src/store';
import type { InstallInfo } from '../src/discover';
import { startTestServer, type TestServer } from './harness';
import { fixtureStore, RAIDERS } from './scorecard-fixture';

let store: Store;
let installs: InstallInfo[];
let srv: TestServer;

beforeAll(async () => {
  ({ store, installs } = await fixtureStore({ dungeons: 3, raids: 2 }));
  srv = await startTestServer(store, installs);
});

afterAll(async () => {
  srv.close();
  await queryPool().close();
  store.close();
});

/** The editor's fields for a template, as the browser would post them. */
async function templateForm(key: string): Promise<Record<string, string>> {
  const html = await srv.get(`/scorecard/new?template=${key}`);
  const form: Record<string, string> = {};
  for (const m of html.matchAll(/<input[^>]*name="([^"]+)"[^>]*>/g)) {
    const tag = m[0];
    if (/type="radio"/.test(tag) && !/checked/.test(tag)) continue;
    form[m[1]!] = /value="([^"]*)"/.exec(tag)?.[1]?.replace(/&quot;/g, '"').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>') ?? '';
  }
  for (const m of html.matchAll(/<select name="([^"]+)"[^>]*>([\s\S]*?)<\/select>/g)) {
    form[m[1]!] = /<option value="([^"]*)" selected/.exec(m[2]!)?.[1] ?? /<option value="([^"]*)"/.exec(m[2]!)?.[1] ?? '';
  }
  return form;
}

describe('scorecard routes', () => {
  it('lists templates when there are no scorecards, and the nav links here', async () => {
    const html = await srv.get('/scorecards');
    expect(html).toContain('No scorecards yet');
    expect(html).toContain('/scorecard/new?template=dungeon-dps');
    expect(html).toContain('href="/scorecards"');
  });

  it('saves a template, grades history, and shows it', async () => {
    const form = await templateForm('dungeon-dps');
    expect(form.t0_c0_metric).toBe('dpsActive');
    const res = await srv.post('/scorecard/save', { ...form, action: 'save' });
    expect(res.status).toBe(303);
    const id = Number(new URL(res.headers.get('location')!, srv.base).searchParams.get('id'));
    const card = scorecard(store, id)!;
    await gradeCard(store, installs, card, queryPool());
    expect(gradedCount(store, card)).toBe(3);
    const page = await srv.get(`/scorecard?id=${id}`);
    expect(page).toContain('What each tier needs');
    expect(page).toContain('Tier over time');
    expect(page).toContain('/run?id=');
    const list = await srv.get('/scorecards');
    expect(list).toContain('Dungeon DPS');
    const api = (await (await fetch(`${srv.base}/api/scorecards/${id}/results`)).json()) as unknown[];
    expect(api).toHaveLength(3);
  });

  it('refuses a save with problems and says what they are', async () => {
    const form = await templateForm('dungeon-dps');
    const res = await srv.post('/scorecard/save', { ...form, name: '', t0_c0_metric: 'expr', t0_c0_expr: 'dps >= (', action: 'save' });
    expect(res.status).toBe(400);
    const html = await res.text();
    expect(html).toContain('Give the scorecard a name.');
    expect(html).toContain('does not run');
  });

  it('adds a tier and previews without saving anything', async () => {
    const before = scorecards(store).length;
    const form = await templateForm('dungeon-dps');
    const added = await (await srv.post('/scorecard/save', { ...form, action: 'addTier' })).text();
    expect(added).toContain('value="Iron"');
    const preview = await (await srv.post('/scorecard/save', { ...form, action: 'preview' })).text();
    expect(preview).toContain('Your last 3 graded');
    const json = (await (await srv.post('/api/scorecard/preview', form)).json()) as { ok: boolean; preview: { occasions: number } };
    expect(json.preview.occasions).toBe(3);
    const suggest = await (await srv.post('/scorecard/save', { ...form, action: 'suggest' })).text();
    expect(suggest).toContain('Suggested from your history');
    expect(scorecards(store).length).toBe(before);
  });

  it('shows the raid roster with every member the log saw', async () => {
    const form = await templateForm('raid-roster');
    const res = await srv.post('/scorecard/save', { ...form, action: 'save' });
    const id = Number(new URL(res.headers.get('location')!, srv.base).searchParams.get('id'));
    await gradeCard(store, installs, scorecard(store, id)!, queryPool());
    const html = await srv.get(`/scorecard?id=${id}`);
    for (const r of RAIDERS) expect(html).toContain(r.name);
    expect(html).toContain('pet damage is not credited');
    expect(html).toContain('<sup>p</sup>'); // Pell, partial on the second night
    const one = await srv.get(`/scorecard?id=${id}&subject=${encodeURIComponent(RAIDERS[2]!.guid)}`);
    expect(one).toContain('Fenrik');
    // A role set on the People page.
    const role = await srv.post('/people/role', { guid: RAIDERS[3]!.guid, role: 'tank' });
    expect(role.status).toBe(303);
    expect(await srv.get(`/person?guid=${encodeURIComponent(RAIDERS[3]!.guid)}`)).toContain('set by you');
  });

  it('confirms before deleting, and refuses a cross-site post', async () => {
    const id = scorecards(store)[0]!.id;
    expect(await srv.get(`/scorecard/delete?id=${id}`)).toContain('Delete scorecard');
    const forged = await fetch(`${srv.base}/scorecard/delete`, { method: 'POST', body: new URLSearchParams({ id: String(id) }), headers: { origin: 'http://evil.example' }, redirect: 'manual' });
    expect(forged.status).toBe(403);
    expect(scorecard(store, id)).toBeTruthy();
    const res = await srv.post('/scorecard/delete', { id: String(id) });
    expect(res.status).toBe(303);
    expect(scorecard(store, id)).toBeUndefined();
    expect((await fetch(`${srv.base}/scorecard?id=${id}`)).status).toBe(404);
  });
});
