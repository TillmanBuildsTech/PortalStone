/**
 * Log archiving: zip old combat logs so the Logs folder stops growing by gigabytes a month.
 *
 * This is the one place PortalStone writes inside the game directory, so it is opt-in and careful:
 *
 *   - only a log that is past the age limit, is not the newest log, has not changed for a day, and
 *     that the scanner has read to the end without an error is ever touched;
 *   - each log becomes its own zip in Logs/Archive/, written under a temporary name, then inflated
 *     again in full and checked against the original's length and CRC-32 before it takes its real
 *     name. Only then is the .txt removed. Any failure leaves the original exactly where it was;
 *   - a log something else still holds open (WoW, an uploader) cannot be removed on Windows; the
 *     zip stays and the .txt is retried on the next pass;
 *   - the scanner reads zips directly (discover.ts lists them under the log's own path), so stats
 *     never change when a log is archived and a full re-read after an update still sees it;
 *   - restoreArchives() puts every log back as plain text;
 *   - both run in the background, beside the scan loop rather than inside it, and report their
 *     progress through archiveProgress() so the page can show a live bar.
 */
import {
  createWriteStream,
  existsSync,
  mkdirSync,
  readdirSync,
  renameSync,
  rmdirSync,
  statSync,
  unlinkSync,
  utimesSync,
} from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import * as zlib from 'node:zlib';
import { fileDigest, logEntry, openZipEntry, verifyZipEntry, writeZip } from '../../core/src/zip';
import { ARCHIVE_DIR, type InstallInfo, type LogInfo } from './discover';
import type { Store } from './store';

const crc32 = (zlib as unknown as { crc32(data: Uint8Array, value?: number): number }).crc32;

const DAY = 86_400_000;
export const ARCHIVE_DAY_CHOICES = [3, 7, 14, 30] as const;
export const DEFAULT_ARCHIVE_DAYS = 7;
/** a log touched more recently than this is never archived, whatever the age limit says */
const QUIET_MS = DAY;
/** an enabled archive is looked at this often (and right away after the setting changes) */
const PASS_INTERVAL_MS = 60 * 60_000;

export interface ArchiveSettings {
  enabled: boolean;
  days: number;
}

export function archiveSettings(store: Store): ArchiveSettings {
  const days = Number(store.meta('logs.archive.days'));
  return {
    enabled: store.meta('logs.archive') === 'on',
    days: (ARCHIVE_DAY_CHOICES as readonly number[]).includes(days) ? days : DEFAULT_ARCHIVE_DAYS,
  };
}

export function saveArchiveSettings(store: Store, s: ArchiveSettings): void {
  store.setMeta('logs.archive', s.enabled ? 'on' : 'off');
  store.setMeta('logs.archive.days', String(s.days));
  // Look again on the next scan, not an hour from now.
  store.setMeta('logs.archive.last_ms', '0');
}

/** Why a log is not archived yet, or null when it is ready to be. */
export function archiveBlocker(
  store: Store,
  file: LogInfo,
  newest: boolean,
  days: number,
  now: number,
): string | null {
  if (file.archive) return 'already archived';
  if (newest) return 'newest log';
  if (now - file.mtimeMs < QUIET_MS) return 'written to in the last day';
  if (now - file.mtimeMs < days * DAY) return 'not old enough';
  if (file.bytes >= 0xffffffff) return 'larger than 4 GiB';
  const state = store.logState(file.path);
  if (!state) return 'not read yet';
  if (state.bytes !== file.bytes || state.mtime_ms !== file.mtimeMs) return 'not read to the end yet';
  if (state.last_error) return 'last read failed';
  return null;
}

export function archiveCandidates(store: Store, installs: InstallInfo[], days: number, now = Date.now()): LogInfo[] {
  const out: LogInfo[] = [];
  for (const install of installs) {
    for (const flavor of install.flavors) {
      const live = flavor.logs.filter((l) => !l.archive);
      const newest = live.reduce<LogInfo | undefined>((a, l) => (!a || l.mtimeMs > a.mtimeMs ? l : a), undefined);
      for (const file of live) {
        if (archiveBlocker(store, file, file === newest, days, now) === null) out.push(file);
      }
    }
  }
  return out;
}

export interface ArchiveSummary {
  logs: number;
  textBytes: number;
  archived: number;
  /** what the archived logs would take as text */
  archivedTextBytes: number;
  /** what the archived logs take on disk */
  archivedZipBytes: number;
  eligible: number;
  eligibleBytes: number;
}

export function archiveSummary(store: Store, installs: InstallInfo[], days: number, now = Date.now()): ArchiveSummary {
  const s: ArchiveSummary = {
    logs: 0, textBytes: 0, archived: 0, archivedTextBytes: 0, archivedZipBytes: 0, eligible: 0, eligibleBytes: 0,
  };
  for (const install of installs) {
    for (const flavor of install.flavors) {
      for (const l of flavor.logs) {
        s.logs++;
        if (l.archive) {
          s.archived++;
          s.archivedTextBytes += l.bytes;
          try {
            s.archivedZipBytes += statSync(l.archive).size;
          } catch {
            /* gone since discovery */
          }
        } else {
          s.textBytes += l.bytes;
        }
      }
    }
  }
  for (const l of archiveCandidates(store, installs, days, now)) {
    s.eligible++;
    s.eligibleBytes += l.bytes;
  }
  return s;
}

