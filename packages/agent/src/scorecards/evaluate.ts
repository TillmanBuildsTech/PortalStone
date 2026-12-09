/**
 * Grading: run every occasion's document through its tiers, best first, in the query worker.
 *
 * The worker is the same sandbox queries use (step and depth budgets, `$eval` refused, a timeout),
 * so a hostile check fails only itself. Grading runs at background priority, behind anything the
 * user is waiting on.
 */
import type { InstallInfo } from '../discover';
import type { CheckOutcome, DocsResponse } from '../query/engine';
import { DOCS_LIMITS } from '../query/engine';
import type { QueryPool } from '../query/pool';
import type { Store } from '../store';
import { latestGradedMs, pruneResults, results, scorecards, writeResults, type CheckResult, type ResultRow } from './db';
import { configHash, parseSimple, splitAnd, tiersFor, valueExpr, type Role, type Scorecard, type Tier } from './model';
import { buildOccasions, type Occasion } from './occasions';

/** Documents per worker request. */
export const BATCH = 200;
/** How many earlier grades `recent` holds. */
export const RECENT = 10;

/* ------------------------------------------------------------------------------------------------
 * Running checks in the worker.
 * ---------------------------------------------------------------------------------------------- */

interface RunOpts {
  background: boolean;
}

/**
 * Compile errors per check index, without grading anything (an empty document list compiles every
 * check and stops).
 */
export async function compileErrors(pool: QueryPool, exprs: string[]): Promise<Map<number, string>> {
  const bad = new Map<number, string>();
  let left = exprs.map((e, i) => ({ e, i }));
  // Each failed request names the first bad check; drop it and try the rest, a bounded number of times.
  for (let guard = 0; guard <= exprs.length && left.length; guard++) {
    const res = await pool.runDocs({ checks: left.map((x) => x.e), docs: [] }, { background: false });
    if (res.ok) break;
    const at = res.error.check;
    if (at === undefined || !left[at]) {
      for (const x of left) bad.set(x.i, res.error.message);
      break;
    }
    bad.set(left[at]!.i, res.error.message);
    left = left.filter((_, j) => j !== at);
  }
  return bad;
}

const failAll = (n: number, error: string): CheckOutcome[] => Array.from({ length: n }, () => ({ pass: false, value: null, error }));

/**
 * Every check against every document: docs x checks. Splits the work to fit the worker's limits,
 * and when a batch times out, splits it until the slow document (then the slow check) is alone.
 */
export async function runChecks(pool: QueryPool, checks: string[], docs: unknown[], opts: RunOpts): Promise<CheckOutcome[][]> {
  if (checks.length === 0) return docs.map(() => []);
  const out: CheckOutcome[][] = docs.map(() => []);
  const values = checks.map((c) => valueExpr(c));
  for (let c0 = 0; c0 < checks.length; c0 += DOCS_LIMITS.checks) {
    const cs = checks.slice(c0, c0 + DOCS_LIMITS.checks);
    const vs = values.slice(c0, c0 + DOCS_LIMITS.checks);
    for (let d0 = 0; d0 < docs.length; d0 += BATCH) {
      const part = await runPart(pool, cs, vs, docs.slice(d0, d0 + BATCH), opts);
      part.forEach((row, j) => out[d0 + j]!.push(...row));
    }
  }
  return out;
}

async function runPart(pool: QueryPool, checks: string[], values: (string | null)[], docs: unknown[], opts: RunOpts): Promise<CheckOutcome[][]> {
  if (docs.length === 0) return [];
  const res: DocsResponse = await pool.runDocs({ checks, values, docs }, { background: opts.background });
  if (res.ok) return res.results;
  if (res.error.check !== undefined) {
    // One check does not compile: it fails with its reason everywhere, the rest still grade.
    const at = res.error.check;
    const rest = await runPart(
      pool,
      checks.filter((_, i) => i !== at),
      values.filter((_, i) => i !== at),
      docs,
      opts,
    );
    return rest.map((row) => [...row.slice(0, at), { pass: false, value: null, error: res.error.message }, ...row.slice(at)]);
  }
  if (res.error.code === 'timeout' || res.error.code === 'crashed') {
    if (docs.length > 1) {
      const mid = docs.length >> 1;
      return [...(await runPart(pool, checks, values, docs.slice(0, mid), opts)), ...(await runPart(pool, checks, values, docs.slice(mid), opts))];
    }
    if (checks.length > 1) {
      const row: CheckOutcome[] = [];
      for (let i = 0; i < checks.length; i++) row.push(...((await runPart(pool, [checks[i]!], [values[i] ?? null], docs, opts))[0] ?? failAll(1, res.error.message)));
      return [row];
    }
  }
  return docs.map(() => failAll(checks.length, res.error.message));
}

