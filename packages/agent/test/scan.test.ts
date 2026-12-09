import { mkdtempSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { scan } from '../src/scan';
import { Store } from '../src/store';
import type { InstallInfo } from '../src/discover';
import { makeLog } from '../../core/src/testing/makeLog';

/**
 * The scan is incremental: a completed log never changes, so once read it must be *skipped*, not
 * re-read, on every later pass. (The force flag — --rebuild / a schema backfill — is a one-time
 * override cleared by main.ts after the first pass, so the 60s loop lands back here.)
 */
function install(path: string): InstallInfo {
  const st = statSync(path);
  return {
    root: 'wow',
    flavors: [
      {
        name: '_forever_',
        dir: join('wow', '_forever_'),
        logs: [{ path, bytes: st.size, mtimeMs: Math.round(st.mtimeMs) }],
        accounts: [],
        addons: [],
      },
    ],
  };
}

describe('incremental scan', () => {
  it('does not call a log without combat an error, and clears one an older version stored', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'portalstone-scan-idle-'));
    const path = join(dir, 'WoWCombatLog-z.txt');
    writeFileSync(path, makeLog({ header: true, zone: null, encounter: null }));
    const store = new Store(join(dir, 'db.sqlite'));
    const file = install(path).flavors[0]!.logs[0]!;
    store.saveLogProgress({
      path, flavor: '_forever_', bytes: file.bytes, mtimeMs: file.mtimeMs, offset: 0, layout: null, lines: 0,
      unparsed: 0, unknownLines: 0, build: null, advanced: null, characterGuid: null, characterName: null,
      lastError: 'no_damage_events: nothing to calibrate on', scannedMs: Date.now(),
    });

    expect((await scan(store, [install(path)]))[0]?.action).toBe('idle');
    expect(store.logState(path)?.last_error).toBeNull();
    expect((await scan(store, [install(path)]))[0]?.action).toBe('skipped');

    store.close();
  });

  it('reads a log once, then skips it while it is unchanged', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'portalstone-scan-'));
    const path = join(dir, 'WoWCombatLog-x.txt');
    writeFileSync(
      path,
      makeLog({
        format: 'forever',
        playerDamage: [1000, 1100, 1200, 1300, 1400],
        zone: { id: 1, name: 'The Barrens' },
      }),
    );
    const store = new Store(join(dir, 'db.sqlite'));

    const first = await scan(store, [install(path)]);
    expect(first[0]?.action).toBe('ingested');

    // Nothing touched the file: the second pass must not re-read it.
    const second = await scan(store, [install(path)]);
    expect(second[0]?.action).toBe('skipped');

    // --rebuild / backfill still forces a full re-read even when the file is unchanged.
    const forced = await scan(store, [install(path)], () => {}, { force: true });
    expect(forced[0]?.action).toBe('ingested');

    store.close();
  });

  it('re-reads once more after the log grows, then skips again', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'portalstone-scan-grow-'));
    const path = join(dir, 'WoWCombatLog-y.txt');
    const zone = { id: 1, name: 'The Barrens' };
    writeFileSync(path, makeLog({ format: 'forever', playerDamage: [1000, 1100, 1200, 1300, 1400], zone }));
    const store = new Store(join(dir, 'db.sqlite'));

    expect((await scan(store, [install(path)]))[0]?.action).toBe('ingested');
    expect((await scan(store, [install(path)]))[0]?.action).toBe('skipped');

    // The active log keeps being written to: more bytes (and a newer mtime) → one more read.
    writeFileSync(
      path,
      makeLog({ format: 'forever', playerDamage: [1000, 1100, 1200, 1300, 1400, 1500, 1600, 1700], zone }),
    );
    utimesSync(path, new Date(), new Date(Date.now() + 1000));
    expect((await scan(store, [install(path)]))[0]?.action).toBe('ingested');
    expect((await scan(store, [install(path)]))[0]?.action).toBe('skipped');

    store.close();
  });
});