export type ArchiveOutcome =
  | { action: 'archived'; zipBytes: number; archive: string }
  | { action: 'kept-original'; zipBytes: number; reason: string }
  | { action: 'skipped'; reason: string };

function tryUnlink(path: string): void {
  try {
    unlinkSync(path);
  } catch {
    /* already gone */
  }
}

/** Zip one log, verify the zip, then remove the .txt. Never removes the .txt unless the zip checks out. */
export async function archiveLog(file: LogInfo, onBytes?: (n: number) => void): Promise<ArchiveOutcome> {
  const name = basename(file.path);
  const dir = join(dirname(file.path), ARCHIVE_DIR);
  const dest = join(dir, name.replace(/\.txt$/i, '') + '.zip');
  const tmp = `${dest}.partial`;
  mkdirSync(dir, { recursive: true });

  const removeOriginal = (zipBytes: number): ArchiveOutcome => {
    try {
      unlinkSync(file.path);
      return { action: 'archived', zipBytes, archive: dest };
    } catch (err) {
      return { action: 'kept-original', zipBytes, reason: (err as NodeJS.ErrnoException).code ?? 'in use' };
    }
  };

  // A zip from an earlier pass whose .txt could not be removed then (or that a person made): only
  // finish the job when it holds exactly this log.
  if (existsSync(dest)) {
    try {
      const [zipped, original] = await Promise.all([verifyZipEntry(dest, onBytes), fileDigest(file.path, onBytes)]);
      if (zipped.size !== original.size || zipped.crc !== original.crc) {
        return { action: 'skipped', reason: 'an archive with this name holds a different log' };
      }
      return removeOriginal(statSync(dest).size);
    } catch (err) {
      return { action: 'skipped', reason: `existing archive unreadable: ${(err as Error).message}` };
    }
  }

  tryUnlink(tmp);
  try {
    const written = await writeZip(file.path, tmp, name, file.mtimeMs, onBytes);
    const after = statSync(file.path);
    if (after.size !== file.bytes || Math.round(after.mtimeMs) !== file.mtimeMs || written.size !== file.bytes) {
      tryUnlink(tmp);
      return { action: 'skipped', reason: 'the log changed while it was being zipped' };
    }
    const check = await verifyZipEntry(tmp, onBytes);
    if (check.size !== written.size || check.crc !== written.crc) {
      tryUnlink(tmp);
      return { action: 'skipped', reason: 'the zip did not read back identical to the log' };
    }
    renameSync(tmp, dest);
    // The zip carries the log's own timestamp, so a file browser still sorts it by when it was played.
    utimesSync(dest, new Date(), new Date(file.mtimeMs));
    return removeOriginal(statSync(dest).size);
  } catch (err) {
    tryUnlink(tmp);
    return { action: 'skipped', reason: (err as Error).message };
  }
}

let busy = false;
export function archiveBusy(): boolean {
  return busy;
}

/**
 * What a running pass is doing, for the live bar. Zipping reads each log twice (once to zip it,
 * once to check the zip), so its `bytes` is twice the logs' size; restoring reads each once.
 */
export interface ArchiveProgress {
  kind: 'zip' | 'restore';
  files: number;
  filesDone: number;
  bytes: number;
  bytesDone: number;
  /** the log being worked on now */
  current: string | null;
  startedAt: number;
}

let progress: ArchiveProgress | null = null;
export function archiveProgress(): ArchiveProgress | null {
  return progress ? { ...progress } : null;
}

export interface ArchivePassResult {
  archived: number;
  freedBytes: number;
  kept: number;
  skipped: number;
}

/**
 * One pass over every install: archive everything that is ready. Callers start it without waiting
 * on it; a pass already running makes a second call return null at once.
 */
