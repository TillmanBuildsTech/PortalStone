import { createHash } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { failedUpdate, initialState, normalizeChannel, pickLatest, verifyChecksum } from '../src/update';
import { updateBanner } from '../src/ui/shell';

/** A minimal GitHub release object with a zip asset, as the real API returns. */
function release(tag: string, opts: { prerelease?: boolean; draft?: boolean; zip?: boolean } = {}) {
  const version = tag.replace(/^v/, '');
  return {
    tag_name: tag,
    name: tag,
    body: `notes for ${tag}`,
    html_url: `https://github.com/TillmanBuildsTech/PortalStone/releases/tag/${tag}`,
    draft: opts.draft ?? false,
    prerelease: opts.prerelease ?? false,
    published_at: '2026-01-01T00:00:00Z',
    assets:
      opts.zip === false
        ? []
        : [
            {
              name: `portalstone-${version}.zip`,
              browser_download_url: `https://example.test/portalstone-${version}.zip`,
            },
            {
              name: `portalstone-${version}.zip.sha256`,
              browser_download_url: `https://example.test/portalstone-${version}.zip.sha256`,
            },
          ],
  };
}

const feed = [
  release('v0.1.0-beta.1', { prerelease: true }),
  release('v0.1.0-beta.2', { prerelease: true }),
  release('v0.1.0'),
  release('v0.2.0-beta.1', { prerelease: true }),
];

describe('pickLatest', () => {
  it('on the beta channel offers the newest of all releases, prereleases included', () => {
    const r = pickLatest(feed, '0.1.0-beta.1', 'beta');
    expect(r?.version).toBe('0.2.0-beta.1');
    expect(r?.prerelease).toBe(true);
    expect(r?.zipUrl).toContain('portalstone-0.2.0-beta.1.zip');
    expect(r?.sha256Url).toContain('.sha256');
    expect(r?.notes).toBe('notes for v0.2.0-beta.1');
  });

  it('on the stable channel ignores prereleases', () => {
    expect(pickLatest(feed, '0.0.9', 'stable')?.version).toBe('0.1.0');
    // nothing stable is newer than the one stable release
    expect(pickLatest(feed, '0.1.0', 'stable')).toBeNull();
  });

  it('a beta tester still sees a newer stable', () => {
    expect(pickLatest([release('v0.1.0')], '0.1.0-beta.2', 'beta')?.version).toBe('0.1.0');
  });

  it('returns null when nothing is strictly newer than current', () => {
    expect(pickLatest(feed, '0.2.0-beta.1', 'beta')).toBeNull();
    expect(pickLatest(feed, '9.9.9', 'beta')).toBeNull();
  });

  it('skips drafts and releases without a build asset', () => {
    const r = [
      release('v0.3.0', { draft: true }),
      release('v0.2.5', { zip: false }),
      release('v0.2.0'),
    ];
    expect(pickLatest(r, '0.1.0', 'stable')?.version).toBe('0.2.0');
  });
});

describe('normalizeChannel', () => {
  it('defaults a stable build to stable and a beta build to beta', () => {
    expect(normalizeChannel(null, '0.1.0')).toBe('stable');
    expect(normalizeChannel(null, '0.1.0-beta.4')).toBe('beta');
    expect(normalizeChannel('beta', '0.1.0')).toBe('beta');
  });

  it('defaults to beta and only accepts the two known channels', () => {
    expect(normalizeChannel(null)).toBe('beta');
    expect(normalizeChannel(undefined)).toBe('beta');
    expect(normalizeChannel('nonsense')).toBe('beta');
    expect(normalizeChannel('beta')).toBe('beta');
    expect(normalizeChannel('stable')).toBe('stable');
  });
});

describe('update safety', () => {
  it('accepts only a checksum that matches', () => {
    const zip = Buffer.from('build');
    const good = createHash('sha256').update(zip).digest('hex');
    expect(() => verifyChecksum(zip, `${good}\n`)).not.toThrow();
    expect(() => verifyChecksum(zip, '')).toThrow(/mismatch/);
    expect(() => verifyChecksum(zip, 'Not Found')).toThrow(/mismatch/);
  });

  it('reports a failed update until the build is as new as the one that failed', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'ps-result-'));
    try {
      expect(await failedUpdate(dir, '1.0.0')).toBeNull();
      writeFileSync(join(dir, 'update-result.json'), JSON.stringify({ ok: false, version: '1.1.0', message: 'nope' }));
      expect(await failedUpdate(dir, '1.0.0')).toBe('nope');
      expect(await failedUpdate(dir, '1.1.0')).toBeNull();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('offers a retry after a failure', () => {
    const state = initialState('beta', true);
    state.latest = {
      version: '9.0.0', tag: 'v9.0.0', notes: '', url: 'u', prerelease: false, publishedAt: null,
      zipUrl: 'z', sha256Url: 's',
    };
    state.apply = { phase: 'error', message: 'nope' };
    expect(updateBanner(state)).toContain('Try again');
  });
});
