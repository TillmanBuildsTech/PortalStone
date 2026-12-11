/**
 * Which version a push publishes, decided from the branch and the tags that already exist.
 *
 *   main            the next beta of the version being worked on: <base>-beta.<n>
 *   release/<x.y.z>   the stable release x.y.z
 *
 * `base` starts at package.json's version and moves past anything already released as stable, so
 * releasing 0.1.0 makes the next main build 0.1.1-beta.1 with no file to edit. To work towards a
 * minor or major version instead, set it in package.json.
 */
const STABLE = /^(\d+)\.(\d+)\.(\d+)$/;

/**
 * Everything that goes into the two downloads. A main push that changes none of it since the last
 * release publishes no beta. Add a path here when the build starts reading from somewhere new.
 * package.json counts because it names the version and the dependencies.
 */
const DIST_INPUTS = [
  /^addons\/PortalStone\//,
  /^installer\//,
  /^assets\/brand\/icons\/[^/]+\.(ico|png)$/,
  /^packages\/[^/]+\/(src\/|package\.json$|tsconfig\.json$)/,
  /^scripts\/(build-release|build-installer|package-addon|updater)\.mjs$/,
  /^scripts\/lib\/(version|zip)\.mjs$/,
  /^(package\.json|package-lock\.json|tsconfig\.base\.json|LICENSE|THIRD-PARTY-NOTICES\.md)$/,
];

/** @param {string[]} paths repo-relative, forward slashes */
export function affectsDist(paths) {
  return paths.some((path) => DIST_INPUTS.some((input) => input.test(path)));
}

/**
 * @param {{ branch: string, packageVersion: string, tags: string[] }} input
 * @returns {{ version: string, prerelease: boolean, notesStartTag: string | null }}
 */
export function nextVersion({ branch, packageVersion, tags }) {
  const released = new Set(tags);

  if (branch.startsWith('release/')) {
    const version = branch.slice('release/'.length);
    if (!STABLE.test(version)) throw new Error(`branch "${branch}" must be named release/<major>.<minor>.<patch>`);
    if (released.has(`v${version}`)) {
      throw new Error(`v${version} is already released; use a new branch for the next version`);
    }
    // Notes for a stable release cover everything since the previous stable, not just the last beta.
    const previous = tags
      .filter((t) => t.startsWith('v') && STABLE.test(t.slice(1)) && compare(t.slice(1), version) < 0)
      .sort((a, b) => compare(b.slice(1), a.slice(1)))[0];
    return { version, prerelease: false, notesStartTag: previous ?? null };
  }

  if (branch !== 'main') throw new Error(`nothing is published from branch "${branch}"`);

  let base = packageVersion.split('-')[0];
  if (!STABLE.test(base)) throw new Error(`package.json version "${packageVersion}" is not semver`);
  const newestStable = tags
    .map((t) => t.slice(1))
    .filter((v) => STABLE.test(v))
    .sort(compare)
    .at(-1);
  if (newestStable && compare(newestStable, base) >= 0) {
    const [major, minor, patch] = newestStable.split('.').map(Number);
    base = `${major}.${minor}.${patch + 1}`;
  }

  const prefix = `v${base}-beta.`;
  const last = Math.max(0, ...tags.filter((t) => t.startsWith(prefix)).map((t) => Number(t.slice(prefix.length)) || 0));
  return { version: `${base}-beta.${last + 1}`, prerelease: true, notesStartTag: null };
}

function compare(a, b) {
  const x = a.split('.').map(Number);
  const y = b.split('.').map(Number);
  return x[0] - y[0] || x[1] - y[1] || x[2] - y[2];
}
