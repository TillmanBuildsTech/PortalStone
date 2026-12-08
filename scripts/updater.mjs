#!/usr/bin/env node
/**
 * Install a freshly downloaded PortalStone build over the running one, and undo it if it will not run.
 *
 * This is shipped inside each release and launched — detached — by the running service when the user
 * clicks "Update & restart". The service that launches it is the *old* build, so the command line
 * here has to stay compatible with every release still in the field.
 *
 *   node updater.mjs --name <service> --target <install dir> --from <extracted build dir>
 *                    [--stay-on-failure]
 *
 * Steps. Nothing installed is touched before step 3.
 *   1. run the new build's self-check against a copy of the user's database
 *   2. back up the database and the install folder
 *   3. copy the new files over the old, the entry point last
 *   4. end the app that launched us; PortalStone.exe (or serv, on older installs) starts it again
 *   5. wait for the new version to answer, steadily. If it does not, put the old files back and
 *      restart again.
 *
 * It never calls `serv` and never renames the install folder, which is a live working directory.
 * Neither supervisor kills the app's descendants when the app exits, which is what lets this process
 * outlive the restart in step 4 and judge the result.
 *
 * There is no dev tooling here: a release carries plain node and this file.
 */
import { execFileSync } from 'node:child_process';
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

function arg(name, fallback = null) {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? (process.argv[i + 1] ?? fallback) : fallback;
}

const name = arg('name', 'portalstone');
const target = arg('target');
const from = arg('from');
/** Set by an app that notices this process exiting and shows the failure itself. */
const stayOnFailure = process.argv.includes('--stay-on-failure');

/** What setup recorded about this install. */
function readInstall() {
  try {
    return JSON.parse(readFileSync(join(target, 'install.json'), 'utf8').replace(/^\uFEFF/, ''));
  } catch {
    return {};
  }
}

const installed = target ? readInstall() : {};
// Older service installs recorded no data folder.
const dataDir = installed.data || join(process.env.ProgramData ?? 'C:\\ProgramData', 'PortalStone');
const logFile = join(dataDir, 'logs', 'updater.log');
const resultFile = join(dataDir, 'update-result.json');
const ENTRY = 'portalstone.mjs';
// Overridable so tests do not take minutes.
const HEALTH_TIMEOUT = Number(process.env.PORTALSTONE_UPDATE_HEALTH_MS) || 5 * 60_000;
const STABLE_FOR = Number(process.env.PORTALSTONE_UPDATE_STABLE_MS) || 30_000;

if (!target || !from) {
  process.stderr.write('updater: --target and --from are required\n');
  process.exit(2);
}

function log(line) {
  const stamped = `${new Date().toISOString()} ${line}\n`;
  try {
    mkdirSync(dirname(logFile), { recursive: true });
    writeFileSync(logFile, stamped, { flag: 'a' });
  } catch {
    /* logging is best-effort */
  }
  process.stdout.write(stamped);
}

/** What happened, for the app to show. */
function record(ok, version, message) {
  try {
    mkdirSync(dataDir, { recursive: true });
    writeFileSync(resultFile, JSON.stringify({ ok, version, message, at: Date.now() }));
  } catch (err) {
    log(`could not record the result: ${err.message}`);
  }
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function backupDatabase(db) {
  // Beside the original, so the user's data never moves somewhere more widely readable.
  const copy = `${db}.pre-update`;
  rmSync(copy, { force: true });
  const live = new DatabaseSync(db, { timeout: 5000 });
  try {
    live.prepare('VACUUM INTO ?').run(copy);
  } finally {
    live.close();
  }
}

function filesIn(dir) {
  return readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => relative(dir, join(entry.parentPath, entry.name)));
}

/**
 * Keep a copy of every installed file the new build replaces, and only those: the folder also holds
 * the launcher and the Node.js running this, which are in use and could not be written back.
 */
function backup(build, dest) {
  rmSync(dest, { recursive: true, force: true });
  mkdirSync(dest, { recursive: true });
  for (const file of filesIn(build)) {
    if (!existsSync(join(target, file))) continue;
    mkdirSync(dirname(join(dest, file)), { recursive: true });
    copyFileSync(join(target, file), join(dest, file));
  }
}

/**
 * Copy a build's files into place one at a time, each replaced in a single rename, the entry point
 * last: an interruption leaves a whole old or a whole new program, never half of one. Files the build
 * does not ship (service.yaml, install.json) are left alone.
 */
