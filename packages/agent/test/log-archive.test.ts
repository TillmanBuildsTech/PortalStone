import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { archiveLog, archiveOldLogs, archiveProgress, archiveSettings, archiveSummary, restoreArchives, saveArchiveSettings } from '../src/archive';
import { scanFlavor, type InstallInfo } from '../src/discover';
import { progressText } from '../src/ui/pages/diagnostics';
import { scan } from '../src/scan';
import { Store } from '../src/store';
import { makeLog } from '../../core/src/testing/makeLog';
import { readZipEntries, readZipEntryRange, verifyZipEntry, writeZip } from '../../core/src/zip';

const DAY = 86_400_000;

/** A WoW flavor folder with the given logs, each `ageDays` old. */
function flavor(logs: { name: string; ageDays: number; text?: string }[], now = Date.now()) {
  const root = mkdtempSync(join(tmpdir(), 'portalstone-archive-'));
  const dir = join(root, '_forever_');
  const logDir = join(dir, 'Logs');
  mkdirSync(logDir, { recursive: true });
  logs.forEach((l, i) => {
    const path = join(logDir, l.name);
    const text =
      l.text ??
      makeLog({
        format: 'forever',
        playerDamage: [1000 + i, 1100, 1200, 1300, 1400],
        zone: { id: 1, name: 'The Barrens' },
      });
    writeFileSync(path, text);
    const t = new Date(now - l.ageDays * DAY);
    utimesSync(path, t, t);
  });
  const installs = (): InstallInfo[] => [{ root, flavors: [scanFlavor(dir)] }];
  const store = new Store(join(root, 'db.sqlite'));
  return { root, dir, logDir, installs, store };
}

describe('zip', () => {
  it('round-trips a log and can read any byte range back out of it', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'portalstone-zip-'));
    const src = join(dir, 'WoWCombatLog-x.txt');
    const text = makeLog({ format: 'forever', playerDamage: Array.from({ length: 400 }, (_, i) => 1000 + i) });
    writeFileSync(src, text);
    const zip = join(dir, 'x.zip');
    const written = await writeZip(src, zip, 'WoWCombatLog-x.txt', Date.now());
    expect(written.size).toBe(Buffer.byteLength(text));
    expect(written.compressedSize).toBeLessThan(written.size);

    const [entry] = readZipEntries(zip);
    expect(entry).toMatchObject({ name: 'WoWCombatLog-x.txt', method: 8, size: written.size, crc: written.crc });
    expect((await verifyZipEntry(zip)).crc).toBe(written.crc);

    const read = async (start: number, max: number) => {
      const parts: Buffer[] = [];
      for await (const c of readZipEntryRange(zip, start, max)) parts.push(c);
      return Buffer.concat(parts).toString('utf8');
    };
    expect(await read(0, 0)).toBe(text);
    expect(await read(100, 0)).toBe(text.slice(100));
    expect(await read(100, 50)).toBe(text.slice(100, 150));
  });

  it('refuses a damaged archive', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'portalstone-zip-bad-'));
    const src = join(dir, 'a.txt');
    writeFileSync(src, 'x'.repeat(10_000) + 'y'.repeat(10_000));
    const zip = join(dir, 'a.zip');
    await writeZip(src, zip, 'a.txt', Date.now());
    const bytes = readFileSync(zip);
    bytes[40] = bytes[40]! ^ 0xff; // inside the deflate data
    writeFileSync(zip, bytes);
    await expect(verifyZipEntry(zip)).rejects.toThrow();
  });
});

