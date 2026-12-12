#!/usr/bin/env node
/**
 * PortalStone agent (MVP).
 *
 *   tsx src/main.ts                # scan, serve http://127.0.0.1:48120, rescan every 60s
 *   tsx src/main.ts --open         # same, and open the browser
 *   tsx src/main.ts --lan          # also serve to the LAN, so a phone can reach /connect's QR code
 *   tsx src/main.ts --once         # scan and exit (for cron / a first look)
 *   tsx src/main.ts --install "D:/Blizzard/World of Warcraft"
 */
import { spawn } from 'node:child_process';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { discover, type InstallInfo } from './discover';
import { scan } from './scan';
import { archiveDue, archiveOldLogs } from './archive';
import type { Server } from 'node:http';
import { listening, rebindServer, startServer, type LanController, type UpdateController } from './server';
import {
  applyUpdate,
  checkForUpdate,
  failedUpdate,
  initialState,
  normalizeChannel,
  readInstallContext,
  type Channel,
  type UpdateState,
} from './update';
import { Store } from './store';
import { VERSION, isReleaseVersion } from '../../core/src/version';
import { selfCheck } from './selfcheck';
import { parseMembers, sampleTracked } from './tracking';
import { queryPool } from './query/pool';
import { sampleQueries } from './query/sample';
import { gradeAll } from './scorecards/evaluate';
import { itemIdsIn, refreshItemNames } from './items';
import { ensureSensorMetrics, readSensor } from './sensor';
import { lanAddresses, primaryLanAddress } from './net';

function arg(name: string, fallback: string | null = null): string | null {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? (process.argv[i + 1] ?? fallback) : fallback;
}

function flag(name: string): boolean {
  return process.argv.includes(`--${name}`);
}

function defaultDbPath(): string {
  const base =
    process.env.LOCALAPPDATA ?? process.env.XDG_DATA_HOME ?? join(homedir(), '.local', 'share');
  return join(base, 'PortalStone', 'portalstone.db');
}

function openBrowser(url: string): void {
  try {
    if (process.platform === 'win32') {
      spawn('cmd', ['/c', 'start', '""', url], { detached: true, stdio: 'ignore' }).unref();
    } else if (process.platform === 'darwin') {
      spawn('open', [url], { detached: true, stdio: 'ignore' }).unref();
    } else {
      spawn('xdg-open', [url], { detached: true, stdio: 'ignore' }).unref();
    }
  } catch {
    /* the URL is printed anyway */
  }
}

function describe(installs: InstallInfo[]): string {
  if (installs.length === 0) return '  (none)';
  return installs
    .map(
      (i) =>
        `  ${i.root}\n` +
        i.flavors
          .map((f) => `    ${f.name}: ${f.logs.length} log file(s), ${f.accounts.length} account(s)`)
          .join('\n'),
    )
    .join('\n');
}