/* ------------------------------------------------------------------------------------------------
 * Tiers.
 * ---------------------------------------------------------------------------------------------- */

/** The rows a tier shows: an `all` tier's checks split on top-level `and`. */
export function tierRows(t: Tier): string[] {
  return t.match === 'all' ? t.checks.flatMap((c) => splitAnd(c.expr)) : t.checks.map((c) => c.expr.trim());
}

interface Plan {
  tiers: Tier[];
  /** every row of every tier, in tier order */
  rows: { tier: number; expr: string }[];
}

function planFor(card: Pick<Scorecard, 'tiers'>, role: Role | null): Plan {
  const tiers = tiersFor(card, role);
  return { tiers, rows: tiers.flatMap((t) => tierRows(t).map((expr) => ({ tier: t.position, expr }))) };
}

/** The tier earned (its position), best first; null for none. */
export function pickTier(plan: Plan, outcomes: CheckOutcome[]): number | null {
  for (const t of plan.tiers) {
    const mine = plan.rows.map((r, i) => ({ r, o: outcomes[i] })).filter((x) => x.r.tier === t.position);
    if (mine.length === 0) continue;
    const ok = t.match === 'any' ? mine.some((x) => x.o?.pass) : mine.every((x) => x.o?.pass);
    if (ok) return t.position;
  }
  return null;
}

/** Does any check read `recent` (so occasions must be graded in order)? */
function readsRecent(card: Pick<Scorecard, 'tiers'>): boolean {
  return card.tiers.some((t) => t.checks.some((c) => /\brecent\b/.test(c.expr)));
}

/** A grade's numbers as `recent` shows them: the document without its lists. */
function recentEntry(tierName: string | null, doc: Record<string, unknown> | null): Record<string, unknown> {
  const out: Record<string, unknown> = { tier: tierName };
  for (const [k, v] of Object.entries(doc ?? {})) if (k !== 'recent' && k !== 'encounters' && k !== 'inputs' && k !== 'link') out[k] = v;
  return out;
}

function tierName(card: Pick<Scorecard, 'tiers'>, role: Role | null, position: number | null): string | null {
  if (position === null) return null;
  return tiersFor(card, role).find((t) => t.position === position)?.name ?? null;
}

/**
 * Grade occasions, oldest first. `history` holds each subject's earlier grades (newest first) and is
 * updated as grades come in, so `recent` is right even during a full re-grade.
 */
async function gradeOccasions(
  pool: QueryPool,
  card: Pick<Scorecard, 'tiers'>,
  occasions: Occasion[],
  history: Map<string, Record<string, unknown>[]>,
  opts: RunOpts,
): Promise<ResultRow[]> {
  const ordered = readsRecent(card);
  // Waves: with `recent`, each subject's occasions go one wave at a time; without, all at once.
  const waves: Occasion[][] = [];
  if (!ordered) waves.push(occasions);
  else {
    const seen = new Map<string, number>();
    for (const o of occasions) {
      const n = seen.get(o.subject) ?? 0;
      seen.set(o.subject, n + 1);
      (waves[n] ??= []).push(o);
    }
  }
  const out: ResultRow[] = [];
  for (const wave of waves) {
    // Docs that share a tier set go to the worker together.
    const groups = new Map<string, { plan: Plan; items: Occasion[] }>();
    for (const o of wave) {
      const plan = planFor(card, o.role);
      const k = plan.tiers.map((t) => `${t.role ?? '*'}:${t.position}`).join(',');
      const g = groups.get(k) ?? { plan, items: [] };
      g.items.push(o);
      groups.set(k, g);
    }
    for (const { plan, items } of groups.values()) {
      const docs = items.map((o) => ({ ...o.doc, recent: (history.get(o.subject) ?? []).slice(0, RECENT) }));
      const outcomes = await runChecks(
        pool,
        plan.rows.map((r) => r.expr),
        docs,
        opts,
      );
      items.forEach((o, i) => {
        const row = outcomes[i] ?? [];
        const tier = pickTier(plan, row);
        const checks: CheckResult[] = plan.rows.map((r, j) => {
          const oc = row[j] ?? { pass: false, value: null, error: 'no data' };
          return { tier: r.tier, expr: r.expr, pass: oc.pass, value: oc.value, ...(oc.error ? { error: oc.error } : {}) };
        });
        out.push({ subject: o.subject, subjectName: o.subjectName, occasion: o.key, tsMs: o.tsMs, tier, role: o.role, checks, doc: { ...o.doc, link: o.link }, partial: o.partial });
        history.set(o.subject, [recentEntry(tierName(card, o.role, tier), o.doc), ...(history.get(o.subject) ?? [])].slice(0, RECENT));
      });
    }
  }
  return out.sort((a, b) => a.tsMs - b.tsMs || a.occasion.localeCompare(b.occasion));
}

