#!/usr/bin/env node
/**
 * Upload the in-game addon to CurseForge.
 *
 *   CURSEFORGE_API_TOKEN=... CURSEFORGE_PROJECT_ID=... node scripts/curseforge-upload.mjs
 *   node scripts/curseforge-upload.mjs --dry      # build the zip and print what would be sent
 *
 * The addon has its own version on CurseForge: the `## Version:` line of addons/PortalStone/
 * PortalStone.toc, not the app's release number, so players only see an update when the addon
 * itself changed. The file's changelog is that version's section of addons/PortalStone/CHANGELOG.md;
 * CurseForge requires one, so a version without a section is refused here.
 *
 * Game versions come from the .toc's `## Interface:` line (16001 → "1.60.1"), looked up in
 * CurseForge's list so a new client patch needs only the .toc bumped.
 *
 * CI (release.yml, job `curseforge`) runs this once per addon version and then tags the commit
 * `addon-v<version>`, so the next run knows it is already uploaded.
 */
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { changelogSection } from './lib/changelog.mjs';
import { gameVersionName, interfaces, pickGameVersions, releaseType, tocFields } from './lib/curseforge.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const addonDir = join(root, 'addons', 'PortalStone');
const API = 'https://wow.curseforge.com/api';
const dry = process.argv.includes('--dry');

function fail(message) {
  console.error(`curseforge: ${message}`);
  process.exit(1);
}

const toc = readFileSync(join(addonDir, 'PortalStone.toc'), 'utf8');
const version = tocFields(toc).Version;
if (!version) fail('PortalStone.toc has no "## Version:" line');

const changelog = changelogSection(readFileSync(join(addonDir, 'CHANGELOG.md'), 'utf8'), version);
if (!changelog) fail(`addons/PortalStone/CHANGELOG.md has no section for ${version}; CurseForge needs a changelog`);

const names = interfaces(toc).map(gameVersionName);
if (names.length === 0) fail('PortalStone.toc has no "## Interface:" number');

// Build the zip with the addon's own version (a PortalStone/ folder at the zip root, as WoW expects).
const out = execFileSync(process.execPath, [join(root, 'scripts', 'package-addon.mjs'), '--own-version'], {
  cwd: root,
  encoding: 'utf8',
});
const zipPath = /→ (.+\.zip)$/m.exec(out)?.[1];
if (!zipPath) fail(`could not find the zip in the packager's output:\n${out}`);

const token = process.env.CURSEFORGE_API_TOKEN;
const projectId = process.env.CURSEFORGE_PROJECT_ID;

const metadata = {
  changelog,
  changelogType: 'markdown',
  displayName: `PortalStone Sensor ${version}`,
  gameVersions: [],
  releaseType: releaseType(version),
};

if (dry && !token) {
  console.log(`would upload ${basename(zipPath)} for game versions ${names.join(', ')}`);
  console.log(JSON.stringify(metadata, null, 2));
  process.exit(0);
}
if (!token || !projectId) fail('set CURSEFORGE_API_TOKEN and CURSEFORGE_PROJECT_ID');

const res = await fetch(`${API}/game/versions`, { headers: { 'X-Api-Token': token } });
if (!res.ok) fail(`listing game versions failed: HTTP ${res.status} ${await res.text()}`);
const { ids, missing } = pickGameVersions(await res.json(), names);
if (missing.length) fail(`CurseForge lists no game version named ${missing.join(', ')} yet`);
metadata.gameVersions = ids;

if (dry) {
  console.log(`would upload ${basename(zipPath)} to project ${projectId}`);
  console.log(JSON.stringify(metadata, null, 2));
  process.exit(0);
}

const form = new FormData();
form.append('metadata', JSON.stringify(metadata));
form.append('file', new Blob([readFileSync(zipPath)], { type: 'application/zip' }), basename(zipPath));
const up = await fetch(`${API}/projects/${encodeURIComponent(projectId)}/upload-file`, {
  method: 'POST',
  headers: { 'X-Api-Token': token },
  body: form,
});
const body = await up.text();
if (!up.ok) fail(`upload failed: HTTP ${up.status} ${body}`);
console.log(`curseforge: uploaded ${basename(zipPath)} as ${metadata.releaseType} (${body})`);
