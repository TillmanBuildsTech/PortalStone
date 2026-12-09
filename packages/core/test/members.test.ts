/**
 * Raid members: what each other player in your group did, as your log saw it, for the raid-roster
 * scorecard. Kept on the run's zone bag and on each boss fight's bag; never you, never enemies.
 */
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { ingest } from '../src/combatlog/ingest';
import { makeLog } from '../src/testing/makeLog';

const DIR = mkdtempSync(join(tmpdir(), 'portalstone-members-'));

async function run(text: string) {
  const path = join(DIR, `m${Math.random().toString(36).slice(2)}.txt`);
  writeFileSync(path, text);
  const res = await ingest({ path });
  if (!res.ok) throw new Error(`${res.reason}: ${res.detail}`);
  return res.sessions[0]!;
}

describe('member stats', () => {
  it('counts each raid member’s damage, healing, damage taken, deaths, interrupts and casts', async () => {
    const s = await run(
      makeLog({
        zone: { id: 409, name: 'Molten Core' },
        stepSeconds: 3,
        encounter: { id: 663, name: 'Lucifron', difficulty: 9, size: 40, success: true },
        playerDamage: [500, 500],
        members: [
          { guid: 'Player-1-00000A', name: 'Fenrik', raid: true, damage: [900, 900], interrupts: 2, casts: [{ id: 23922, name: 'Shield Slam', count: 2 }] },
          { guid: 'Player-1-00000B', name: 'Nessa', raid: true, heals: [{ amount: 800, overheal: 200 }], taken: [300], dies: true },
        ],
      }),
    );
    const zone = s.zones.find((z) => z.name === 'Molten Core')!;
    const members = zone.members ?? [];
    expect(members.map((m) => m.name).sort()).toEqual(['Fenrik', 'Nessa']);
    const brox = members.find((m) => m.name === 'Fenrik')!;
    expect(brox.damageDone).toBe(1800);
    expect(brox.interrupts).toBe(2);
    expect(brox.abilities).toContain('Shield Slam');
    expect(brox.activeS).toBeGreaterThan(0);
    const lia = members.find((m) => m.name === 'Nessa')!;
    expect(lia.healingDone).toBe(800);
    expect(lia.overheal).toBe(200);
    expect(lia.damageTaken).toBe(300);
    expect(lia.deaths).toBe(1);
    // The boss fight keeps its own copy.
    const fight = s.encounters[0]!.members ?? [];
    expect(fight.find((m) => m.name === 'Fenrik')?.damageDone).toBe(1800);
  });

  it('leaves you and enemies out', async () => {
    const s = await run(makeLog({ zone: { id: 409, name: 'Molten Core' }, playerDamage: [500, 500, 500, 500, 500], bossDamage: [200], enemyPlayerKills: 1 }));
    expect(s.zones.flatMap((z) => z.members ?? [])).toEqual([]);
  });
});
