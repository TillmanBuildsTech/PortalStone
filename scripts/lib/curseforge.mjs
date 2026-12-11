/**
 * Pure helpers for publishing the addon to CurseForge (scripts/curseforge-upload.mjs).
 * Kept free of I/O so the tests can pin them.
 */

/** Forever's game version type on CurseForge's WoW upload API. */
export const FOREVER_VERSION_TYPE = 88568;

/** `## Key: value` lines of a .toc, by key. */
export function tocFields(text) {
  const fields = {};
  for (const line of text.split(/\r?\n/)) {
    const m = /^##\s*([^:]+?)\s*:\s*(.*?)\s*$/.exec(line);
    if (m) fields[m[1]] = m[2];
  }
  return fields;
}

/** Interface numbers from a .toc's `## Interface:` line (comma separated on multi-flavor addons). */
export function interfaces(text) {
  const raw = tocFields(text).Interface ?? '';
  return raw
    .split(',')
    .map((s) => s.trim())
    .filter((s) => /^\d+$/.test(s))
    .map(Number);
}

/**
 * The game version name CurseForge lists for an interface number: 16001 → "1.60.1",
 * 120107 → "12.1.7", 11509 → "1.15.9".
 */
export function gameVersionName(iface) {
  const major = Math.floor(iface / 10000);
  const minor = Math.floor(iface / 100) % 100;
  const patch = iface % 100;
  return `${major}.${minor}.${patch}`;
}

/**
 * Pick CurseForge game version ids for the wanted names from its `/api/game/versions` list. A name
 * can exist under more than one game version type; Forever's type wins, then the first listed.
 * Returns the ids and the names it could not find.
 */
export function pickGameVersions(list, names) {
  const ids = [];
  const missing = [];
  for (const name of names) {
    const hits = list.filter((v) => v.name === name);
    if (hits.length === 0) {
      missing.push(name);
      continue;
    }
    const forever = hits.find((v) => v.gameVersionTypeID === FOREVER_VERSION_TYPE);
    ids.push((forever ?? hits[0]).id);
  }
  return { ids, missing };
}

/** CurseForge release type from a version string: 1.2.0-beta.1 → beta, 1.2.0 → release. */
export function releaseType(version) {
  if (/alpha/i.test(version)) return 'alpha';
  if (/beta|-/i.test(version)) return 'beta';
  return 'release';
}