/* ------------------------------------------------------------------------------------------------
 * Grading saved cards.
 * ---------------------------------------------------------------------------------------------- */

const running = new Map<number, Promise<number>>();

/** Is this card being graded right now? */
export function isGrading(id: number): boolean {
  return running.has(id);
}

/**
 * Grade a saved card: everything when `full` (or nothing is graded under the current rules yet),
 * otherwise from the newest graded occasion on (it may have grown). Returns how many grades were
 * written. Calls for one card run one after another.
 */
export function gradeCard(store: Store, installs: InstallInfo[], card: Scorecard, pool: QueryPool, opts: { full?: boolean } = {}): Promise<number> {
  const prev = running.get(card.id) ?? Promise.resolve(0);
  const job = prev
    .catch(() => 0)
    .then(() => gradeNow(store, installs, card, pool, opts))
    .finally(() => {
      if (running.get(card.id) === job) running.delete(card.id);
    });
  running.set(card.id, job);
  return job;
}

async function gradeNow(store: Store, installs: InstallInfo[], card: Scorecard, pool: QueryPool, opts: { full?: boolean }): Promise<number> {
  if (!card.enabled) return 0;
  const since = opts.full ? null : latestGradedMs(store, card);
  const occasions = buildOccasions(store, installs, card, { sinceMs: since });
  // Earlier grades, for `recent`: each subject's newest before the first occasion graded now.
  const history = new Map<string, Record<string, unknown>[]>();
  if (since !== null) {
    const from = occasions[0]?.tsMs ?? since;
    for (const r of results(store, card, { limit: 5000 })) {
      if (r.tsMs >= from) continue;
      const list = history.get(r.subject) ?? [];
      if (list.length < RECENT) list.push(recentEntry(tierName(card, r.role, r.tier), r.doc));
      history.set(r.subject, list);
    }
  }
  const rows = await gradeOccasions(pool, card, occasions, history, { background: true });
  writeResults(store, card, rows);
  pruneResults(store, card, since ?? 0, new Set(rows.map((r) => `${r.subject}\u0000${r.occasion}`)));
  return rows.length;
}

/** Grade every enabled card for what is new. */
export async function gradeAll(store: Store, installs: InstallInfo[], pool: QueryPool): Promise<number> {
  let n = 0;
  for (const card of scorecards(store)) {
    if (!card.enabled) continue;
    try {
      n += await gradeCard(store, installs, card, pool);
    } catch (err) {
      console.warn(`scorecard ${card.id}: ${(err as Error).message}`);
    }
  }
  return n;
}

/* ------------------------------------------------------------------------------------------------
 * Preview and suggestions, for the editor. Neither writes anything.
 * ---------------------------------------------------------------------------------------------- */

export interface Preview {
  occasions: number;
  /** tier name -> how many occasions earned it; `null` key is "no tier" */
  counts: { name: string | null; color: string | null; n: number }[];
  /** each check row, with how often it passed */
  checks: { tier: number; tierName: string; role: Role | null; expr: string; passed: number; total: number; noData: number }[];
  latest: { subjectName: string; tier: string | null; checks: { expr: string; pass: boolean; value: CheckResult['value']; error?: string }[] } | null;
  errors: { tier: string; expr: string; message: string }[];
}

/** A draft as a card, for preview and suggest (it has no id or saved time). */
export function draftCard(d: Omit<Scorecard, 'id' | 'configHash' | 'enabled' | 'createdMs' | 'updatedMs' | 'template'> & { template?: string | null }): Scorecard {
  return { ...d, id: 0, template: d.template ?? null, enabled: true, createdMs: 0, updatedMs: 0, configHash: configHash(d) };
}

/** The newest `n` occasions (for members: of the newest `n` occasion keys, capped). */
function newest(occasions: Occasion[], n: number): Occasion[] {
  const keys = [...new Set(occasions.map((o) => o.key))].slice(-n);
  const want = new Set(keys);
  return occasions.filter((o) => want.has(o.key)).slice(-DOCS_LIMITS.docs);
}

