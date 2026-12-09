import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { clearDocuments, evaluateQuery, type QueryFile } from '../src/query/engine';
import { combine, detectKind } from '../src/query/kind';
import { QueryPool } from '../src/query/pool';

const DIR = mkdtempSync(join(tmpdir(), 'portalstone-query-'));

function file(account: string, body: string, mtimeMs: number): QueryFile {
  const dir = join(DIR, account);
  mkdirSync(dir, { recursive: true });
  const path = join(dir, 'BagBrother.lua');
  writeFileSync(path, body);
  return { path, account, mtimeMs, bytes: Buffer.byteLength(body) };
}

const ONE = file(
  'ONE',
  `BrotherBags = { ["forever"] = {
    ["Aldric"] = { ["money"] = 15207900, ["level"] = 60, ["equip"] = { "6713", "6511" } },
    ["Tsk"] = { ["money"] = 98000, ["level"] = "34" },
  } }
  Attune_Data = { ["toons"] = { ["Aldric"] = { ["attuned"] = { ["Onyxia"] = true } } } }`,
  2000,
);
const TWO = file('TWO', 'BrotherBags = { ["forever"] = { ["Morwen"] = { ["money"] = 3104500, ["level"] = 60 } } }', 1000);
const run = (expression: string, extra: Partial<Parameters<typeof evaluateQuery>[0]> = {}) =>
  evaluateQuery({ expression, files: [ONE, TWO], accounts: 'combine', hidden: [], ...extra });

describe('result kinds', () => {
  it('detects each kind and explains the rest', () => {
    expect(detectKind(3)).toMatchObject({ ok: true, kind: 'number' });
    expect(detectKind({ a: 1 })).toMatchObject({ ok: true, kind: 'breakdown' });
    expect(detectKind([{ a: 1 }])).toMatchObject({ ok: true, kind: 'rows' });
    expect(detectKind('x')).toMatchObject({ ok: true, kind: 'text' });
    expect(detectKind(true)).toMatchObject({ ok: true, kind: 'text', value: 'yes' });
    expect(detectKind([1, 2])).toMatchObject({ ok: false, message: expect.stringContaining('$sum') });
    expect(detectKind({ a: 'x', n: 1 })).toMatchObject({ ok: true, kind: 'rows', value: [{ a: 'x', n: 1 }] });
    expect(detectKind({ a: { b: 'x' } })).toMatchObject({ ok: false });
    expect(detectKind(undefined)).toMatchObject({ ok: false });
  });

  it('combines accounts: numbers sum, breakdowns merge, rows concatenate', () => {
    expect(combine([{ account: 'A', mtimeMs: 1, kind: 'number', value: 2 }, { account: 'B', mtimeMs: 2, kind: 'number', value: 3 }])).toEqual({ ok: true, kind: 'number', value: 5 });
    expect(
      combine([{ account: 'A', mtimeMs: 1, kind: 'breakdown', value: { x: 1, y: 2 } }, { account: 'B', mtimeMs: 2, kind: 'breakdown', value: { x: 10 } }]),
    ).toEqual({ ok: true, kind: 'breakdown', value: { x: 11, y: 2 } });
    expect(combine([{ account: 'A', mtimeMs: 1, kind: 'rows', value: [{ n: 1 }] }, { account: 'B', mtimeMs: 2, kind: 'rows', value: [{ n: 2 }] }])).toEqual({
      ok: true,
      kind: 'rows',
      value: [{ n: 1, account: 'A' }, { n: 2, account: 'B' }],
    });
    expect(combine([{ account: 'A', mtimeMs: 1, kind: 'number', value: 1 }, { account: 'B', mtimeMs: 2, kind: 'text', value: 'x' }]).ok).toBe(false);
  });
});

