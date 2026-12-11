import { describe, expect, it } from 'vitest';
import { castsByRankTable } from '../src/ui/parts';

const row = (spell_id: number, name: string, amount: number) => ({ spell_id, name, amount, hits: amount });

describe('castsByRankTable', () => {
  it('leaves out "share of spell" when every spell was cast from one id', () => {
    const html = castsByRankTable({
      rows: [row(10151, 'Fireball', 30), row(10199, 'Fire Blast', 8)],
      averages: new Map(),
      empty: 'none',
    });
    expect(html).not.toContain('share of spell');
    expect(html).not.toContain('100.0%');
    expect(html).toContain('Fireball');
  });

  it('shows the share only for spells cast from more than one id', () => {
    const html = castsByRankTable({
      rows: [row(10151, 'Fireball', 30), row(10150, 'Fireball', 10), row(10199, 'Fire Blast', 8)],
      averages: new Map(),
      empty: 'none',
    });
    expect(html).toContain('share of spell');
    expect(html).toContain('75.0%');
    expect(html).toContain('25.0%');
    expect(html).not.toContain('100.0%');
    // every row keeps the same number of cells as the header
    const cells = [...html.matchAll(/<tr>([\s\S]*?)<\/tr>/g)].map((m) => ((m[1] ?? '').match(/<t[dh][ >]/g) ?? []).length);
    expect(new Set(cells).size).toBe(1);
  });
});
