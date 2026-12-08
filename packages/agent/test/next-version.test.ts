import { describe, expect, it } from 'vitest';
import { affectsDist, nextVersion } from '../../../scripts/lib/next-version.mjs';

const betas = ['v0.1.0-beta.1', 'v0.1.0-beta.2', 'v0.1.0-beta.3'];
const master = (tags: string[], packageVersion = '0.1.0') => nextVersion({ branch: 'master', packageVersion, tags });
const release = (branch: string, tags: string[]) => nextVersion({ branch, packageVersion: '0.1.0', tags });

describe('nextVersion on master', () => {
  it('numbers the next beta after the highest one, not by tag order', () => {
    expect(master(betas).version).toBe('0.1.0-beta.4');
    expect(master(['v0.1.0-beta.10', 'v0.1.0-beta.9']).version).toBe('0.1.0-beta.11');
    expect(master([]).version).toBe('0.1.0-beta.1');
  });

  it('moves past a version once it is released as stable', () => {
    expect(master([...betas, 'v0.1.0']).version).toBe('0.1.1-beta.1');
    expect(master(['v0.1.0', 'v0.1.1-beta.1']).version).toBe('0.1.1-beta.2');
  });

  it('follows package.json when it is ahead of the last stable', () => {
    expect(master(['v0.1.0'], '0.2.0').version).toBe('0.2.0-beta.1');
  });
});

describe('nextVersion on a release branch', () => {
  it('publishes the version the branch names, with notes since the previous stable', () => {
    expect(release('release/0.1.0', betas)).toEqual({ version: '0.1.0', prerelease: false, notesStartTag: null });
    expect(release('release/0.2.0', ['v0.1.0', 'v0.1.1', 'v0.3.0']).notesStartTag).toBe('v0.1.1');
  });

  it('refuses a version already released, and a badly named branch', () => {
    expect(() => release('release/0.1.0', ['v0.1.0'])).toThrow('already released');
    expect(() => release('release/next', [])).toThrow('must be named');
  });

  it('publishes nothing from any other branch', () => {
    expect(() => release('feature/x', [])).toThrow('nothing is published');
  });
});

describe('affectsDist', () => {
  it('ignores docs, tests, the workflow and release tooling', () => {
    expect(
      affectsDist([
        'README.md',
        'docs/RELEASING.md',
        '.github/workflows/release.yml',
        'packages/agent/test/update.test.ts',
        'scripts/next-version.mjs',
        'scripts/lib/next-version.mjs',
        'scripts/install-service.mjs',
      ]),
    ).toBe(false);
    expect(affectsDist([])).toBe(false);
  });

  it.each([
    'packages/agent/src/ui/assets/dashboard.css',
    'packages/core/src/zones.ts',
    'addons/PortalStone/PortalStone.lua',
    'scripts/updater.mjs',
    'package-lock.json',
  ])('publishes for %s, even alongside docs', (path) => {
    expect(affectsDist(['README.md', path])).toBe(true);
  });
});