async function main(): Promise<void> {
  const once = flag('once');
  const shouldOpen = flag('open') || flag('mvp');
  let force = flag('rebuild');
  const port = Number(arg('port', '48120'));
  const dbPath = arg('db', defaultDbPath()) ?? defaultDbPath();
  const installArg = arg('install');
  const extra = installArg ? [installArg] : [];

  // The updater's question to a downloaded build, before it replaces the installed one.
  if (flag('selfcheck')) {
    await selfCheck(dbPath);
    console.log(`selfcheck ok ${VERSION}`);
    return;
  }

  // Mutated in place on every scan so the diagnostics page always reflects the live filesystem.
  const installs: InstallInfo[] = discover(extra);
  console.log(`portalstone: found ${installs.length} install(s)`);
  console.log(describe(installs));
  if (installs.length === 0) {
    console.error(
      '\nNo World of Warcraft install found. Pass --install "<path>" or set PORTALSTONE_WOW_DIR.',
    );
    process.exit(1);
  }

  const store = new Store(dbPath);
  // Per-run ability detail cannot be derived from what an older database stored, so a schema bump
  // costs one full re-read rather than a table that is silently empty on the run page.
  const backfill = store.needsDetailBackfill();
  if (backfill) {
    console.log('portalstone: deriving per-run detail, re-reading logs once');
    force = true;
  }
  let last = { at: 0, entries: 0, errors: 0 };

  // Why each tracked series last failed to sample, so a steady-state reason (an uninstalled addon, a
  // deleted character) is logged once when it starts and once when it clears — not on every rescan.
  const trackedReason = new Map<number, string>();

  // The archive pass a scan started, so a one-shot run can let it finish before closing the store.
  let archivePass: Promise<unknown> = Promise.resolve();
  const runScan = async (): Promise<void> => {
    const t0 = Date.now();
    const fresh = discover(extra);
    if (fresh.length > 0) installs.splice(0, installs.length, ...fresh);
    const entries = await scan(store, installs, (m) => console.log(m), { force });
    last = { at: Date.now(), entries: entries.length, errors: entries.filter((e) => e.action === 'error').length };
    store.setMeta('last_scan_ms', String(last.at));
    const changed = entries.filter((e) => e.action === 'ingested').length;
    console.log(
      `scan: ${entries.length} log file(s), ${changed} updated, ${last.errors} error(s) · ${Date.now() - t0} ms`,
    );
    // Opt-in: zip logs that are old, finished and fully read. Hourly, and right after the setting
    // changes (the settings form also starts one). It runs beside the scan loop, not inside it, so
    // a first backlog of gigabytes never holds up a scan; the page shows its progress.
    if (archiveDue(store)) {
      archivePass = archiveOldLogs(store, installs, (m) => console.log(m))
        .then((a) => {
          if (a && a.archived + a.kept + a.skipped > 0) {
            console.log(`archive: ${a.archived} log(s) zipped, ${Math.round(a.freedBytes / 1e6)} MB freed`);
          }
        })
        .catch((err) => console.warn(`  archive: ${(err as Error).message}`));
    }
    // Our own addon, when it is installed: seed the series a fresh install would otherwise make the
    // user pick by hand. Idempotent and cached, so it runs on every scan and costs one parse.
    const sensor = readSensor(installs);
    const seeded = ensureSensorMetrics(store, sensor);
    if (seeded.length > 0) console.log(`  sensor: now tracking ${seeded.length} new series — ${seeded.join(', ')}`);
    // Tracked SavedVariables properties are sampled per flush, so this is cheap when nothing moved.
    const samples = sampleTracked(store, installs);
    for (const s of samples.filter((r) => r.recorded)) {
      console.log(`  tracked: ${s.metric.label} = ${s.value} (${s.instances} instance${s.instances === 1 ? '' : 's'})`);
      trackedReason.delete(s.metric.id); // sampled now: a later failure is news again
    }
    for (const s of samples.filter((r) => !r.recorded && r.reason !== 'already stored for this flush')) {
      // Stay quiet while the reason is unchanged from last scan: a dead series must not reprint every
      // minute. A new or changed reason (and the first time one clears, above) still shows.
      if (trackedReason.get(s.metric.id) === s.reason) continue;
      trackedReason.set(s.metric.id, s.reason!);
      console.log(`  tracked: ${s.metric.label} not sampled — ${s.reason}`);
    }
    // Saved queries: also once per flush, in the query worker so a slow one cannot stall the scan.
    for (const r of await sampleQueries(store, installs, queryPool())) {
      const key = -r.query.id; // negative ids keep queries apart from tracked metrics in the same map
      if (r.recorded) {
        console.log(`  query: ${r.query.name} = ${r.value ?? r.query.kind}`);
        trackedReason.delete(key);
      } else if (r.reason !== 'already stored for this flush' && trackedReason.get(key) !== r.reason) {
        trackedReason.set(key, r.reason!);
        console.log(`  query: ${r.query.name} not sampled — ${r.reason}`);
      }
    }
    // Scorecards: grade what is new (and the newest occasion again, which may have grown).
    try {
      const graded = await gradeAll(store, installs, queryPool());
      if (graded > 0 && changed > 0) console.log(`  scorecards: ${graded} grade(s) updated`);
    } catch (err) {
      console.warn(`  scorecards: ${(err as Error).message}`);
    }
    // Item names are optional and cached: this only asks for ids still unknown, a few per scan.
    const itemIds = store
      .trackedMetrics()
      .filter((m) => m.kind === 'set')
      .flatMap((m) => itemIdsIn(parseMembers(store.latestSample(m.id)?.members)));
    if (itemIds.length > 0) {
      const names = await refreshItemNames(store, itemIds);
      if (names.added > 0) console.log(`  names: +${names.added} (${names.sources.join(', ') || 'cache'}), ${names.missing} still unknown`);
    }
  };

  // Update subsystem. The channel is remembered in the database; the install context (written by the
  // service installer beside the bundle) is present only for a real install, which is the one case
  // "Update & restart" can actually act — a dev run falls back to notify-only.
  const channel = normalizeChannel(store.meta('update.channel'));
  // Remember it, so a beta tester who updates to a stable build stays on beta. Not from a source run,
  // which can share the installed app's database and has no channel of its own.
  if (isReleaseVersion()) store.setMeta('update.channel', channel);
  const bundleDir = dirname(fileURLToPath(import.meta.url));
  const install = await readInstallContext(bundleDir);
  let updateState: UpdateState = initialState(channel, install !== null);
  const failed = install ? await failedUpdate(install.data) : null;
  if (failed) updateState = { ...updateState, apply: { phase: 'error', message: failed } };
  const refreshUpdate = async (ch: Channel = updateState.channel): Promise<void> => {
    updateState = await checkForUpdate(ch, updateState);
  };
  const updateController: UpdateController = {
    state: () => updateState,
    setChannel: async (ch) => {
      store.setMeta('update.channel', ch);
      // Drop the old offer first: if the check fails, it must not linger from the other choice.
      updateState = { ...updateState, channel: ch, latest: null };
      await refreshUpdate(ch);
    },
    recheck: async () => {
      await refreshUpdate();
    },
    apply: async () => {
      if (!install) return { ok: false, error: 'not an installed service — update via the installer' };
      const latest = updateState.latest;
      if (!latest) return { ok: false, error: 'no update available' };
      if (updateState.apply.phase !== 'idle' && updateState.apply.phase !== 'error') {
        return { ok: false, error: 'an update is already in progress' };
      }
      updateState = { ...updateState, apply: { phase: 'downloading' } };
      // Fire-and-forget: the response returns now, the banner polls, and the service restarts only
      // once the new build is verified and has passed its own startup check.
      void applyUpdate(install, latest, (phase, message) => {
        updateState = { ...updateState, apply: { phase, message } };
      }).catch((err) => {
        updateState = { ...updateState, apply: { phase: 'error', message: (err as Error).message } };
      });
      return { ok: true };
    },
  };

  // LAN serving is a persisted toggle (the /connect checkbox), bound at startup and re-bound live
  // when flipped. A stored choice wins; --lan is only the default the first time, before any toggle.
  const storedLan = store.meta('lan.enabled');
  const lanState: { enabled: boolean; addresses: string[] } = {
    enabled: storedLan === '1' ? true : storedLan === '0' ? false : flag('lan'),
    addresses: [],
  };
  lanState.addresses = lanState.enabled ? lanAddresses() : [];
  let server: Server | null = null;
  const lanController: LanController = {
    state: () => lanState,
    setEnabled: async (on) => {
      store.setMeta('lan.enabled', on ? '1' : '0');
      lanState.enabled = on;
      lanState.addresses = on ? lanAddresses() : [];
      if (!server) return;
      await rebindServer(server, port, on);
      const primary = primaryLanAddress(lanState.addresses);
      console.log(
        on
          ? `LAN serving on — http://${primary ?? '127.0.0.1'}:${port}/ (phone: http://127.0.0.1:${port}/connect)`
          : 'LAN serving off — bound to 127.0.0.1 only',
      );
    },
  };

  // Claim the port before scanning: a second agent should stop here, not after writing a full scan
  // into the database the first one is using.
  server = once
    ? null
    : startServer(store, installs, { port, dbPath, installs, lastScan: () => last, update: updateController, lan: lanController });
  if (server) {
    try {
      await listening(server, port);
    } catch (err) {
      console.error(`portalstone: ${(err as Error).message}`);
      store.close();
      process.exit(1);
    }
  }

  await runScan();
  // Every log has now had its re-read, including any that cannot be parsed: those would fail the
  // same way every start, and are read from the top again if they ever change. A scan that throws
  // never gets here, so an interrupted re-read is still repeated.
  if (backfill) store.markDetailSchema();
  // A --rebuild or a backfill is a one-time full re-read: clear the flag now so the 60s rescan loop
  // below reads incrementally (skipping unchanged logs) instead of re-reading every file forever.
  force = false;
  if (!server) {
    await archivePass;
    store.close();
    return;
  }

  const url = `http://127.0.0.1:${port}/`;
  console.log(`\nInterface: ${url}`);
  if (lanState.enabled) {
    const primary = primaryLanAddress(lanState.addresses);
    if (primary) {
      console.log(`LAN:       http://${primary}:${port}/  (phone: open ${url}connect for a QR code)`);
      for (const addr of lanState.addresses.filter((a) => a !== primary)) console.log(`           http://${addr}:${port}/`);
    } else {
      console.log('LAN:       on, but this machine has no network address right now.');
    }
  } else {
    console.log(`LAN:       off — open ${url}connect to turn it on and get a QR code for your phone`);
  }
  console.log(`Database:  ${dbPath}`);
  console.log('Rescanning every 60s. Ctrl+C to stop.\n');
  if (shouldOpen) openBrowser(url);

  const timer = setInterval(() => {
    runScan().catch((err) => console.error('scan failed:', err));
  }, 60_000);

  // Check for a newer release now and every six hours. Failures are swallowed inside checkForUpdate,
  // so an offline machine or a rate limit never disturbs the loop or the banner.
  void refreshUpdate().then(() => {
    if (updateState.latest) console.log(`update: v${updateState.latest.version} available (on v${updateState.current})`);
  });
  const updateTimer = setInterval(() => {
    void refreshUpdate();
  }, 6 * 60 * 60 * 1000);

  const shutdown = (): void => {
    clearInterval(timer);
    clearInterval(updateTimer);
    server.close();
    store.close();
    process.exit(0);
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
