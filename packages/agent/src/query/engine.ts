/**
 * Evaluating one query against one addon's SavedVariables. Runs inside the query worker
 * (`worker.ts`); kept separate so tests can call it directly too.
 *
 * What a query can reach: the document built from the files it is handed (paths resolved by the
 * server, never by the browser), JSONata's built-in library, and the pure helpers in `helpers.ts`.
 * `$eval` is refused, and a step and depth budget stops runaway expressions before the worker's
 * hard time limit has to.
 */
import { readFileSync } from 'node:fs';
import jsonata from 'jsonata';
import { normalizedCharacter } from '../characters';
import { parseSavedVariables } from '../../../core/src/savedvars/lua';
import { luaToJson, type JsonValue } from '../../../core/src/savedvars/json';
import { combine, detectKind, type QueryKind } from './kind';
import { HELPER_DOCS, makeHelpers } from './helpers';

export const LIMITS = {
  expressionBytes: 8 * 1024,
  rows: 5000,
  resultBytes: 1024 * 1024,
  steps: 200_000,
  depth: 300,
  fileBytes: 64 * 1024 * 1024,
};

export interface QueryFile {
  path: string;
  account: string;
  mtimeMs: number;
  bytes: number;
}

export interface EvalRequest {
  expression: string;
  files: QueryFile[];
  accounts: 'combine' | 'newest';
  /** names of hidden characters: their keys are left out of `$entries` and of the result */
  hidden: string[];
  budget?: { steps?: number; depth?: number };
}

export interface QueryError {
  code: string;
  message: string;
  /** character offset in the expression, when the error points at one */
  position?: number;
  line?: number;
  column?: number;
}

export type EvalResponse =
  | { ok: true; kind: QueryKind; result: unknown; elapsedMs: number; truncated: boolean; accounts: string[] }
  | { ok: false; error: QueryError; elapsedMs: number };

const docs = new Map<string, Record<string, JsonValue>>();

/** The file as a JSON document of its globals, cached by path, size and mtime (as addons.ts does). */
export function loadDocument(file: QueryFile): Record<string, JsonValue> {
  const key = `${file.path}\u0000${file.bytes}\u0000${file.mtimeMs}`;
  const hit = docs.get(key);
  if (hit) return hit;
  if (file.bytes > LIMITS.fileBytes) throw Object.assign(new Error(`${file.path} is too large to query`), { code: 'too_large' });
  const parsed = parseSavedVariables(readFileSync(file.path, 'utf8'));
  const doc: Record<string, JsonValue> = {};
  for (const g of parsed.globals) {
    Object.defineProperty(doc, g.name, { value: luaToJson(g.value), enumerable: true });
  }
  Object.freeze(doc);
  docs.set(key, doc);
  if (docs.size > 24) docs.delete(docs.keys().next().value!);
  return doc;
}

export function clearDocuments(): void {
  docs.clear();
}

function lineCol(src: string, position: number): { line: number; column: number } {
  const before = src.slice(0, Math.max(0, position));
  const lines = before.split('\n');
  return { line: lines.length, column: lines.at(-1)!.length };
}

/** Does the expression mention `$eval` anywhere as a variable? (walks the parsed tree) */
function usesEval(node: unknown, seen = new Set<unknown>()): boolean {
  if (node === null || typeof node !== 'object' || seen.has(node)) return false;
  seen.add(node);
  const n = node as { type?: string; value?: unknown };
  if (n.type === 'variable' && n.value === 'eval') return true;
  for (const v of Object.values(node as Record<string, unknown>)) {
    if (Array.isArray(v) ? v.some((x) => usesEval(x, seen)) : usesEval(v, seen)) return true;
  }
  return false;
}

const KNOWN_FUNCTIONS = [
  ...HELPER_DOCS.map((h) => h.name.slice(1)),
  'sum', 'count', 'max', 'min', 'average', 'string', 'substring', 'substringBefore', 'substringAfter', 'lowercase', 'uppercase',
  'length', 'trim', 'pad', 'contains', 'split', 'join', 'replace', 'number', 'abs', 'floor', 'ceil', 'round', 'power', 'sqrt',
  'boolean', 'not', 'exists', 'keys', 'lookup', 'spread', 'merge', 'sort', 'reverse', 'shuffle', 'distinct', 'zip', 'append',
  'map', 'filter', 'reduce', 'single', 'each', 'sift', 'type', 'now', 'millis', 'fromMillis', 'toMillis', 'formatNumber',
];

