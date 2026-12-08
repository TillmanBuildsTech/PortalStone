#!/usr/bin/env node
/**
 * CI: print the version this branch publishes, and whether to, as KEY=value lines for $GITHUB_ENV.
 *
 *   node scripts/next-version.mjs master
 *   node scripts/next-version.mjs release/0.1.0
 *
 * Reads tags from the local checkout, so it needs a full fetch. Changes nothing.
 */
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { affectsDist, nextVersion } from './lib/next-version.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const branch = process.argv[2] ?? '';
const { version: packageVersion } = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8' }).split(/\r?\n/).filter(Boolean);
const tags = git('tag', '--list', 'v*');

/** A release branch is always published. Master is, when the downloads would differ from the last one. */
function worthPublishing() {
  if (branch !== 'master' || tags.length === 0) return true;
  const [last] = git('describe', '--tags', '--abbrev=0', '--match', 'v*');
  // --no-renames lists both sides of a move, so a file moved out of the build still counts.
  return affectsDist(git('diff', '--name-only', '--no-renames', last, 'HEAD'));
}

try {
  const next = nextVersion({ branch, packageVersion, tags });
  process.stdout.write(`PORTALSTONE_VERSION=${next.version}\n`);
  process.stdout.write(`PUBLISH=${worthPublishing()}\n`);
  process.stdout.write(`PRERELEASE=${next.prerelease}\n`);
  process.stdout.write(`NOTES_START_TAG=${next.notesStartTag ?? ''}\n`);
} catch (err) {
  process.stderr.write(`next-version: ${err.message}\n`);
  process.exit(1);
}
