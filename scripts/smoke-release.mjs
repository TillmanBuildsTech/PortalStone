#!/usr/bin/env node
/**
 * Prove the built release can run and can install itself, using the real files in dist/portalstone.
 * CI runs this on Windows before anything is published: `npm run build && npm run smoke`.
 *
 * A stand-in plays the old service and launches the built updater the way an app does; a small loop
 * plays serv, restarting on a non-zero exit with the real built app.
 */
import { spawn } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const built = join(resolve(dirname(fileURLToPath(import.meta.url)), '..'), 'dist', 'portalstone');
const root = mkdtempSync(join(tmpdir(), 'portalstone-smoke-'));
const target = join(root, 'install');
const from = join(root, 'staging', 'build');
const wow = join(root, 'wow');
const db = join(root, 'data', 'portalstone.db');

const port = await new Promise((done) => {
  const probe = createServer().listen(0, '127.0.0.1', () => {
    const { port: free } = probe.address();
    probe.close(() => done(free));
  });
});

// The bundled query worker answers a query on its own, before anything else is tested.
{
  const { Worker } = await import('node:worker_threads');
  const lua = join(root, 'Smoke.lua');
  writeFileSync(lua, 'SmokeDB = { ["chars"] = { ["A"] = { ["money"] = 3 }, ["B"] = { ["money"] = 4 } } }\n');
  const w = new Worker(join(built, 'query-worker.mjs'));
  const res = await new Promise((done, fail) => {
    const t = setTimeout(() => fail(new Error('query worker did not answer')), 10_000);
    w.once('message', (m) => { clearTimeout(t); done(m.res); });
    w.once('error', fail);
    w.postMessage({ id: 1, req: { expression: '$sum(SmokeDB.chars.*.money)', files: [{ path: lua, account: 'X', mtimeMs: 1, bytes: 80 }], accounts: 'combine', hidden: [] } });
  });
  await w.terminate();
  if (!res?.ok || res.result !== 7) {
    console.error('smoke: query worker FAILED', res);
    process.exit(1);
  }
  console.log('smoke: the bundled query worker runs queries');
}

mkdirSync(join(wow, '_retail_'), { recursive: true });
cpSync(built, target, { recursive: true });
cpSync(built, from, { recursive: true });
writeFileSync(join(target, 'install.json'), JSON.stringify({ name: 'portalstone-smoke', target, port, db }));

// Drop every spelling of ProgramData first: a spread copy of the environment is case-sensitive.
const inherited = Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^programdata$/i.test(key)));
const env = { ...inherited, ProgramData: root, PORTALSTONE_UPDATE_STABLE_MS: '5000' };
const OLD_SERVICE = `
const { spawn } = require('node:child_process');
const [target, from] = process.argv.slice(1);
spawn(process.execPath, [from + '/updater.mjs', '--name', 'portalstone-smoke', '--target', target, '--from', from],
  { detached: true, stdio: 'ignore' }).unref();
setInterval(() => {}, 1000);
`;

let app = null;
let finished = false;
function supervise(args) {
  app = spawn(process.execPath, args, { cwd: target, env, stdio: 'inherit' });
  app.on('exit', (code) => {
    if (finished || code === 0) return;
    supervise([join(target, 'portalstone.mjs'), '--install', wow, '--db', db, '--port', String(port)]);
  });
}
supervise(['-e', OLD_SERVICE, target, from]);

let result = null;
for (let i = 0; i < 180 && !result; i++) {
  await new Promise((r) => setTimeout(r, 1000));
  try {
    result = JSON.parse(readFileSync(join(root, 'PortalStone', 'update-result.json'), 'utf8'));
  } catch {
    /* not finished */
  }
}
finished = true;
app.kill();
if (!result?.ok) {
  console.error('smoke: FAILED', result ?? 'no result');
  try {
    console.error(readFileSync(join(root, 'PortalStone', 'logs', 'updater.log'), 'utf8'));
  } catch {
    /* no log */
  }
  process.exit(1);
}
console.log(`smoke: v${result.version} installed over a running service and stayed up`);
// The app and updater may still be exiting, with their working directory inside root. Give them a
// moment, and do not fail a passed run over a temp folder.
await new Promise((r) => setTimeout(r, 3000));
try {
  rmSync(root, { recursive: true, force: true, maxRetries: 20, retryDelay: 250 });
} catch (err) {
  console.warn(`smoke: left ${root} behind (${err.code})`);
}