export async function archiveOldLogs(
  store: Store,
  installs: InstallInfo[],
  log: (msg: string) => void = () => {},
  opts: { now?: number } = {},
): Promise<ArchivePassResult | null> {
  if (busy) return null;
  const settings = archiveSettings(store);
  if (!settings.enabled) return null;
  busy = true;
  const res: ArchivePassResult = { archived: 0, freedBytes: 0, kept: 0, skipped: 0 };
  try {
    const todo = archiveCandidates(store, installs, settings.days, opts.now ?? Date.now()).sort(
      (a, b) => a.mtimeMs - b.mtimeMs,
    );
    const p: ArchiveProgress = {
      kind: 'zip',
      files: todo.length,
      filesDone: 0,
      bytes: todo.reduce((a, f) => a + 2 * f.bytes, 0),
      bytesDone: 0,
      current: null,
      startedAt: Date.now(),
    };
    if (todo.length > 0) progress = p;
    for (const file of todo) {
      p.current = basename(file.path);
      const before = p.bytesDone;
      const out = await archiveLog(file, (n) => {
        // never run past this file's share, whichever path archiveLog took
        p.bytesDone = Math.min(before + 2 * file.bytes, p.bytesDone + n);
      });
      p.bytesDone = before + 2 * file.bytes;
      p.filesDone++;
      if (out.action === 'archived') {
        // Keep the live install list in step, so pages show the zip before the next discovery.
        file.archive = out.archive;
        res.archived++;
        res.freedBytes += file.bytes - out.zipBytes;
        const mb = (n: number): string => `${(n / 1048576).toFixed(1)} MB`;
        log(`  archive: ${basename(file.path)} -> ${ARCHIVE_DIR}/ (${mb(file.bytes)} -> ${mb(out.zipBytes)})`);
      } else if (out.action === 'kept-original') {
        res.kept++;
        log(`  archive: zipped ${basename(file.path)} but could not remove it (${out.reason}); will retry`);
      } else {
        res.skipped++;
        log(`  archive: left ${basename(file.path)} alone (${out.reason})`);
      }
    }
    store.setMeta('logs.archive.last_ms', String(Date.now()));
    store.setMeta('logs.archive.result', JSON.stringify({ at: Date.now(), ...res }));
    return res;
  } finally {
    busy = false;
    progress = null;
  }
}

/** Whether an enabled archive is due for a pass. */
export function archiveDue(store: Store, now = Date.now()): boolean {
  if (!archiveSettings(store).enabled) return false;
  const last = Number(store.meta('logs.archive.last_ms') ?? 0);
  return now - last >= PASS_INTERVAL_MS;
}

export interface RestoreResult {
  restored: number;
  skipped: number;
}

/** Unzip one archived log back to its .txt, verify it, then remove the zip. */
export async function restoreLog(file: LogInfo, onBytes?: (n: number) => void): Promise<'restored' | string> {
  if (!file.archive) return 'not archived';
  if (existsSync(file.path)) return 'a log with that name is already there';
  const tmp = `${file.path}.partial`;
  tryUnlink(tmp);
  try {
    const entry = logEntry(file.archive);
    let size = 0;
    let crc = 0;
    const tap = new Transform({
      transform(chunk: Buffer, _enc, cb) {
        size += chunk.length;
        crc = crc32(chunk, crc);
        onBytes?.(chunk.length);
        cb(null, chunk);
      },
    });
    await pipeline(openZipEntry(file.archive, entry), tap, createWriteStream(tmp));
    if (size !== entry.size || crc >>> 0 !== entry.crc >>> 0) {
      tryUnlink(tmp);
      return 'the archive did not unzip cleanly';
    }
    const mtime = statSync(file.archive).mtime;
    renameSync(tmp, file.path);
    utimesSync(file.path, new Date(), mtime);
    tryUnlink(file.archive);
    return 'restored';
  } catch (err) {
    tryUnlink(tmp);
    return (err as Error).message;
  }
}

/**
 * Turn archiving off and put every archived log back as text. Zips a person made by hand next to
 * the logs are left alone: only PortalStone's own Archive folder is emptied.
 */
export async function restoreArchives(
  store: Store,
  installs: InstallInfo[],
  log: (msg: string) => void = () => {},
): Promise<RestoreResult | null> {
  if (busy) return null;
  busy = true;
  const res: RestoreResult = { restored: 0, skipped: 0 };
  try {
    saveArchiveSettings(store, { ...archiveSettings(store), enabled: false });
    const todo = installs.flatMap((i) =>
      i.flavors.flatMap((f) => f.logs.filter((l) => l.archive && basename(dirname(l.archive)) === ARCHIVE_DIR)),
    );
    const p: ArchiveProgress = {
      kind: 'restore',
      files: todo.length,
      filesDone: 0,
      bytes: todo.reduce((a, f) => a + f.bytes, 0),
      bytesDone: 0,
      current: null,
      startedAt: Date.now(),
    };
    if (todo.length > 0) progress = p;
    for (const file of todo) {
      const zip = file.archive!;
      p.current = basename(file.path);
      const before = p.bytesDone;
      const out = await restoreLog(file, (n) => {
        p.bytesDone = Math.min(before + file.bytes, p.bytesDone + n);
      });
      p.bytesDone = before + file.bytes;
      p.filesDone++;
      if (out === 'restored') {
        res.restored++;
        delete file.archive;
        file.mtimeMs = Math.round(statSync(file.path).mtimeMs);
      } else {
        res.skipped++;
        log(`  restore: left ${basename(zip)} (${out})`);
      }
    }
    for (const install of installs) {
      for (const flavor of install.flavors) removeEmptyArchiveDir(join(flavor.dir, 'Logs', ARCHIVE_DIR));
    }
    store.setMeta('logs.archive.result', JSON.stringify({ at: Date.now(), ...res }));
    log(`restore: ${res.restored} log(s) unzipped, ${res.skipped} left as zips`);
    return res;
  } finally {
    busy = false;
    progress = null;
  }
}

function removeEmptyArchiveDir(dir: string): void {
  try {
    // rmdirSync only ever removes an empty directory
    if (readdirSync(dir).length === 0) rmdirSync(dir);
  } catch {
    /* not there, or not empty */
  }
}
