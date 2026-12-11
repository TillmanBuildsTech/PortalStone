import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { changelogSection } from '../../../scripts/lib/changelog.mjs';
import {
  FOREVER_VERSION_TYPE,
  gameVersionName,
  interfaces,
  pickGameVersions,
  releaseType,
  tocFields,
} from '../../../scripts/lib/curseforge.mjs';

const ADDON = new URL('../../../addons/PortalStone/', import.meta.url);

describe('CurseForge upload helpers', () => {
  it('turns interface numbers into game version names', () => {
    expect(gameVersionName(16001)).toBe('1.60.1');
    expect(gameVersionName(11509)).toBe('1.15.9');
    expect(gameVersionName(120107)).toBe('12.1.7');
  });

  it('reads one or several interface numbers from a .toc', () => {
    expect(interfaces('## Interface: 16001\n')).toEqual([16001]);
    expect(interfaces('## Interface: 120107, 16001,11509\n')).toEqual([120107, 16001, 11509]);
  });

  it('prefers the Forever game version type when a name is listed twice', () => {
    const list = [
      { id: 1, name: '1.60.1', gameVersionTypeID: 1 },
      { id: 2, name: '1.60.1', gameVersionTypeID: FOREVER_VERSION_TYPE },
      { id: 3, name: '1.15.9', gameVersionTypeID: 67408 },
    ];
    expect(pickGameVersions(list, ['1.60.1', '1.15.9', '9.9.9'])).toEqual({ ids: [2, 3], missing: ['9.9.9'] });
  });

  it('marks prerelease versions as beta or alpha', () => {
    expect(releaseType('1.1.1')).toBe('release');
    expect(releaseType('1.2.0-beta.1')).toBe('beta');
    expect(releaseType('1.2.0-alpha')).toBe('alpha');
  });

  it('has an addon changelog section for the version in the .toc, since CurseForge requires one', () => {
    const version = tocFields(readFileSync(new URL('PortalStone.toc', ADDON), 'utf8')).Version;
    expect(version).toMatch(/^\d+\.\d+\.\d+/);
    const changelog = readFileSync(new URL('CHANGELOG.md', ADDON), 'utf8');
    expect(changelogSection(changelog, version ?? '')).not.toBe('');
  });
});
