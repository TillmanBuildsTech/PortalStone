/** Scorecards end to end below the UI: occasions from scanned logs, grading, re-grading, series. */
import { afterAll, describe, expect, it } from 'vitest';
import { queryPool } from '../src/query/pool';
import { latestBySeries, listSeries, seriesSamples } from '../src/series';
import { results, saveScorecard, scorecard, setMemberRole, type Draft } from '../src/scorecards/db';
import { draftCard, gradeCard, previewCard, suggestThresholds, twoSig } from '../src/scorecards/evaluate';
import { buildOccasions } from '../src/scorecards/occasions';
import { tiersFor, type Tier } from '../src/scorecards/model';
import { dungeonLog, fixtureStore, RAIDERS } from './scorecard-fixture';

const tier = (position: number, name: string, checks: string[], role: Tier['role'] = null): Tier => ({
  position,
  name,
  color: ['gold', 'silver', 'bronze'][position] ?? 'iron',
  role,
  match: 'all',
  checks: checks.map((expr) => ({ expr })),
});

const runCard = (tiers: Tier[], extra: Partial<Draft> = {}): Draft => ({
  name: 'Dungeon DPS',
  scope: 'run',
  subjects: 'self:*',
  grain: 'run',
  zones: [],
  inputs: {},
  tiers,
  ...extra,
});

afterAll(async () => {
  await queryPool().close();
});

describe('occasions', () => {
  it('builds one document per dungeon run with the numbers checks read', async () => {
    const { store, installs } = await fixtureStore({ dungeons: 3, raids: 0 });
    const card = draftCard(runCard([tier(0, 'Gold', ['dps >= 1'])]));
    const occ = buildOccasions(store, installs, card);
    expect(occ).toHaveLength(3);
    const [first, second, third] = occ;
    expect(first!.doc.occasion).toMatchObject({ kind: 'run', zone: 'Stratholme' });
    expect(second!.doc.deaths).toBe(1);
    expect(first!.doc.deaths).toBe(0);
    expect(third!.doc.interrupts).toBe(2);
    expect(third!.doc.dpsActive as number).toBeGreaterThan(first!.doc.dpsActive as number);
    // The first run has no history to compare its time with; later ones do.
    expect(first!.doc.timeVsAvg).toBeNull();
    expect(typeof second!.doc.timeVsAvg).toBe('number');
    expect(first!.key).toMatch(/^run:/);
    store.close();
  });

  it('builds a document per raid member per night, with roles and the group', async () => {
    const { store, installs } = await fixtureStore({ dungeons: 0, raids: 2 });
    const card = draftCard({ ...runCard([tier(0, 'Gold', ['deaths = 0'])]), scope: 'raid', grain: 'night', subjects: 'members' });
    const occ = buildOccasions(store, installs, card);
    const nights = new Set(occ.map((o) => o.key));
    expect(nights.size).toBe(2);
    const first = occ.filter((o) => o.key === [...nights][0]);
    expect(first.map((o) => o.subjectName).sort()).toEqual(['Corra', 'Fenrik', 'Nessa', 'Orrin', 'Pell', 'Slouch']);
    const byName = new Map(first.map((o) => [o.subjectName, o]));
    expect(byName.get('Slouch')!.you).toBe(true);
    expect(byName.get('Orrin')!.role).toBe('tank');
    expect(byName.get('Orrin')!.roleSource).toContain('Shield Slam');
    expect(byName.get('Nessa')!.role).toBe('healing');
    expect(byName.get('Corra')!.doc.deaths).toBe(1);
    expect((byName.get('Fenrik')!.doc.vsGroupPct as number) > 100).toBe(true);
    expect(byName.get('Fenrik')!.doc.group).toMatchObject({ size: 6 });
    // Pell left early on the second night: graded, but marked partial.
    const kael = occ.filter((o) => o.subjectName === 'Pell');
    expect(kael.map((o) => o.partial)).toEqual([false, true]);
    store.close();
  });

  it('leaves out a hidden character', async () => {
    const { store, installs } = await fixtureStore({ dungeons: 2, raids: 0 });
    const card = draftCard(runCard([tier(0, 'Gold', ['dps >= 1'])]));
    const key = buildOccasions(store, installs, card)[0]!.subject;
    store.hideCharacter(key, 'Slouch');
    expect(buildOccasions(store, installs, card)).toHaveLength(0);
    store.close();
  });
});

