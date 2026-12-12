/**
 * Incremental scan: read only what the log has appended since the last pass.
 *
 * The resume point is the byte offset where the *last* session began, not the end of the file.
 * A play session is still open while you are playing, so its rows have to be rewritten on every
 * pass; re-reading that one session costs a few hundred milliseconds and keeps the numbers exact
 * instead of leaving a half-session on screen.
 */
import { ingest } from '../../core/src/combatlog/ingest';
import type { Layout } from '../../core/src/combatlog/layout';
import type { InstallInfo } from './discover';
import type { Store } from './store';

export interface ScanEntry {
  path: string;
  flavor: string;
  /** 'idle' is a log with no combat in it yet: normal play, not a failure */
  action: 'skipped' | 'ingested' | 'idle' | 'error';
  sessions?: number;
  ms?: number;
  error?: string;
}

export async function scan(
  store: Store,
  installs: InstallInfo[],
  log: (msg: string) => void = () => {},
  opts: { force?: boolean } = {},
): Promise<ScanEntry[]> {
  const entries: ScanEntry[] = [];
  for (const install of installs) {
    for (const flavor of install.flavors) {
      for (const file of flavor.logs) {
        // --rebuild ignores stored progress: re-derive everything from the raw logs, which is what
        // you want after a parser change that an unchanged file would otherwise never pick up.
        const state = opts.force ? undefined : store.logState(file.path);
        // Older versions stored "no combat" as an error; read those once more to clear it.
        const staleIdle = state?.last_error?.startsWith('no_damage_events:') ?? false;
        // An archived log never changes, so its size alone says whether it was read; its zip's
        // timestamp can move if the file is copied, and that must not cost a re-read.
        const unchanged = state && state.bytes === file.bytes && (file.archive || state.mtime_ms === file.mtimeMs);
        if (state && !staleIdle && unchanged) {
          entries.push({ path: file.path, flavor: flavor.name, action: 'skipped' });
          continue;
        }
        const rotated = !!state && state.offset > file.bytes;
        let offset = rotated ? 0 : (state?.offset ?? 0);
        let layout: Layout | undefined;
        if (state?.layout && !rotated) {
          try {
            layout = JSON.parse(state.layout) as Layout;
          } catch {
            layout = undefined;
          }
        }

        // A resumed read starts *after* the ZONE_CHANGE that set the zone, so the re-read session
        // would begin with no zone at all ("unknown"). Seed it from the session being re-read; if
        // that is unknown too, re-read the file from the top once and recover it properly.
        let startZone: { id: number | null; name: string; difficulty: number } | undefined;
        // Same reasoning for identity: the resumed read starts after the events that named the
        // player, so hand the previously stored character back in.
        let startSelf: { guid: string | null; name: string | null } | undefined;
        if (offset > 0) {
          const zone = store.lastSessionZone(file.path);
          if (zone && zone.name && zone.name !== 'unknown') startZone = zone;
          else offset = 0;
        }
        if (offset > 0) {
          const who = store.lastSessionCharacter(file.path);
          if (who && who.name) startSelf = who;
        }

        const started = Date.now();
        const res = await ingest({
          path: file.path,
          ...(file.archive ? { archive: file.archive } : {}),
          startOffset: offset,
          ...(layout ? { layout } : {}),
          ...(startZone ? { startZone } : {}),
          ...(startSelf ? { startSelf } : {}),
        });
        const elapsed = Date.now() - started;

        if (!res.ok) {
          // Crafting or sitting in town writes a log with no hits to calibrate on. Nothing is wrong.
          const idle = res.reason === 'no_damage_events';
          // Keep whatever was stored before and retry only when the file changes.
          store.saveLogProgress({
            path: file.path,
            flavor: flavor.name,
            bytes: file.bytes,
            mtimeMs: file.mtimeMs,
            offset,
            layout: state?.layout ?? null,
            lines: 0,
            unparsed: 0,
            unknownLines: 0,
            build: null,
            advanced: null,
            characterGuid: null,
            characterName: null,
            lastError: idle ? null : `${res.reason}: ${res.detail}`,
            scannedMs: Date.now(),
          });
          if (idle) {
            log(`  - ${file.path}: no combat yet`);
            entries.push({ path: file.path, flavor: flavor.name, action: 'idle', ms: elapsed });
          } else {
            log(`  ! ${file.path}: ${res.reason} (${res.detail})`);
            entries.push({ path: file.path, flavor: flavor.name, action: 'error', error: res.reason, ms: elapsed });
          }
          continue;
        }

        if (res.sessions.length > 0) {
          // Rewrite from the first session we just read; with offset 0 that is the whole file.
          // Each snapshot carries its own character, so a file spanning two toons stays honest.
          const fromMs = offset === 0 ? 0 : res.sessions[0]!.startMs;
          store.replaceSessionsFrom(file.path, fromMs, res.sessions);
        } else if (offset === 0) {
          // a rotated file with no combat in it: drop anything stored for this path
          store.replaceSessionsFrom(file.path, 0, []);
        }
        // Bag drops are rebuilt per file: a drop only means anything next to the log it came from.
        store.replaceBagDrops(file.path, res.bagDrops);

        const last = res.sessions[res.sessions.length - 1];
        const nextOffset = last ? last.startByte : res.endOffset;
        store.saveLogProgress({
          path: file.path,
          flavor: flavor.name,
          bytes: file.bytes,
          mtimeMs: file.mtimeMs,
          offset: nextOffset,
          layout: JSON.stringify(res.layout),
          lines: res.lines,
          unparsed: res.unparsed,
          unknownLines: res.unrecognised,
          build: res.build || state?.build || null,
          advanced: res.advanced === null ? (state?.advanced ?? null) : res.advanced ? 1 : 0,
          characterGuid: res.selfGuid,
          characterName: res.selfName,
          lastError: null,
          scannedMs: Date.now(),
        });

        log(
          `  + ${file.path}: ${res.lines.toLocaleString()} lines in ${elapsed} ms, ` +
            `${res.sessions.length} session(s), offset -> ${nextOffset.toLocaleString()}`,
        );
        entries.push({
          path: file.path,
          flavor: flavor.name,
          action: 'ingested',
          sessions: res.sessions.length,
          ms: elapsed,
        });
      }
    }
  }
  return entries;
}
