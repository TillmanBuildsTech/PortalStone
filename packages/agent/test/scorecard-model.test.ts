/** The rules every part of scorecards agrees on: checks, splitting, hashing, validation, the form. */
import { afterAll, describe, expect, it } from 'vitest';
import { evaluateDocs } from '../src/query/engine';
import { queryPool } from '../src/query/pool';
import { applyAction, cleaned, draftFromForm, parseAction } from '../src/scorecards/form';
import { checkLabel, checkTarget, configHash, parseSimple, simpleExpr, splitAnd, tiersFor, validate, valueExpr } from '../src/scorecards/model';
import { runChecks } from '../src/scorecards/evaluate';
import { templates } from '../src/scorecards/templates';
import { Store } from '../src/store';

afterAll(async () => {
  await queryPool().close();
});

describe('checks in the worker', () => {
  it('passes only on exactly true, shows the compared value, and calls undefined no data', async () => {
    const res = await evaluateDocs({
      kind: 'docs',
      checks: ['dps >= 450', 'dps', 'missing >= 1', '$between(overhealPct, 0, 30)', '$median([1,5,9]) = 5'],
      values: ['dps', null, 'missing', 'overhealPct', null],
      docs: [{ dps: 486.25, overhealPct: 31 }],
    });
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    const [a, b, c, d, e] = res.results[0]!;
    expect(a).toEqual({ pass: true, value: 486.25 });
    expect(b!.pass).toBe(false); // a number is not true
    expect(c).toMatchObject({ pass: false, error: 'no data' });
    expect(d).toEqual({ pass: false, value: 31 });
    expect(e!.pass).toBe(true);
  });

  it('a runaway check fails alone, and $eval is refused', async () => {
    const out = await runChecks(queryPool(), ['($f := function($n){ $f($n + 1) }; $f(0)) = 1', 'deaths = 0', '$eval("1") = 1'], [{ deaths: 0 }, { deaths: 2 }], { background: false });
    expect(out).toHaveLength(2);
    expect(out[0]![0]!.pass).toBe(false);
    expect(out[0]![0]!.error).toBeTruthy();
    expect(out[0]![1]!.pass).toBe(true);
    expect(out[1]![1]!.pass).toBe(false);
    expect(out[0]![2]!.error).toBeTruthy();
  });
});

describe('the model', () => {
  it('reads simple checks both ways and words them', () => {
    expect(parseSimple('dpsActive >= 450')).toEqual({ metric: 'dpsActive', op: '>=', value: 450 });
    expect(parseSimple('$between(overhealPct, 0, 30)')).toEqual({ metric: 'overhealPct', op: 'between', value: 0, value2: 30 });
    expect(parseSimple('dps >= group.medianDps * 1.1')).toBeNull();
    expect(simpleExpr({ metric: 'deaths', op: '=', value: 0 })).toBe('deaths = 0');
    expect(checkLabel('dpsActive >= 450')).toBe('DPS while engaged at least 450');
    expect(checkTarget('timeVsAvg <= 100')).toBe('≤ 100%');
    expect(valueExpr('dps >= group.medianDps * 1.1')).toBe('dps');
  });

  it('splits top-level ands into rows, leaving nested ones whole', () => {
    expect(splitAnd('dps >= 450 and deaths = 0')).toEqual(['dps >= 450', 'deaths = 0']);
    expect(splitAnd('a = 1 and b = 2 and c = 3')).toEqual(['a = 1', 'b = 2', 'c = 3']);
    expect(splitAnd('(a = 1 or b = 2) and c = 3')).toEqual(['a = 1 or b = 2', 'c = 3']);
    expect(splitAnd('name = "x and y"')).toEqual(['name = "x and y"']);
  });

  it('hashes the rules, not the name', () => {
    const base = { scope: 'run' as const, subjects: 'self:*', grain: 'run' as const, zones: [], inputs: {}, tiers: [{ position: 0, name: 'Gold', color: 'gold', role: null, match: 'all' as const, checks: [{ expr: 'dps >= 1' }] }] };
    const h = configHash(base);
    expect(configHash({ ...base })).toBe(h);
    expect(configHash({ ...base, tiers: [{ ...base.tiers[0]!, checks: [{ expr: 'dps >= 2' }] }] })).not.toBe(h);
  });

  it('validates tiers per role', () => {
    const t = (name: string, role: 'damage' | null = null) => ({ position: 0, name, color: 'gold', role, match: 'all' as const, checks: [{ expr: 'dps >= 1' }] });
    const ok = { name: 'X', scope: 'raid' as const, subjects: 'members', grain: 'night' as const, inputs: {}, tiers: [t('Gold'), t('Gold', 'damage')] };
    expect(validate(ok)).toEqual([]);
    expect(validate({ ...ok, tiers: [t('Gold'), t('gold')] })).toContain('Tier names must differ.');
    expect(validate({ ...ok, scope: 'run', grain: 'run' })).toContain('Every raid member can only be graded on a raid scorecard.');
    expect(validate({ ...ok, tiers: Array.from({ length: 6 }, (_, i) => t(`T${i}`)) })).toContain('At most 5 tiers.');
    expect(validate({ ...ok, inputs: { 'Bad-Name': 'tracked:1' } })[0]).toContain('Bad-Name');
    const card = { tiers: [{ ...t('Gold'), position: 0 }, { ...t('Silver'), position: 1 }, { ...t('Gold', 'damage') }] };
    expect(tiersFor(card, 'damage').map((x) => x.name)).toEqual(['Gold']);
    expect(tiersFor(card, 'healing').map((x) => x.name)).toEqual(['Gold', 'Silver']);
  });
});