function closest(name: string): string | null {
  let best: string | null = null;
  let bestD = 3;
  for (const k of KNOWN_FUNCTIONS) {
    const d = distance(name.toLowerCase(), k.toLowerCase());
    if (d < bestD) {
      bestD = d;
      best = k;
    }
  }
  return best;
}

function distance(a: string, b: string): number {
  const dp = Array.from({ length: a.length + 1 }, (_, i) => [i, ...new Array<number>(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j++) dp[0]![j] = j;
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      dp[i]![j] = Math.min(dp[i - 1]![j]! + 1, dp[i]![j - 1]! + 1, dp[i - 1]![j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
  }
  return dp[a.length]![b.length]!;
}

/** A JSONata error, or ours, as something a player can act on. */
export function explain(err: unknown, expression: string): QueryError {
  const e = err as { code?: string; message?: string; position?: number; token?: string; value?: unknown };
  const code = e.code ?? 'error';
  let message = e.message ?? String(err);
  if (code === 'T1006' || code === 'T1005') {
    const name = typeof e.token === 'string' ? e.token : '';
    const guess = name ? closest(name) : null;
    message = `There is no function called $${name}.${guess ? ` Did you mean $${guess}?` : ''}`;
  }
  const out: QueryError = { code, message };
  if (typeof e.position === 'number') {
    // JSONata points just past the token; step back onto it.
    out.position = Math.max(0, e.position - 1);
    Object.assign(out, lineCol(expression, out.position));
    out.message = `Line ${out.line}, column ${out.column}: ${out.message}`;
  }
  return out;
}

const fail = (error: QueryError, t0: number): EvalResponse => ({ ok: false, error, elapsedMs: Math.round(performance.now() - t0) });

export async function evaluateQuery(req: EvalRequest): Promise<EvalResponse> {
  const t0 = performance.now();
  const expression = req.expression ?? '';
  if (!expression.trim()) return fail({ code: 'empty', message: 'Write a query to run.' }, t0);
  if (Buffer.byteLength(expression) > LIMITS.expressionBytes) {
    return fail({ code: 'too_long', message: `A query can be at most ${LIMITS.expressionBytes / 1024} KB.` }, t0);
  }

  let expr: jsonata.Expression;
  try {
    expr = jsonata(expression);
  } catch (err) {
    return fail(explain(err, expression), t0);
  }
  if (usesEval(expr.ast())) return fail({ code: 'eval', message: '$eval is not available in PortalStone queries.' }, t0);

  const hidden = new Set(req.hidden.map(normalizedCharacter));
  const helpers = makeHelpers(hidden);
  expr.registerFunction('entries', helpers.entries, '<x-:a<o>>');
  expr.registerFunction('gold', helpers.gold, '<x-:n>');
  expr.registerFunction('hours', helpers.hours, '<x-:n>');
  expr.registerFunction('pct', helpers.pct, '<xx:n>');
  expr.registerFunction('lua', helpers.lua, '<xx:x>');
  expr.registerFunction('num', helpers.num, '<x-:n>');
  expr.registerFunction('eval', () => {
    throw Object.assign(new Error('$eval is not available in PortalStone queries.'), { code: 'eval' });
  });

  // The step and depth budget, through the hooks JSONata's own test suite uses for timeboxing.
  const maxSteps = req.budget?.steps ?? LIMITS.steps;
  const maxDepth = req.budget?.depth ?? LIMITS.depth;
  let steps = 0;
  let depth = 0;
  const assign = expr.assign as unknown as (name: symbol, value: unknown) => void;
  assign.call(expr, Symbol.for('jsonata.__evaluate_entry'), () => {
    depth++;
    if (++steps > maxSteps) {
      throw Object.assign(new Error(`The query took more than ${maxSteps.toLocaleString('en-US')} steps. Is something repeating without end?`), { code: 'budget' });
    }
    if (depth > maxDepth) {
      throw Object.assign(new Error('The query nested too deeply. Is a function calling itself without end?'), { code: 'budget' });
    }
  });
  assign.call(expr, Symbol.for('jsonata.__evaluate_exit'), () => {
    depth--;
  });

  // Newest copy first; `newest` reads only that one.
  const files = [...req.files].sort((a, b) => b.mtimeMs - a.mtimeMs);
  const chosen = req.accounts === 'newest' ? files.slice(0, 1) : files;
  if (chosen.length === 0) return fail({ code: 'no_file', message: 'This addon has no saved data on any account.' }, t0);

  const parts: { account: string; mtimeMs: number; kind: QueryKind; value: unknown }[] = [];
  for (const file of chosen) {
    let doc: Record<string, JsonValue>;
    try {
      doc = loadDocument(file);
    } catch (err) {
      return fail({ code: (err as { code?: string }).code ?? 'unreadable', message: `Account ${file.account}: ${(err as Error).message}` }, t0);
    }
    let raw: unknown;
    try {
      raw = await expr.evaluate(doc, { account: file.account, savedAt: file.mtimeMs, file: file.path.split(/[\\/]/).pop() });
    } catch (err) {
      return fail(explain(err, expression), t0);
    }
    steps = 0;
    depth = 0;
    // An account without the data (another account's characters only) adds nothing.
    if (raw === undefined && chosen.length > 1) continue;
    const detected = detectKind(normalise(raw));
    if (!detected.ok) return fail({ code: 'shape', message: detected.message }, t0);
    parts.push({ account: file.account, mtimeMs: file.mtimeMs, kind: detected.kind, value: detected.value });
  }
  if (parts.length === 0) {
    const none = detectKind(undefined);
    return fail({ code: 'shape', message: none.ok ? 'Nothing matched.' : none.message }, t0);
  }
  const merged = req.accounts === 'newest' ? { ok: true as const, kind: parts[0]!.kind, value: parts[0]!.value } : combine(parts);
  if (!merged.ok) return fail({ code: 'shape', message: merged.message }, t0);

  let result = dropHidden(merged.kind, merged.value, hidden);
  let truncated = false;
  if (merged.kind === 'rows' && (result as unknown[]).length > LIMITS.rows) {
    result = (result as unknown[]).slice(0, LIMITS.rows);
    truncated = true;
  }
  const size = Buffer.byteLength(JSON.stringify(result) ?? '');
  if (size > LIMITS.resultBytes) {
    return fail({ code: 'too_large', message: `The result is ${(size / 1e6).toFixed(1)} MB; the limit is 1 MB. Filter it down or add it up.` }, t0);
  }
  return {
    ok: true,
    kind: merged.kind,
    result,
    elapsedMs: Math.round(performance.now() - t0),
    truncated,
    accounts: parts.map((p) => p.account),
  };
}

/**
 * JSONata hands back sequences (arrays tagged with a `sequence` flag) and objects that carry its
 * own bookkeeping; a plain JSON round trip gives the value a page and the database expect.
 */
function normalise(raw: unknown): unknown {
  if (raw === undefined || typeof raw === 'function') return raw;
  return JSON.parse(JSON.stringify(raw)) as unknown;
}

const ROW_NAME_FIELDS = ['character', 'name', 'key', 'toon', 'player'];

function dropHidden(kind: QueryKind, value: unknown, hidden: Set<string>): unknown {
  if (hidden.size === 0) return value;
  const isHidden = (s: unknown): boolean => typeof s === 'string' && hidden.has(normalizedCharacter(s));
  if (kind === 'breakdown') {
    return Object.fromEntries(Object.entries(value as Record<string, number>).filter(([k]) => !isHidden(k)));
  }
  if (kind === 'rows') {
    return (value as Record<string, unknown>[]).filter((r) => !ROW_NAME_FIELDS.some((f) => isHidden(r[f])));
  }
  return value;
}
