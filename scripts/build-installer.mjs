#!/usr/bin/env node
/**
 * Build the Windows setup wizard from an existing `npm run build`.
 *
 *   npm run installer                  # dist/PortalStone-Setup-<version>.exe  (needs Inno Setup 6)
 *   npm run installer -- --stage-only  # just dist/installer-stage, no Inno Setup needed
 *
 * The stage is the app, plus what the app's self-update never replaces: the Node.js runtime and
 * PortalStone.exe, the launcher. Windows only.
 */
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { copyFile, cp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { resolveVersion } from './lib/version.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const dist = join(root, 'dist');
const app = join(dist, 'portalstone');
const stage = join(dist, 'installer-stage');
const sha256 = (data) => createHash('sha256').update(data).digest('hex');

if (process.platform !== 'win32') throw new Error('the installer can only be built on Windows');
if (!existsSync(join(app, 'portalstone.mjs'))) throw new Error('no app build: run `npm run build` first');
const version = await resolveVersion(root);

await rm(stage, { recursive: true, force: true });
await cp(app, stage, { recursive: true });
// The console launcher is for the unzipped download; an installed copy has PortalStone.exe.
await rm(join(stage, 'portalstone.cmd'), { force: true });

// The official Node.js build matching the one running this, checked against its published checksum.
const nodeName = `node-${process.version}-win-x64`;
const base = `https://nodejs.org/dist/${process.version}`;
const get = async (url) => {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${res.status} for ${url}`);
  return Buffer.from(await res.arrayBuffer());
};
const zip = await get(`${base}/${nodeName}.zip`);
const sums = (await get(`${base}/SHASUMS256.txt`)).toString('utf8');
if (!sums.includes(`${sha256(zip)}  ${nodeName}.zip`)) throw new Error('Node.js download failed its checksum');

const unpack = join(dist, 'node-download');
await rm(unpack, { recursive: true, force: true });
await mkdir(unpack, { recursive: true });
await writeFile(join(unpack, 'node.zip'), zip);
const system = join(process.env.SystemRoot ?? 'C:\\Windows', 'System32');
// Windows' own tar reads zip files; another tar earlier on PATH may not.
execFileSync(join(system, 'tar.exe'), ['-xf', join(unpack, 'node.zip'), '-C', unpack]);
await mkdir(join(stage, 'runtime'), { recursive: true });
for (const file of ['node.exe', 'LICENSE']) {
  await copyFile(join(unpack, nodeName, file), join(stage, 'runtime', file));
}
await rm(unpack, { recursive: true, force: true });

const csc = join(process.env.SystemRoot ?? 'C:\\Windows', 'Microsoft.NET', 'Framework64', 'v4.0.30319', 'csc.exe');
execFileSync(
  csc,
  [
    '/nologo',
    '/target:winexe',
    '/optimize+',
    '/reference:System.Web.Extensions.dll',
    `/win32icon:${join(root, 'assets', 'brand', 'icons', 'portalstone.ico')}`,
    `/out:${join(stage, 'PortalStone.exe')}`,
    join(root, 'installer', 'launcher.cs'),
  ],
  { stdio: 'inherit' },
);
console.log(`installer: staged v${version} in ${stage}`);

if (!process.argv.includes('--stage-only')) {
  const iscc = [process.env['ProgramFiles(x86)'], process.env.ProgramFiles, join(process.env.LOCALAPPDATA ?? '', 'Programs')]
    .filter(Boolean)
    .map((dir) => join(dir, 'Inno Setup 6', 'ISCC.exe'))
    .find((path) => existsSync(path));
  if (!iscc) throw new Error('Inno Setup 6 is not installed (winget install JRSoftware.InnoSetup)');
  execFileSync(
    iscc,
    ['/Qp', `/DAppVersion=${version}`, `/DStage=${stage}`, `/DOutputDir=${dist}`, join(root, 'installer', 'portalstone.iss')],
    { stdio: 'inherit' },
  );
  const setup = join(dist, `PortalStone-Setup-${version}.exe`);
  await writeFile(`${setup}.sha256`, `${sha256(await readFile(setup))}\n`);
  console.log(`installer: ${setup}`);
}
