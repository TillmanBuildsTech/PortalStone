#!/usr/bin/env node
/**
 * CI: print CHANGELOG.md's section for a version (nothing if it has none).
 *
 *   node scripts/changelog-notes.mjs 1.0.0 > notes.md
 */
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { changelogSection } from './lib/changelog.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const version = process.argv[2] ?? '';
const section = changelogSection(readFileSync(join(root, 'CHANGELOG.md'), 'utf8'), version);
if (section) process.stdout.write(`${section}\n`);