export async function previewCard(store: Store, installs: InstallInfo[], card: Scorecard, pool: QueryPool, n = 30): Promise<Preview> {
  const exprs = card.tiers.flatMap((t) => tierRows(t).map((expr) => ({ t, expr })));
  const bad = await compileErrors(
    pool,
    exprs.map((x) => x.expr),
  );
  const errors = [...bad].map(([i, message]) => ({ tier: exprs[i]!.t.name, expr: exprs[i]!.expr, message }));
  const occasions = newest(buildOccasions(store, installs, card), n);
  const rows = await gradeOccasions(pool, card, occasions, new Map(), { background: false });
  const counts = new Map<string, { name: string | null; color: string | null; n: number }>();
  for (const t of card.tiers) if (!counts.has(t.name)) counts.set(t.name, { name: t.name, color: t.color, n: 0 });
  counts.set('\u0000', { name: null, color: null, n: 0 });
  const checks = new Map<string, Preview['checks'][number]>();
  for (const r of rows) {
    const name = tierName(card, r.role, r.tier);
    counts.get(name ?? '\u0000')!.n++;
    for (const c of r.checks) {
      const t = tiersFor(card, r.role).find((x) => x.position === c.tier);
      const k = `${t?.role ?? '*'}\u0000${c.tier}\u0000${c.expr}`;
      const e = checks.get(k) ?? { tier: c.tier, tierName: t?.name ?? '', role: t?.role ?? null, expr: c.expr, passed: 0, total: 0, noData: 0 };
      e.total++;
      if (c.pass) e.passed++;
      if (c.error) e.noData++;
      checks.set(k, e);
    }
  }
  const last = rows.at(-1) ?? null;
  return {
    occasions: rows.length,
    counts: [...counts.values()],
    checks: [...checks.values()],
    latest: last
      ? {
          subjectName: last.subjectName,
          tier: tierName(card, last.role, last.tier),
          checks: last.checks.map((c) => ({ expr: c.expr, pass: c.pass, value: c.value, ...(c.error ? { error: c.error } : {}) })),
        }
      : null,
    errors,
  };
}

function get(doc: Record<string, unknown>, path: string): unknown {
  let cur: unknown = doc;
  for (const part of path.split('.')) {
    if (cur === null || typeof cur !== 'object') return undefined;
    cur = (cur as Record<string, unknown>)[part];
  }
  return cur;
}

/** Nearest-rank percentile of sorted numbers, p 0-100. */
function pct(sorted: number[], p: number): number {
  const i = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return sorted[i]!;
}

/** Two significant figures: 486 -> 490, 0.0347 -> 0.035. */
export function twoSig(n: number): number {
  if (n === 0 || !Number.isFinite(n)) return 0;
  const mag = Math.floor(Math.log10(Math.abs(n))) - 1;
  const f = 10 ** mag;
  return Number((Math.round(n / f) * f).toPrecision(2));
}

export interface Suggestion {
  tier: string;
  role: Role | null;
  metric: string;
  from: number;
  to: number;
}

/**
 * Thresholds from the subject's own history (last 60 occasions): for an "at least" check the best
 * tier gets p90 and the last gets p50, spread evenly between; "at most" mirrors it (p10 to p50).
 * Returns the card with new values and what changed. Equals and between checks are left alone.
 */
export function suggestThresholds(store: Store, installs: InstallInfo[], card: Scorecard): { card: Scorecard; changes: Suggestion[]; occasions: number } {
  const occasions = buildOccasions(store, installs, card).slice(-60 * 40);
  const changes: Suggestion[] = [];
  const roles = [...new Set(card.tiers.map((t) => t.role))];
  const tiers = card.tiers.map((t) => ({ ...t, checks: t.checks.map((c) => ({ ...c })) }));
  let used = 0;
  for (const role of roles) {
    const docs = occasions
      .filter((o) => (role === null ? true : o.role === role))
      .slice(-60)
      .map((o) => o.doc);
    used = Math.max(used, docs.length);
    if (docs.length === 0) continue;
    const mine = tiers.filter((t) => t.role === role).sort((a, b) => a.position - b.position);
    const k = mine.length;
    mine.forEach((t, rank) => {
      // rank 0 (best) -> 90, last -> 50; a single tier -> 75.
      const hi = k === 1 ? 75 : 90 - (40 * rank) / (k - 1);
      for (const c of t.checks) {
        const s = parseSimple(c.expr);
        if (!s || (s.op !== '>=' && s.op !== '<=')) continue;
        const vals = docs
          .map((d) => get(d, s.metric))
          .filter((v): v is number => typeof v === 'number' && Number.isFinite(v))
          .sort((a, b) => a - b);
        if (vals.length < 3) continue;
        const p = s.op === '>=' ? hi : 100 - hi;
        const to = twoSig(pct(vals, p));
        if (to === s.value) continue;
        changes.push({ tier: t.name, role: t.role, metric: s.metric, from: s.value, to });
        c.expr = `${s.metric} ${s.op} ${to}`;
      }
    });
  }
  const next = { ...card, tiers };
  return { card: { ...next, configHash: configHash(next) }, changes, occasions: used };
}
