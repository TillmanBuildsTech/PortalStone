/**
 * Running a query for the UI: the file id from the browser is resolved to every account's copy of
 * that file here, on the server, so a request can never name a path.
 */
import { listAddons, type AddonFile } from '../addons';
import type { InstallInfo } from '../discover';
import type { Store } from '../store';
import type { EvalResponse } from './engine';
import { INTERACTIVE_MS, queryPool } from './pool';
import { queryFiles } from './sample';

export async function runOnFile(
  store: Store,
  installs: InstallInfo[],
  file: AddonFile,
  expression: string,
  accounts: 'combine' | 'newest',
): Promise<EvalResponse> {
  const files = queryFiles(listAddons(installs), file.file);
  const hidden = store.hiddenCharacters().map((r) => r.name);
  try {
    return await queryPool().run({ expression, files, accounts, hidden }, { timeoutMs: INTERACTIVE_MS });
  } catch (err) {
    return { ok: false, error: { code: 'crashed', message: (err as Error).message ?? String(err) }, elapsedMs: 0 };
  }
}

export function accountsMode(raw: unknown): 'combine' | 'newest' {
  return raw === 'newest' ? 'newest' : 'combine';
}
