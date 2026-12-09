/**
 * What a query returned, and therefore how it can be shown and recorded.
 *
 *   number     one number                        stat, line over time, bar, table
 *   breakdown  an object whose values are numbers bar, pie, table, stat (the total)
 *   rows       an array of objects                table (bar/pie with one text + one number column)
 *   text       a string, or true/false as yes/no  text, table
 */
export type QueryKind = 'number' | 'breakdown' | 'rows' | 'text';
export const QUERY_KINDS: QueryKind[] = ['number', 'breakdown', 'rows', 'text'];

export type Detected =
  | { ok: true; kind: QueryKind; value: number | Record<string, number> | Record<string, unknown>[] | string }
  | { ok: false; message: string };

const isPlainObject = (v: unknown): v is Record<string, unknown> =>
  v !== null && typeof v === 'object' && !Array.isArray(v);

export function detectKind(result: unknown): Detected {
  if (result === undefined || result === null) return { ok: false, message: 'The query returned nothing. Check the path: every name must match the data exactly, including case.' };
  if (typeof result === 'number') {
    return Number.isFinite(result) ? { ok: true, kind: 'number', value: result } : { ok: false, message: 'The query returned a number that is not finite (a division by zero?).' };
  }
  if (typeof result === 'string') return { ok: true, kind: 'text', value: result };
  if (typeof result === 'boolean') return { ok: true, kind: 'text', value: result ? 'yes' : 'no' };
  if (typeof result === 'function') return { ok: false, message: 'The query returned a function. Call it, for example $f(1).' };
  if (Array.isArray(result)) {
    if (result.length === 0) return { ok: false, message: 'The query returned an empty list: nothing matched.' };
    if (result.every(isPlainObject)) return { ok: true, kind: 'rows', value: result as Record<string, unknown>[] };
    if (result.every((v) => typeof v === 'number')) {
      return { ok: false, message: `The query returned a list of ${result.length} numbers. Wrap it in $sum(…), $max(…) or $count(…) for one number, or build {name: value} pairs for a breakdown.` };
    }
    return { ok: false, message: 'The query returned a list of values. Return a number, an object of numbers, a list of objects (rows) or text.' };
  }
  if (isPlainObject(result)) {
    const keys = Object.keys(result);
    if (keys.length === 0) return { ok: false, message: 'The query returned an empty object: nothing matched.' };
    if (keys.every((k) => typeof result[k] === 'number' && Number.isFinite(result[k]))) {
      return { ok: true, kind: 'breakdown', value: result as Record<string, number> };
    }
    // JSONata unwraps a one-item list, so a filter that matched one row arrives as a bare object.
    if (keys.every((k) => result[k] === null || ['string', 'number', 'boolean'].includes(typeof result[k]))) {
      return { ok: true, kind: 'rows', value: [result] };
    }
    return {
      ok: false,
      message: 'The query returned an object whose values are not all numbers. For a breakdown, give each key one number, for example $entries(X){ key: value.money }. For rows, return a list of objects.',
    };
  }
  return { ok: false, message: 'This result cannot be shown. Return a number, an object of numbers, a list of objects or text.' };
}

/** Combine one result per account copy of the file into one, the way tracking sums accounts. */
export function combine(parts: { account: string; mtimeMs: number; kind: QueryKind; value: unknown }[]):
  | { ok: true; kind: QueryKind; value: unknown }
  | { ok: false; message: string } {
  if (parts.length === 0) return { ok: false, message: 'No account has this data.' };
  const kinds = new Set(parts.map((p) => p.kind));
  if (kinds.size > 1) {
    return { ok: false, message: `Accounts returned different kinds of result (${parts.map((p) => `${p.account}: ${p.kind}`).join(', ')}). Pick "newest account only", or make the query return the same shape everywhere.` };
  }
  const kind = parts[0]!.kind;
  if (kind === 'number') return { ok: true, kind, value: parts.reduce((a, p) => a + (p.value as number), 0) };
  if (kind === 'breakdown') {
    const out: Record<string, number> = {};
    for (const p of parts) for (const [k, v] of Object.entries(p.value as Record<string, number>)) out[k] = (out[k] ?? 0) + v;
    return { ok: true, kind, value: out };
  }
  if (kind === 'rows') {
    const many = parts.length > 1;
    return {
      ok: true,
      kind,
      value: parts.flatMap((p) => (p.value as Record<string, unknown>[]).map((r) => (many && !('account' in r) ? { ...r, account: p.account } : r))),
    };
  }
  const newest = parts.reduce((a, b) => (b.mtimeMs > a.mtimeMs ? b : a));
  return { ok: true, kind, value: newest.value };
}