async function place(source, dest) {
  const files = filesIn(source).sort((a, b) => Number(a === ENTRY) - Number(b === ENTRY));
  for (const file of files) {
    const to = join(dest, file);
    mkdirSync(dirname(to), { recursive: true });
    copyFileSync(join(source, file), `${to}.new`);
    // A virus scanner can hold a file for a moment.
    for (let attempt = 1; ; attempt++) {
      try {
        renameSync(`${to}.new`, to);
        break;
      } catch (err) {
        if (attempt >= 10) throw err;
        await sleep(500);
      }
    }
  }
}

function endService() {
  try {
    process.kill(process.ppid);
  } catch (err) {
    log(`could not stop the service (${err.message}); restart it to finish`);
  }
}

/** Has `version` answered without a break for long enough to trust it? */
async function healthy(port, version) {
  const deadline = Date.now() + HEALTH_TIMEOUT;
  let since = null;
  while (Date.now() < deadline) {
    let ok = false;
    try {
      const res = await fetch(`http://127.0.0.1:${port}/api/update`, { signal: AbortSignal.timeout(5000) });
      ok = (await res.json()).current === version;
    } catch {
      /* not up */
    }
    since = ok ? (since ?? Date.now()) : null;
    if (since !== null && Date.now() - since >= STABLE_FOR) return true;
    await sleep(Math.min(1000, STABLE_FOR));
  }
  return false;
}

/**
 * Make the supervisor run what is now on disk. A build that is hung has to be ended. On an older
 * service install, one that exited cleanly also left the service stopped, so start it.
 */
function restartRestored() {
  if (process.platform !== 'win32') return;
  const system = join(process.env.SystemRoot ?? 'C:\\Windows', 'System32');
  try {
    execFileSync(
      join(system, 'WindowsPowerShell', 'v1.0', 'powershell.exe'),
      [
        '-NoProfile',
        '-Command',
        `Get-CimInstance Win32_Process -Filter "Name='node.exe'" | Where-Object { $_.CommandLine -and $_.CommandLine.Contains($env:PS_ENTRY) } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force }`,
      ],
      { env: { ...process.env, PS_ENTRY: join(target, ENTRY) }, stdio: 'ignore', windowsHide: true },
    );
  } catch (err) {
    log(`could not end the failed build: ${err.message}`);
  }
  try {
    execFileSync(join(system, 'sc.exe'), ['start', name], { stdio: 'ignore', windowsHide: true });
  } catch {
    /* already running, or waiting to restart */
  }
}

/** Give up, with the installed build as it was. */
function abort(version, reason) {
  log(`update not installed: ${reason}`);
  record(false, version, `${reason} The installed version was kept.`);
  process.exitCode = 1;
  // An older app cannot tell that this process ended, and would show "restarting" for good.
  if (!stayOnFailure) endService();
}

async function main() {
  log(`updating ${target} from ${from}`);
  if (!installed.port) log('no readable install.json; using defaults');
  const port = Number(installed.port) || 48120;
  const db = installed.db || null;

  let version = null;
  try {
    const args = [join(from, ENTRY), '--selfcheck', ...(db ? ['--db', db] : [])];
    const out = execFileSync(process.execPath, args, {
      cwd: from,
      encoding: 'utf8',
      timeout: 3 * 60_000,
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
    });
    version = /^selfcheck ok (\S+)/m.exec(out)?.[1] ?? null;
    if (!version) throw new Error('it did not report a version');
  } catch (err) {
    log(String(err.stderr || err.message).trim());
    return abort(version, 'The new version failed its startup check.');
  }
  log(`${version} passed its startup check`);

  const bak = `${from}.bak`;
  try {
    if (db && existsSync(db)) backupDatabase(db);
    backup(from, bak);
  } catch (err) {
    return abort(version, `Could not make a backup (${err.message}).`);
  }

  try {
    await place(from, target);
  } catch (err) {
    log(`copy failed: ${err.message}`);
    try {
      await place(bak, target);
    } catch (restoreErr) {
      log(`rollback failed: ${restoreErr.message}; the old files are in ${bak}`);
    }
    return abort(version, `Could not copy the new files (${err.message}).`);
  }

  log('new build in place; restarting the service');
  endService();

  if (await healthy(port, version)) {
    record(true, version, 'installed');
    log(`update to ${version} complete`);
    return;
  }

  log(`${version} did not stay up; restoring the previous build`);
  process.exitCode = 1;
  try {
    await place(bak, target);
    // Recorded before the restart, so the restored app reads it as it starts.
    record(false, version, 'The new version did not start, so the previous one was restored.');
    restartRestored();
    log('previous build restored');
  } catch (err) {
    record(false, version, 'The new version did not start, and restoring the previous one failed.');
    log(`rollback failed: ${err.message}; the old files are in ${bak}`);
  }
}

main().catch((err) => {
  log(`unexpected failure: ${err.stack ?? err.message}`);
  process.exitCode = 1;
  if (!stayOnFailure) endService();
});
