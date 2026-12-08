/**
 * Runs scripts/updater.mjs the way an installed service launches it: detached, from a parent whose
 * working directory (inherited by the updater) is the install folder, and with no `serv` to call.
 * The builds are tiny fakes; scripts/smoke-release.mjs does the same with the real one.
 */
import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';

const UPDATER = fileURLToPath(new URL('../../../scripts/updater.mjs', import.meta.url));

/** Stands in for the service: starts the updater, then stays up until something ends it. */
const SERVICE = `
const { spawn } = require('node:child_process');
const [updater, target, from, ...extra] = process.argv.slice(1);
spawn(process.execPath, [updater, '--name', 'portalstone-test', '--target', target, '--from', from, ...extra],
  { detached: true, stdio: 'ignore' }).unref();
setTimeout(() => process.exit(0), 20000);
`;

const GOOD_BUILD = `console.log('selfcheck ok 2.0.0');`;
const BROKEN_BUILD = `throw new Error('broken release');`;

let root = '';
let service: ChildProcess | null = null;
let api: Server | null = null;

afterEach(async () => {
  if (service && service.exitCode === null && service.signalCode === null) {
    const gone = new Promise((resolve) => service!.once('exit', resolve));
    service.kill();
    await gone;
  }
  api?.close();
  api = null;
  // The updater may still be exiting, with its working directory inside root.
  await rm(root, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 });
});

/** Lay out an install of "old" and a staged build, then launch. `serving` is what the port reports. */
async function run(build: string, serving: string | null, extra: string[] = []) {
  root = mkdtempSync(join(tmpdir(), 'ps-updater-'));
  const target = join(root, 'install');
  const from = join(root, 'staging', 'build');
  mkdirSync(target, { recursive: true });
  mkdirSync(from, { recursive: true });
  let port = 1;
  if (serving) {
    api = createServer((_req, res) => res.end(JSON.stringify({ current: serving })));
    await new Promise<void>((resolve) => api!.listen(0, '127.0.0.1', resolve));
    port = (api.address() as AddressInfo).port;
  }
  const config = JSON.stringify({ port });
  writeFileSync(join(target, 'portalstone.mjs'), 'old');
  writeFileSync(join(target, 'install.json'), config);
  writeFileSync(join(from, 'portalstone.mjs'), build);
  // Stands for the launcher and runtime: in use during a real update, and not part of the build.
  writeFileSync(join(target, 'PortalStone.exe'), 'launcher');

  // Windows ignores the case of environment names, a spread copy does not: drop every spelling first,
  // or an inherited PROGRAMDATA wins and the test writes into the real one.
  const inherited = Object.entries(process.env).filter(([key]) => !/^(programdata|path)$/i.test(key));
  service = spawn(process.execPath, ['-e', SERVICE, UPDATER, target, from, ...extra], {
    cwd: target,
    env: {
      ...Object.fromEntries(inherited),
      ProgramData: root,
      PATH: '',
      PORTALSTONE_UPDATE_HEALTH_MS: '3000',
      PORTALSTONE_UPDATE_STABLE_MS: '300',
    },
    stdio: 'ignore',
  });

  const logFile = join(root, 'PortalStone', 'logs', 'updater.log');
  const resultFile = join(root, 'PortalStone', 'update-result.json');
  const read = (file: string): string => (existsSync(file) ? readFileSync(file, 'utf8') : '');
  return {
    entry: () => read(join(target, 'portalstone.mjs')),
    config: () => read(join(target, 'install.json')) === config,
    backedUp: (file: string) => existsSync(join(`${from}.bak`, file)),
    result: () => JSON.parse(read(resultFile) || 'null') as { ok: boolean; version: string | null } | null,
    until: async (text: string) => {
      await expect.poll(() => read(logFile), { timeout: 15_000, interval: 100 }).toContain(text);
    },
    /** true once the service has been ended */
    ended: () => service!.exitCode !== null || service!.signalCode !== null,
  };
}

describe('updater', () => {
  it('installs a good build, keeps the install config, and restarts the service', async () => {
    const u = await run(GOOD_BUILD, '2.0.0');
    await u.until('update to 2.0.0 complete');
    expect(u.entry()).toBe(GOOD_BUILD);
    expect(u.config()).toBe(true);
    expect(u.ended()).toBe(true);
    expect(u.result()).toMatchObject({ ok: true, version: '2.0.0' });
  }, 30_000);

  it('touches nothing when the new build fails its startup check', async () => {
    const u = await run(BROKEN_BUILD, null, ['--stay-on-failure']);
    await u.until('update not installed');
    await new Promise((r) => setTimeout(r, 300));
    expect(u.entry()).toBe('old');
    expect(u.ended()).toBe(false);
    expect(u.result()).toMatchObject({ ok: false });
  }, 30_000);

  it('restarts an older app after a failed check, so it stops saying "restarting"', async () => {
    const u = await run(BROKEN_BUILD, null);
    await u.until('update not installed');
    await expect.poll(() => u.ended(), { timeout: 5000 }).toBe(true);
    expect(u.entry()).toBe('old');
  }, 30_000);

  it('restores the previous build when the new one never answers', async () => {
    const u = await run(GOOD_BUILD, null);
    await u.until('previous build restored');
    expect(u.entry()).toBe('old');
    expect(u.config()).toBe(true);
    expect(u.result()).toMatchObject({ ok: false, version: '2.0.0' });
    expect(u.backedUp('portalstone.mjs')).toBe(true);
    expect(u.backedUp('PortalStone.exe')).toBe(false);
  }, 30_000);
});