describe('log archiving', () => {
  it('is off until switched on', async () => {
    const f = flavor([
      { name: 'WoWCombatLog-111226_172753.txt', ageDays: 20 },
      { name: 'WoWCombatLog-121126_200009.txt', ageDays: 0 },
    ]);
    await scan(f.store, f.installs());
    expect(archiveSettings(f.store)).toEqual({ enabled: false, days: 7 });
    expect(await archiveOldLogs(f.store, f.installs())).toBeNull();
    expect(readdirSync(f.logDir)).not.toContain('Archive');
    f.store.close();
  });

  it('zips only old, fully read logs, and the scanner keeps reading them', async () => {
    const f = flavor([
      { name: 'WoWCombatLog-111226_172753.txt', ageDays: 20 }, // old and read: archived
      { name: 'WoWCombatLog-112026_195425.txt', ageDays: 10 }, // old and read: archived
      { name: 'WoWCombatLog-120826_093608.txt', ageDays: 3 }, // younger than the limit
      { name: 'WoWCombatLog-121126_200009.txt', ageDays: 0 }, // the active log
    ]);
    await scan(f.store, f.installs());
    const before = f.store.totals();
    // A log the scanner has never read is not touched, however old it is.
    const unread = join(f.logDir, 'WoWCombatLog-110126_120000.txt');
    writeFileSync(unread, makeLog({ format: 'forever', playerDamage: [500, 600, 700, 800, 900], zone: { id: 1, name: 'The Barrens' } }));
    utimesSync(unread, new Date(Date.now() - 30 * DAY), new Date(Date.now() - 30 * DAY));

    expect(archiveSummary(f.store, f.installs(), 7)).toMatchObject({ logs: 5, archived: 0, eligible: 2 });

    saveArchiveSettings(f.store, { enabled: true, days: 7 });
    const res = await archiveOldLogs(f.store, f.installs());
    expect(res).toMatchObject({ archived: 2, kept: 0, skipped: 0 });
    expect(res!.freedBytes).toBeGreaterThan(0);

    expect(readdirSync(join(f.logDir, 'Archive')).sort()).toEqual([
      'WoWCombatLog-111226_172753.zip',
      'WoWCombatLog-112026_195425.zip',
    ]);
    expect(existsSync(join(f.logDir, 'WoWCombatLog-111226_172753.txt'))).toBe(false);
    expect(existsSync(join(f.logDir, 'WoWCombatLog-120826_093608.txt'))).toBe(true);
    expect(existsSync(join(f.logDir, 'WoWCombatLog-121126_200009.txt'))).toBe(true);
    expect(existsSync(unread)).toBe(true);
    // No temporary files are left behind.
    expect(readdirSync(join(f.logDir, 'Archive')).some((n) => n.endsWith('.partial'))).toBe(false);

    // Discovery lists the zip under the log's own path, with its original size and timestamp.
    const installs = f.installs();
    const zipped = installs[0]!.flavors[0]!.logs.find((l) => l.archive);
    expect([join(f.logDir, 'WoWCombatLog-111226_172753.txt'), join(f.logDir, 'WoWCombatLog-112026_195425.txt')]).toContain(
      zipped?.path,
    );
    expect(zipped?.bytes).toBe(f.store.logState(zipped!.path)?.bytes);

    // An archived log is not re-read on the next pass...
    const again = await scan(f.store, installs);
    expect(again.filter((e) => e.path.includes('111226') || e.path.includes('112026')).map((e) => e.action)).toEqual([
      'skipped',
      'skipped',
    ]);
    // ...but a full re-read (after an update) reads it out of the zip and finds the same sessions.
    await scan(f.store, f.installs(), () => {}, { force: true });
    const after = f.store.totals();
    expect(after.sessions).toBe(before.sessions + 1); // + the unread log, now read
    f.store.close();
  });

  it('puts everything back with restore, byte for byte, and turns archiving off', async () => {
    const f = flavor([
      { name: 'WoWCombatLog-111226_172753.txt', ageDays: 20 },
      { name: 'WoWCombatLog-121126_200009.txt', ageDays: 0 },
    ]);
    const original = join(f.logDir, 'WoWCombatLog-111226_172753.txt');
    const text = readFileSync(original);
    const mtime = Math.round(statSync(original).mtimeMs);
    await scan(f.store, f.installs());
    saveArchiveSettings(f.store, { enabled: true, days: 7 });
    await archiveOldLogs(f.store, f.installs());
    expect(existsSync(original)).toBe(false);

    const res = await restoreArchives(f.store, f.installs());
    expect(res).toEqual({ restored: 1, skipped: 0 });
    expect(readFileSync(original).equals(text)).toBe(true);
    expect(Math.round(statSync(original).mtimeMs)).toBe(mtime);
    expect(existsSync(join(f.logDir, 'Archive'))).toBe(false);
    expect(archiveSettings(f.store).enabled).toBe(false);
    // Same file, same size and time: the scanner sees nothing to re-read.
    expect((await scan(f.store, f.installs())).map((e) => e.action)).toEqual(['skipped', 'skipped']);
    f.store.close();
  });

  it('never removes a log when an archive of the same name holds something else', async () => {
    const f = flavor([
      { name: 'WoWCombatLog-111226_172753.txt', ageDays: 20 },
      { name: 'WoWCombatLog-121126_200009.txt', ageDays: 0 },
    ]);
    const other = join(f.root, 'other.txt');
    writeFileSync(other, 'not this log');
    mkdirSync(join(f.logDir, 'Archive'));
    await writeZip(other, join(f.logDir, 'Archive', 'WoWCombatLog-111226_172753.zip'), 'WoWCombatLog-111226_172753.txt', Date.now());

    const log = f.installs()[0]!.flavors[0]!.logs.find((l) => l.path.includes('111226') && !l.archive)!;
    const out = await archiveLog(log);
    expect(out.action).toBe('skipped');
    expect(existsSync(log.path)).toBe(true);
    f.store.close();
  });

  it('reads a hand-made zip next to the logs once its text file is gone', async () => {
    const f = flavor([{ name: 'WoWCombatLog-121126_200009.txt', ageDays: 0 }]);
    const src = join(f.root, 'WoWCombatLog-111226_172753.txt');
    writeFileSync(src, makeLog({ format: 'forever', playerDamage: [1000, 1100, 1200, 1300, 1400], zone: { id: 1, name: 'The Barrens' } }));
    await writeZip(src, join(f.logDir, 'WoWCombatLog-111226_172753.zip'), 'WoWCombatLog-111226_172753.txt', Date.now() - 20 * DAY);
    const logs = f.installs()[0]!.flavors[0]!.logs;
    expect(logs.map((l) => [l.path.endsWith('WoWCombatLog-111226_172753.txt'), !!l.archive])).toContainEqual([true, true]);
    const entries = await scan(f.store, f.installs());
    expect(entries.map((e) => e.action)).toEqual(['ingested', 'ingested']);
    f.store.close();
  });

  it('reports progress while a pass runs, and nothing once it is done', async () => {
    const f = flavor([
      { name: 'WoWCombatLog-111226_172753.txt', ageDays: 20 },
      { name: 'WoWCombatLog-112026_195425.txt', ageDays: 10 },
      { name: 'WoWCombatLog-121126_200009.txt', ageDays: 0 },
    ]);
    await scan(f.store, f.installs());
    saveArchiveSettings(f.store, { enabled: true, days: 7 });
    const pass = archiveOldLogs(f.store, f.installs());
    // The pass sets its progress before its first await, so a page rendered right after Save shows it.
    const p = archiveProgress();
    expect(p).toMatchObject({ kind: 'zip', files: 2, filesDone: 0 });
    expect(progressText(p!)).toMatch(/^Zipping log 1 of 2 · /);
    // A second pass while one runs is refused, not queued.
    expect(await archiveOldLogs(f.store, f.installs())).toBeNull();
    await pass;
    expect(archiveProgress()).toBeNull();
    f.store.close();
  });
});