describe('the editor form', () => {
  const form = new URLSearchParams({
    name: 'Dungeon DPS',
    scope: 'run',
    subjects: 'self:*',
    grain: 'run',
    zones: 'Stratholme, Scholomance',
    t0_name: 'Gold',
    t0_color: 'gold',
    t0_match: 'all',
    t0_c0_metric: 'dpsActive',
    t0_c0_op: '>=',
    t0_c0_v: '450',
    t0_c1_metric: 'expr',
    t0_c1_expr: 'deaths = 0 and interrupts >= 1',
    t0_c2_metric: 'overhealPct',
    t0_c2_op: 'between',
    t0_c2_v: '0',
    t0_c2_v2: '30',
    t1_name: 'Silver',
    t1_color: 'silver',
    t1_c0_metric: 'dpsActive',
    t1_c0_op: '>=',
    t1_c0_v: '',
  });

  it('reads a draft from the fields', () => {
    const d = draftFromForm(form);
    expect(d.zones).toEqual(['Stratholme', 'Scholomance']);
    expect(d.tiers[0]!.checks.map((c) => c.expr)).toEqual(['dpsActive >= 450', 'deaths = 0 and interrupts >= 1', '$between(overhealPct, 0, 30)']);
    expect(d.tiers[1]!.checks).toEqual([{ expr: '' }]);
    expect(cleaned(d).tiers[1]!.checks).toEqual([]);
  });

  it('applies the editing buttons', () => {
    const d = draftFromForm(form);
    expect(parseAction('removeCheck:0:1')).toEqual({ kind: 'removeCheck', tier: 0, check: 1 });
    expect(applyAction(d, parseAction('removeCheck:0:1')).tiers[0]!.checks).toHaveLength(2);
    const added = applyAction(d, parseAction('addTier'));
    expect(added.tiers.map((t) => t.name)).toEqual(['Gold', 'Silver', 'Bronze']);
    expect(added.tiers.map((t) => t.position)).toEqual([0, 1, 2]);
    expect(applyAction(d, parseAction('removeTier:0')).tiers.map((t) => [t.name, t.position])).toEqual([['Silver', 0]]);
    expect(Object.keys(applyAction(d, parseAction('addInput')).inputs)).toEqual(['data1']);
  });
});

describe('templates', () => {
  it('every template is valid and its checks run on a sample document', async () => {
    const store = new Store(':memory:');
    const list = templates(store, []);
    expect(list.map((t) => t.key)).toEqual(['dungeon-dps', 'clean-raid-night', 'raid-roster', 'healer-efficiency', 'weekly-gold']);
    expect(list.find((t) => t.key === 'weekly-gold')!.unavailable).toBeTruthy();
    const doc = { dps: 400, dpsActive: 480, hpsActive: 300, deaths: 0, wipes: 0, timeVsAvg: 90, vsGroupPct: 112, overhealPct: 20, activePct: 95, inputs: { gold: { delta: 4000000 } } };
    for (const t of list) {
      expect(validate(t.draft), t.key).toEqual([]);
      const exprs = t.draft.tiers.flatMap((x) => x.checks.map((c) => c.expr));
      const out = await runChecks(queryPool(), exprs, [doc], { background: false });
      expect(out[0]!.every((o) => !o.error), t.key).toBe(true);
    }
    store.close();
  });
});
