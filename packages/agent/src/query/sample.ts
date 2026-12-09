/**
 * Saved queries, evaluated once per SavedVariables flush — the same rule as tracked values. A
 * query whose newest source mtime is already stored costs one stat and nothing else.
 */
import { listAddons, type AddonFile } from '../addons';
import type { InstallInfo } from '../discover';
import type { AddonQueryRow, Store } from '../store';
import type { EvalResponse, QueryFile } from './engine';
import { BACKGROUND_MS, type QueryPool } from './pool';

/** At most this much of a result is stored per sample. Bigger results keep only their value. */
export const SAMPLE_RESULT_BYTES = 64 * 1024;

export interface QuerySampleResult {
  query: AddonQueryRow;
  recorded: boolean;
  value: number | null;
  reason?: string;
}

/** Every account's copy of one addon file, matched case-insensitively as tracking does. */
export function queryFiles(files: AddonFile[], sourceFile: string): QueryFile[] {
  return files
    .filter((f) => f.file.toLowerCase() === sourceFile.toLowerCase())
    .map((f) => ({ path: f.path, account: f.account, mtimeMs: f.mtimeMs, bytes: f.bytes }));
}

/** The number a sample stores: the number itself, or a breakdown's total. */
export function sampleValue(res: Extract<EvalResponse, { ok: true }>): number | null {
  if (res.kind === 'number') return res.result as number;
  if (res.kind === 'breakdown') return Object.values(res.result as Record<string, number>).reduce((a, b) => a + b, 0);
  return null;
}

/** Run one saved query now and record the result for this flush. */
export async function sampleQuery(
  store: Store,
  query: AddonQueryRow,
  files: AddonFile[],
  pool: QueryPool,
  opts: { force?: boolean } = {},
): Promise<QuerySampleResult> {
  const qf = queryFiles(files, query.source_file);
  if (qf.length === 0) return { query, recorded: false, value: null, reason: `${query.source_file} is not installed any more` };
  const newest = Math.max(...qf.map((f) => f.mtimeMs));
  if (!opts.force && store.latestQueryMtime(query.id) === newest) {
    return { query, recorded: false, value: null, reason: 'already stored for this flush' };
  }
  const hidden = store.hiddenCharacters().map((r) => r.name);
  let res: EvalResponse;
  try {
    res = await pool.run({ expression: query.expression, files: qf, accounts: query.accounts, hidden }, { timeoutMs: BACKGROUND_MS });
  } catch (err) {
    const e = err as { message?: string };
    res = { ok: false, error: { code: 'crashed', message: e.message ?? String(err) }, elapsedMs: 0 };
  }
  const now = Date.now();
  if (!res.ok) {
    store.setQueryStatus(query.id, res.error.message, now);
    return { query, recorded: false, value: null, reason: res.error.message };
  }
  store.setQueryStatus(query.id, null, now);
  if (res.kind !== query.kind) store.setQueryKind(query.id, res.kind);
  const value = sampleValue(res);
  let result: string | null = JSON.stringify(res.result);
  if (Buffer.byteLength(result) > SAMPLE_RESULT_BYTES) result = null;
  const recorded = store.recordQuerySample({ queryId: query.id, tsMs: newest, sourceMtimeMs: newest, value, result });
  if (recorded && !query.record) store.pruneQuerySamples(query.id);
  return { query, recorded, value };
}

/** Every enabled query, one after another (the pool runs one at a time anyway). */
export async function sampleQueries(store: Store, installs: InstallInfo[], pool: QueryPool): Promise<QuerySampleResult[]> {
  const queries = store.queries();
  if (queries.length === 0) return [];
  const files = listAddons(installs);
  const out: QuerySampleResult[] = [];
  for (const q of queries) out.push(await sampleQuery(store, q, files, pool));
  return out;
}
