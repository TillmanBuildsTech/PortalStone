import { describe, expect, it } from 'vitest';
import { initialState } from '../src/update';
import { kindPill, nameWithTags, page, updateNotice } from '../src/ui/shell';
import { statValue } from '../src/ui/pages/sensor';
import type { Ctx } from '../src/ui/context';

const latest = {
  version: '9.0.0', tag: 'v9.0.0', notes: '', url: 'u', prerelease: false, publishedAt: null,
  zipUrl: 'z', sha256Url: 's',
};

function diagnosticsLink(html: string): string {
  const m = html.match(/<a href="\/diagnostics"[^>]*>[\s\S]*?<\/a>/);
  return m?.[0] ?? '';
}

describe('update dot on the Diagnostics link', () => {
  it('is absent when there is nothing new', () => {
    expect(updateNotice(initialState('stable'))).toBeNull();
    const html = page('x', '', { ctx: { update: initialState('stable') } as Ctx });
    expect(html).not.toContain('class="nav-dot"');
  });

  it('shows on Diagnostics, the hamburger and the More tab when a newer build exists', () => {
    const u = initialState('stable');
    u.latest = latest;
    expect(updateNotice(u)).toBe('v9.0.0 available');
    const html = page('x', '', { ctx: { update: u } as Ctx });
    expect(diagnosticsLink(html)).toContain('nav-dot');
    expect(diagnosticsLink(html)).toContain('v9.0.0 available');
    expect(html.match(/class="nav-dot"/g)).toHaveLength(3);
  });

  it('shows after a failed update, and not while one is running', () => {
    const u = initialState('beta', true);
    u.latest = latest;
    u.apply = { phase: 'error', message: 'nope' };
    expect(updateNotice(u)).toBe('update failed');
    u.apply = { phase: 'downloading' };
    expect(updateNotice(u)).toBeNull();
  });
});

describe('run name tags', () => {
  it('puts the kind badge on its own line under the name', () => {
    const html = nameWithTags('<a>Ragefire Chasm</a>', kindPill('dungeon'));
    expect(html).toBe('<a>Ragefire Chasm</a><div class="row-tags"><span class="pill dungeon">dungeon</span></div>');
  });
  it('adds nothing for an open-world zone', () => {
    expect(nameWithTags('<a>Elwynn Forest</a>', kindPill('zone'))).toBe('<a>Elwynn Forest</a>');
  });
});

describe('paper doll values', () => {
  it('shows chances as percentages with their decimals', () => {
    expect(statValue('critMelee', 7.25)).toBe('7.25%');
    expect(statValue('dodge', 5)).toBe('5%');
    expect(statValue('armor', 1234.4)).toBe('1,234');
  });
});
