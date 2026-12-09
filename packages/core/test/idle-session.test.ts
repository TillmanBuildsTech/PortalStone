import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { ingest } from '../src/combatlog/ingest';
import { makeLog } from '../src/testing/makeLog';

const DIR = mkdtempSync(join(tmpdir(), 'portalstone-idle-'));
const ME = 'Player-1-00000001,"Idler-Realm",0x511,0x0';
const STRANGER = 'Player-1-00000002,"Passerby-Realm",0x548,0x0';

/**
 * Standing in a city: strangers cast around you and a buff of theirs lands on you now and then.
 * You never act, and the loading screen reports "UNKNOWN AREA" on the way in.
 */
describe('a session where you only stood around', () => {
  // The fight at the top is only there so the field layout can be calibrated; the idle hour follows
  // far enough later to be its own session.
  const fight = makeLog({
    format: 'forever',
    playerDamage: [1000, 1100, 1200, 1300, 1400],
    zone: { id: 1, name: 'Westfall' },
    player: { guid: 'Player-1-00000009', name: '"Other-Realm"' },
  });

  const read = async (lines: string[]) => {
    const path = join(DIR, `${Math.random()}.txt`);
    writeFileSync(path, fight + lines.map((l, i) => `11/12/2026 23:00:0${i}.000-0  ${l}`).join('\n') + '\n');
    const res = await ingest({ path });
    if (!res.ok) throw new Error(res.reason);
    return res.sessions.at(-1)!;
  };
  const cast = `SPELL_CAST_SUCCESS,${STRANGER},0000000000000000,nil,0x80000000,0x80000000,133,"Fireball",0x4`;

  it('is not named after the loading screen', async () => {
    const s = await read(['ZONE_CHANGE,0,"UNKNOWN AREA",0', cast, 'ZONE_CHANGE,1519,"Stormwind City",0', cast]);
    expect(s.zones.map((z) => z.name)).not.toContain('UNKNOWN AREA');
  });
});

describe('knowing who you are without having acted', () => {
  it('takes the character from a buff that lands on you', async () => {
    const log = makeLog({ format: 'forever', playerDamage: [1000, 1100, 1200, 1300, 1400] });
    const path = join(DIR, 'buff.txt');
    writeFileSync(
      path,
      log + `11/12/2026 23:00:00.000-0  SPELL_AURA_REFRESH,${STRANGER},${ME},1459,"Arcane Intellect",0x40,BUFF\n`,
    );
    // Read only the buff, as an idle log would be: nothing the player did.
    const whole = await ingest({ path });
    if (!whole.ok) throw new Error(whole.reason);
    const res = await ingest({ path, startOffset: Buffer.byteLength(log), layout: whole.layout });
    if (!res.ok) throw new Error(res.reason);
    expect(res.selfName).toBe('Idler-Realm');
  });
});
