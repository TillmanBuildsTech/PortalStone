/**
 * Read-only discovery of World of Warcraft installs.
 *
 * Never writes to the game directory. Everything here is exists/readdir/stat (and reading a zip's
 * directory), and the only paths we ever open for writing live under the app's own data directory.
 * The one feature that does write there, opt-in log archiving, lives in archive.ts.
 */
import { existsSync, readdirSync, statSync } from 'node:fs';
import { basename, join } from 'node:path';
import { logEntry } from '../../core/src/zip';

export interface SavedVarFile {
  name: string;
  bytes: number;
  mtimeMs: number;
}

export interface AccountInfo {
  name: string;
  dir: string;
  savedVariables: SavedVarFile[];
}

export interface LogInfo {
  /** the log's own .txt path, kept even once it is archived: it is the log's identity in the store */
  path: string;
  /** uncompressed size */
  bytes: number;
  mtimeMs: number;
  /** the zip holding this log, when the .txt itself is gone */
  archive?: string;
}

/** Where archived logs go, inside the Logs folder. */
export const ARCHIVE_DIR = 'Archive';

export interface FlavorInfo {
  name: string;
  dir: string;
  logs: LogInfo[];
  accounts: AccountInfo[];
  /** installed addon folders that ship a .toc, so "installed" can be told from "configured" */
  addons: string[];
}

export interface InstallInfo {
  root: string;
  flavors: FlavorInfo[];
}

/**
 * Where WoW actually lives, as opposed to where the launcher says it does. The `Blizzard/`
 * parent is what this machine uses; the rest are the layouts seen on other people's PCs.
 */
const ROOT_HINTS = [
  'Blizzard/World of Warcraft',
  'World of Warcraft',
  'Games/World of Warcraft',
  'Program Files/World of Warcraft',
  'Program Files (x86)/World of Warcraft',
  'XboxGames/World of Warcraft',
];

function isFlavorDir(entry: string): boolean {
  return /^_.+_$/.test(entry);
}

export function isWowRoot(dir: string): boolean {
  try {
    return readdirSync(dir, { withFileTypes: true }).some((e) => e.isDirectory() && isFlavorDir(e.name));
  } catch {
    return false;
  }
}

export function candidateRoots(extra: string[] = []): string[] {
  const roots = new Set<string>();
  for (const p of extra) roots.add(p);
  const env = process.env.PORTALSTONE_WOW_DIR;
  if (env) roots.add(env);
  // An explicit --install (or env var) means "this install", not "this plus every drive".
  if (roots.size > 0) return [...roots];
  for (let c = 65; c <= 90; c++) {
    const drive = String.fromCharCode(c);
    for (const hint of ROOT_HINTS) roots.add(`${drive}:/${hint}`);
  }
  return [...roots];
}

function listLogs(flavorDir: string): LogInfo[] {
  const dir = join(flavorDir, 'Logs');
  if (!existsSync(dir)) return [];
  const out: LogInfo[] = [];
  const seen = new Set<string>();
  for (const name of readdirSync(dir)) {
    if (!/^WoWCombatLog.*\.txt$/i.test(name)) continue;
    const path = join(dir, name);
    try {
      const st = statSync(path);
      out.push({ path, bytes: st.size, mtimeMs: Math.round(st.mtimeMs) });
      seen.add(name.toLowerCase());
    } catch {
      /* file vanished mid-scan; ignore */
    }
  }
  // Zipped logs: PortalStone's own archive folder, and zips someone made by hand next to the logs.
  // A zip only stands in for its log when the .txt is gone; while both exist, the .txt is read.
  const zipDirs = [join(dir, ARCHIVE_DIR), dir];
  for (const zdir of zipDirs) {
    let names: string[];
    try {
      names = readdirSync(zdir);
    } catch {
      continue;
    }
    for (const name of names) {
      if (!/^WoWCombatLog.*\.zip$/i.test(name)) continue;
      const archive = join(zdir, name);
      try {
        const entry = logEntry(archive);
        const inner = basename(entry.name.replace(/\\/g, '/'));
        const txt = /^WoWCombatLog.*\.txt$/i.test(inner) ? inner : name.replace(/\.zip$/i, '.txt');
        if (seen.has(txt.toLowerCase())) continue;
        const st = statSync(archive);
        out.push({ path: join(dir, txt), bytes: entry.size, mtimeMs: Math.round(st.mtimeMs), archive });
        seen.add(txt.toLowerCase());
      } catch {
        /* not a zip we can read (or mid-write): leave it alone */
      }
    }
  }
  return out.sort((a, b) => b.mtimeMs - a.mtimeMs);
}

function listAccounts(flavorDir: string): AccountInfo[] {
  const dir = join(flavorDir, 'WTF', 'Account');
  if (!existsSync(dir)) return [];
  const out: AccountInfo[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const svDir = join(dir, entry.name, 'SavedVariables');
    const files: SavedVarFile[] = [];
    if (existsSync(svDir)) {
      for (const name of readdirSync(svDir)) {
        if (!/\.lua$/i.test(name)) continue;
        try {
          const st = statSync(join(svDir, name));
          if (st.size === 0) continue;
          files.push({ name, bytes: st.size, mtimeMs: Math.round(st.mtimeMs) });
        } catch {
          /* ignore */
        }
      }
    }
    files.sort((a, b) => b.bytes - a.bytes);
    out.push({ name: entry.name, dir: join(dir, entry.name), savedVariables: files });
  }
  return out;
}

function listAddonFolders(flavorDir: string): string[] {
  const dir = join(flavorDir, 'Interface', 'AddOns');
  if (!existsSync(dir)) return [];
  const out: string[] = [];
  try {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      try {
        const files = readdirSync(join(dir, entry.name));
        if (files.some((f) => f.toLowerCase().endsWith('.toc'))) out.push(entry.name);
      } catch {
        /* unreadable folder: skip it, never fail discovery */
      }
    }
  } catch {
    return [];
  }
  return out.sort();
}

export function scanFlavor(dir: string): FlavorInfo {
  return {
    name: basename(dir),
    dir,
    logs: listLogs(dir),
    accounts: listAccounts(dir),
    addons: listAddonFolders(dir),
  };
}

export function discover(extraRoots: string[] = []): InstallInfo[] {
  const seen = new Set<string>();
  const installs: InstallInfo[] = [];
  for (const root of candidateRoots(extraRoots)) {
    if (!existsSync(root) || seen.has(root.toLowerCase())) continue;
    if (!isWowRoot(root)) continue;
    seen.add(root.toLowerCase());
    const flavors: FlavorInfo[] = [];
    for (const entry of readdirSync(root, { withFileTypes: true })) {
      if (entry.isDirectory() && isFlavorDir(entry.name)) flavors.push(scanFlavor(join(root, entry.name)));
    }
    installs.push({ root, flavors });
  }
  return installs;
}
