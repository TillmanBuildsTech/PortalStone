#!/usr/bin/env node
/**
 * Release build: the agent as one ES module plus the static files it serves, ready to run on a bare
 * Node — no tsx, no typescript, no node_modules.
 *
 *   npm run build
 *   node dist/portalstone/portalstone.mjs --once      # no dev tooling involved
 *
 * Output (dist/portalstone/) is self-contained apart from `node` itself:
 *
 *   portalstone.mjs         bundled agent + core, sourcemap beside it
 *   assets/                 dashboard builder, grid skin, vendored gridstack (served as-is)
 *   portalstone.cmd         convenience launcher for a console run
 *   service.yaml            written by `npm run service:install`, not here
 *
 * Node 24+ is required at runtime: the store is built on `node:sqlite`, which is why there is no
 * native dependency to carry and nothing to compile on install.
 */
import { build } from 'esbuild';
import { cp, mkdir, rm, stat, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { resolveVersion } from './lib/version.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const outDir = join(root, 'dist', 'portalstone');
const assetsDir = join(outDir, 'assets');
const require = createRequire(join(root, 'package.json'));

const kb = (bytes) => `${(bytes / 1024).toFixed(1)} KB`;

// The version baked into the bundle, resolved the same way the addon package resolves its own (see
// scripts/lib/version.mjs) so the two downloads a release ships always carry the same number.
const version = await resolveVersion(root);

async function sizeOf(path) {
  try {
    return (await stat(path)).size;
  } catch {
    return 0;
  }
}

await rm(outDir, { recursive: true, force: true });
await mkdir(assetsDir, { recursive: true });

const result = await build({
  entryPoints: [join(root, 'packages/agent/src/main.ts')],
  outfile: join(outDir, 'portalstone.mjs'),
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node24',
  sourcemap: 'linked',
  legalComments: 'none',
  logLevel: 'warning',
  metafile: true,
  // Stamp the version in so the running build knows what it is (see packages/core/src/version.ts).
  define: { __PORTALSTONE_VERSION__: JSON.stringify(version) },
});

// The query worker runs in its own thread (packages/agent/src/query/pool.ts), so it is its own file
// beside the bundle: a user's query can be killed without taking the app down with it.
const worker = await build({
  entryPoints: [join(root, 'packages/agent/src/query/worker.ts')],
  outfile: join(outDir, 'query-worker.mjs'),
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node24',
  sourcemap: 'linked',
  legalComments: 'none',
  logLevel: 'warning',
  metafile: true,
});

/**
 * The server reads these off disk at startup rather than importing them: two of them are vendored
 * from node_modules, and the dashboard builder is a browser script that must not be bundled.
 */
const staticFiles = {
  'dashboard.js': join(root, 'packages/agent/src/ui/assets/dashboard.js'),
  'dashboard.css': join(root, 'packages/agent/src/ui/assets/dashboard.css'),
  'addons.js': join(root, 'packages/agent/src/ui/assets/addons.js'),
  'addons.css': join(root, 'packages/agent/src/ui/assets/addons.css'),
  'scorecard.js': join(root, 'packages/agent/src/ui/assets/scorecard.js'),
  'scorecard.css': join(root, 'packages/agent/src/ui/assets/scorecard.css'),
  'costs.css': join(root, 'packages/agent/src/ui/assets/costs.css'),
  'backdrop-forever.webp': join(root, 'packages/agent/src/ui/assets/backdrop-forever.webp'),
  'gridstack-all.js': require.resolve('gridstack/dist/gridstack-all.js'),
  'gridstack.min.css': require.resolve('gridstack/dist/gridstack.min.css'),
};

// The app icon set (favicon, touch and PWA icons), served from the same folder.
// Keep in step with ICON_FILES in packages/agent/src/server.ts (a test checks).
for (const name of ['portalstone.ico', 'apple-touch-icon.png', 'pwa-192.png', 'portalstone-512.png', 'pwa-maskable-512.png'])
  staticFiles[name] = join(root, 'assets/brand/icons', name);

const assetLines = [];
for (const [name, from] of Object.entries(staticFiles)) {
  const to = join(assetsDir, name);
  await cp(from, to);
  assetLines.push(`  assets/${name.padEnd(20)} ${kb(await sizeOf(to))}`);
}

// The self-updater ships with every build: the running service launches it (from a staging copy)
// to swap this folder for a newer one. It is plain node, copied as-is.
await cp(join(root, 'scripts', 'updater.mjs'), join(outDir, 'updater.mjs'));

// The license and the third-party notices travel with every copy of the app.
for (const f of ['LICENSE', 'THIRD-PARTY-NOTICES.md']) await cp(join(root, f), join(outDir, f));

// A console launcher, so a first look after building does not need the full node invocation.
await writeFile(
  join(outDir, 'portalstone.cmd'),
  [
    '@echo off',
    'rem Double-click to run PortalStone and open it in your browser.',
    'rem Arguments replace that default and pass through, e.g. --once or --port 49000.',
    'setlocal',
    'if "%~1"=="" (node "%~dp0portalstone.mjs" --open) else (node "%~dp0portalstone.mjs" %*)',
    'rem Keep the window open on a failure (no Node, no game found) so the message can be read.',
    'if errorlevel 1 pause',
    '',
  ].join('\r\n'),
);

const bundleBytes = await sizeOf(join(outDir, 'portalstone.mjs'));
const mapBytes = await sizeOf(join(outDir, 'portalstone.mjs.map'));
const modules = Object.keys(result.metafile.outputs).length;
const inputs = Object.keys(result.metafile.inputs).length;

console.log(`portalstone: release build v${version} → ${outDir}`);
console.log(`  portalstone.mjs        ${kb(bundleBytes)} (${inputs} input modules)`);
console.log(`  portalstone.mjs.map    ${kb(mapBytes)}`);
console.log(`  query-worker.mjs       ${kb(await sizeOf(join(outDir, 'query-worker.mjs')))} (${Object.keys(worker.metafile.inputs).length} input modules)`);
console.log(assetLines.join('\n'));
console.log(`  updater.mjs            ${kb(await sizeOf(join(outDir, 'updater.mjs')))}`);
console.log(`  portalstone.cmd, LICENSE, THIRD-PARTY-NOTICES.md`);
console.log(`\nNext: node "${join(outDir, 'portalstone.mjs')}" --once   # or --open for the UI`);
console.log('      npm run service:install                            # install as a Windows service');
console.log(`      (${modules} output file(s) written)`);