describe('evaluating queries', () => {
  it('sums a number across every account', async () => {
    const res = await run('$sum(BrotherBags.forever.*.money) ~> $gold()');
    expect(res).toMatchObject({ ok: true, kind: 'number', result: 1520.79 + 9.8 + 310.45, accounts: ['ONE', 'TWO'] });
  });

  it('returns a breakdown per character, merged across accounts', async () => {
    const res = await run('$entries(BrotherBags.forever){ key: $gold(value.money) }');
    expect(res).toMatchObject({ ok: true, kind: 'breakdown', result: { Aldric: 1520.79, Tsk: 9.8, Morwen: 310.45 } });
  });

  it('returns rows, tagged with their account when several contribute', async () => {
    const res = await run('$entries(BrotherBags.forever)[$num(value.level) = 60].{"character": key, "gold": $gold(value.money)}');
    expect(res.ok && res.result).toEqual([
      { character: 'Aldric', gold: 1520.79, account: 'ONE' },
      { character: 'Morwen', gold: 310.45, account: 'TWO' },
    ]);
  });

  it('reads only the newest account when asked', async () => {
    const res = await run('$count($keys(BrotherBags.forever))', { accounts: 'newest' });
    expect(res).toMatchObject({ ok: true, result: 2, accounts: ['ONE'] });
  });

  it('turns Lua lists into arrays, and $lua reads by Lua index', async () => {
    expect(await run('BrotherBags.forever.Aldric.equip[0]', { accounts: 'newest' })).toMatchObject({ result: '6713' });
    expect(await run('$lua(BrotherBags.forever.Aldric.equip, 2)', { accounts: 'newest' })).toMatchObject({ result: '6511' });
  });

  it('leaves hidden characters out of $entries and of the result', async () => {
    const res = await run('$entries(BrotherBags.forever){ key: value.money }', { hidden: ['tsk'] });
    expect(res.ok && Object.keys(res.result as object).sort()).toEqual(['Aldric', 'Morwen']);
    const sum = await run('$sum($entries(BrotherBags.forever).value.money)', { hidden: ['Tsk'] });
    expect(sum).toMatchObject({ ok: true, result: 15207900 + 3104500 });
  });

  it('points at the mistake, and suggests the function meant', async () => {
    const res = await run('$entries(BrotherBags.forever)\n  { key: $gld(value.money) }');
    expect(res.ok).toBe(false);
    if (res.ok) return;
    expect(res.error.message).toContain('$gld');
    expect(res.error.message).toContain('Did you mean $gold?');
    const syntax = await run('BrotherBags.forever.(');
    expect(syntax).toMatchObject({ ok: false, error: { line: 1 } });
  });

  it('says what to do with a shape it cannot show', async () => {
    const res = await run('BrotherBags.forever.*.money');
    expect(res).toMatchObject({ ok: false, error: { code: 'shape', message: expect.stringContaining('$sum') } });
    expect(await run('Nope.nothing')).toMatchObject({ ok: false, error: { code: 'shape' } });
  });

  it('refuses $eval, however it is reached', async () => {
    expect(await run('$eval("1+1")')).toMatchObject({ ok: false, error: { code: 'eval' } });
    expect(await run('($e := $eval; $e("1"))')).toMatchObject({ ok: false, error: { code: 'eval' } });
  });

  it('stops endless recursion with the step budget', async () => {
    const res = await run('($f := function($x){ $f($x) }; $f(1))');
    expect(res).toMatchObject({ ok: false, error: { code: 'budget' } });
  });

  it('keeps __proto__ keys as data', async () => {
    const evil = file('EVIL', 'X = { ["__proto__"] = { ["polluted"] = 1 }, ["constructor"] = { ["prototype"] = { ["p"] = 2 } } }', 3000);
    const res = await evaluateQuery({ expression: '$count($keys(X))', files: [evil], accounts: 'newest', hidden: [] });
    expect(res).toMatchObject({ ok: true, result: 2 });
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
    expect(({} as Record<string, unknown>).p).toBeUndefined();
  });

  it('refuses an expression over the size limit', async () => {
    expect(await run(`1 + ${'1 + '.repeat(3000)}1`)).toMatchObject({ ok: false, error: { code: 'too_long' } });
  });
});

describe('the worker pool', () => {
  const pool = new QueryPool();
  afterAll(() => pool.close());

  it('runs queries in a worker thread', async () => {
    clearDocuments();
    const res = await pool.run({ expression: '$sum(BrotherBags.forever.*.level.$num($))', files: [ONE, TWO], accounts: 'combine', hidden: [] }, { timeoutMs: 20_000 });
    expect(res).toMatchObject({ ok: true, result: 60 + 34 + 60 });
  }, 30_000);

  it('kills a query that runs past its time limit, and the next one still works', async () => {
    // A long loop that stays inside the step budget but not inside 300 ms.
    const slow = await pool.run(
      { expression: '$count([1..2000000].($ * 2))', files: [ONE], accounts: 'newest', hidden: [], budget: { steps: 1e12, depth: 1e6 } },
      { timeoutMs: 300 },
    );
    expect(slow).toMatchObject({ ok: false, error: { code: 'timeout' } });
    expect(pool.restarts).toBeGreaterThanOrEqual(1);
    const next = await pool.run({ expression: '1 + 1', files: [ONE], accounts: 'newest', hidden: [] }, { timeoutMs: 20_000 });
    expect(next).toMatchObject({ ok: true, result: 2 });
  }, 40_000);
});