describe('grading', () => {
  it('earns the best tier whose checks all pass, and says what the next tier missed', async () => {
    const { store, installs } = await fixtureStore({ dungeons: 4, raids: 0 });
    const id = saveScorecard(store, runCard([tier(0, 'Gold', ['dpsActive >= 260', 'deaths = 0']), tier(1, 'Silver', ['dpsActive >= 240']), tier(2, 'Bronze', ['deaths <= 5'])]));
    const card = scorecard(store, id)!;
    expect(await gradeCard(store, installs, card, queryPool(), { full: true })).toBe(4);
    const rows = results(store, card);
    expect(rows).toHaveLength(4);
    const names = rows.map((r) => tiersFor(card, r.role).find((t) => t.position === r.tier)?.name ?? null).reverse();
    // DPS while engaged rises run to run (200, 208, 250, 269); run 1 has a death.
    expect(names).toEqual(['Bronze', 'Bronze', 'Silver', 'Gold']);
    const gold = rows[0]!.checks.filter((c) => c.tier === 0);
    expect(gold.map((c) => c.pass)).toEqual([true, true]);
    expect(typeof gold[0]!.value).toBe('number');
    store.close();
  });

  it('grades only what is new, then everything again when the rules change', async () => {
    const { store, installs, write, rescan } = await fixtureStore({ dungeons: 2, raids: 0 });
    const id = saveScorecard(store, runCard([tier(0, 'Gold', ['deaths = 0'])]));
    let card = scorecard(store, id)!;
    await gradeCard(store, installs, card, queryPool());
    expect(results(store, card)).toHaveLength(2);
    write('WoWCombatLog-d9.txt', dungeonLog(9));
    await rescan();
    // Incremental: the newest graded run again, plus the new one.
    expect(await gradeCard(store, installs, card, queryPool())).toBe(2);
    expect(results(store, card)).toHaveLength(3);
    // New rules: the old grades go, and the whole history is graded under the new ones.
    saveScorecard(store, runCard([tier(0, 'Gold', ['deaths = 0', 'dpsActive >= 1'])]), id);
    card = scorecard(store, id)!;
    expect(results(store, card)).toHaveLength(0);
    expect(await gradeCard(store, installs, card, queryPool(), { full: true })).toBe(3);
    store.close();
  });

  it('reads earlier grades as recent, in order', async () => {
    const { store, installs } = await fixtureStore({ dungeons: 4, raids: 0 });
    const id = saveScorecard(store, runCard([tier(0, 'Streak', ['$count(recent[[0..1]][tier = "Streak"]) = 2']), tier(1, 'Clean', ['deaths = 0'])]));
    const card = scorecard(store, id)!;
    await gradeCard(store, installs, card, queryPool(), { full: true });
    const names = results(store, card)
      .reverse()
      .map((r) => tiersFor(card, r.role).find((t) => t.position === r.tier)?.name ?? null);
    // run 0 clean, run 1 died, run 2 clean, run 3 clean: never two Streaks before it.
    expect(names).toEqual(['Clean', null, 'Clean', 'Clean']);
    store.close();
  });

  it('a check that cannot run fails alone; missing data is no data, not a pass', async () => {
    const { store, installs } = await fixtureStore({ dungeons: 1, raids: 0 });
    const card = draftCard(runCard([tier(0, 'Gold', ['$eval("1") = 1', 'inputs.gold.delta >= 1', 'deaths = 0'])]));
    const p = await previewCard(store, installs, card, queryPool());
    expect(p.occasions).toBe(1);
    expect(p.errors).toHaveLength(1);
    const checks = p.latest!.checks;
    expect(checks[0]!.pass).toBe(false);
    expect(checks[1]).toMatchObject({ pass: false, error: 'no data' });
    expect(checks[2]!.pass).toBe(true);
    expect(p.latest!.tier).toBeNull();
    store.close();
  });

  it('grades raid members against the tiers of their role; a role set by hand wins', async () => {
    const { store, installs } = await fixtureStore({ dungeons: 0, raids: 1 });
    const id = saveScorecard(store, {
      ...runCard([tier(0, 'Gold', ['deaths = 0'], 'damage'), tier(0, 'Gold', ['healingDone >= 1'], 'healing'), tier(0, 'Gold', ['deaths <= 1'], 'tank')]),
      scope: 'raid',
      grain: 'night',
      subjects: 'members',
    });
    let card = scorecard(store, id)!;
    await gradeCard(store, installs, card, queryPool(), { full: true });
    const by = (name: string) => results(store, card).find((r) => r.subjectName === name)!;
    expect(by('Nessa').role).toBe('healing');
    expect(by('Nessa').tier).toBe(0);
    expect(by('Corra').tier).toBeNull(); // died
    setMemberRole(store, RAIDERS[3]!.guid, 'tank');
    card = scorecard(store, id)!;
    await gradeCard(store, installs, card, queryPool(), { full: true });
    expect(by('Corra').role).toBe('tank');
    expect(by('Corra').tier).toBe(0);
    store.close();
  });
});

describe('suggestions and series', () => {
  it('suggests thresholds from history without saving', async () => {
    const { store, installs } = await fixtureStore({ dungeons: 4, raids: 0 });
    const card = draftCard(runCard([tier(0, 'Gold', ['dpsActive >= 99999']), tier(1, 'Silver', ['dpsActive >= 99999'])]));
    const s = suggestThresholds(store, installs, card);
    expect(s.changes).toHaveLength(2);
    expect(s.changes[0]!.to).toBeGreaterThanOrEqual(s.changes[1]!.to);
    expect(twoSig(486)).toBe(490);
    expect(twoSig(0.0347)).toBe(0.035);
    store.close();
  });

  it('publishes each subject as a series of tier ranks', async () => {
    const { store, installs } = await fixtureStore({ dungeons: 3, raids: 0 });
    const id = saveScorecard(store, runCard([tier(0, 'Gold', ['interrupts >= 2']), tier(1, 'Silver', ['interrupts >= 1'])]));
    await gradeCard(store, installs, scorecard(store, id)!, queryPool(), { full: true });
    const series = listSeries(store, installs).filter((s) => s.source === 'scorecard');
    expect(series).toHaveLength(1);
    const sid = series[0]!.id;
    expect(seriesSamples(store, sid).map((p) => p.value)).toEqual([0, 1, 2]);
    expect(latestBySeries(store, [sid]).get(sid)?.value).toBe(2);
    store.close();
  });
});
