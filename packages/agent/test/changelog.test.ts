import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { changelogSection } from '../../../scripts/lib/changelog.mjs';

const text = `# Changelog

## [Unreleased]

- next thing

## [1.0.0] - 2026-12-09

First stable release.

### Added
- a thing

## [0.1.0-beta.2] - 2026-11-24

- older
`;

describe('changelogSection', () => {
  it('returns one version, up to the next heading', () => {
    const s = changelogSection(text, '1.0.0');
    expect(s.startsWith('First stable release.')).toBe(true);
    expect(s).toContain('### Added');
    expect(s).not.toContain('older');
  });
  it('does not match a version that only starts the same', () => {
    expect(changelogSection(text, '1.0')).toBe('');
    expect(changelogSection(text, '0.1.0')).toBe('');
  });
  it('has a section for the version package.json is heading for', () => {
    const { version } = JSON.parse(readFileSync(new URL('../../../package.json', import.meta.url), 'utf8'));
    const real = readFileSync(new URL('../../../CHANGELOG.md', import.meta.url), 'utf8');
    expect(changelogSection(real, version)).not.toBe('');
  });
});
