/** Logs for scorecard tests: dungeon runs and raid nights with other players, scanned into a store. */
import { mkdtempSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { InstallInfo } from '../src/discover';
import { scan } from '../src/scan';
import { Store } from '../src/store';
import { makeLog, type MakeLogOptions } from '../../core/src/testing/makeLog';

export const DAY = 86_400_000;
export const BASE = Date.UTC(2026, 10, 2, 3, 0, 0);
export const RAIDERS = [
  { guid: 'Player-4385-0B00000001', name: 'Orrin' },
  { guid: 'Player-4385-0B00000002', name: 'Nessa' },
  { guid: 'Player-4385-0B00000003', name: 'Fenrik' },
  { guid: 'Player-4385-0B00000004', name: 'Corra' },
  { guid: 'Player-4385-0B00000005', name: 'Pell' },
];

/** Dungeon run n: damage rises with n; run 1 has a death. */
export function dungeonLog(n: number): string {
  return makeLog({
    startAt: BASE + n * DAY,
    zone: { id: 329, name: 'Stratholme' },
    stepSeconds: 2,
    playerDamage: Array.from({ length: 10 }, () => 400 + n * 100),
    bossDamage: [300],
    playerDeath: n === 1,
    mobKills: 2,
    interrupts: n,
    members: [{ guid: 'Player-4385-0C00000001', name: 'Pally', damage: [200, 200] }],
  });
}

/** Raid night n: Orrin tanks (Shield Slam), Nessa heals, the rest deal damage; Pell leaves early on night 1. */
export function raidLog(n: number): string {
  const opts: MakeLogOptions = {
    startAt: BASE + (10 + n * 3) * DAY,
    zone: { id: 409, name: 'Molten Core' },
    stepSeconds: 4,
    encounter: { id: 663, name: 'Lucifron', difficulty: 9, size: 40, success: n !== 1 },
    playerDamage: Array.from({ length: 8 }, () => 700),
    bossDamage: [400],
    members: [
      { ...RAIDERS[0]!, raid: true, damage: [300, 300], taken: Array.from({ length: 12 }, () => 900), casts: [{ id: 23922, name: 'Shield Slam', count: 2 }] },
      { ...RAIDERS[1]!, raid: true, damage: [50], heals: Array.from({ length: 10 }, () => ({ amount: 900, overheal: 300 })) },
      { ...RAIDERS[2]!, raid: true, damage: Array.from({ length: 8 }, () => 900) },
      { ...RAIDERS[3]!, raid: true, damage: Array.from({ length: 8 }, () => 500), dies: n === 0 },
      { ...RAIDERS[4]!, raid: true, damage: n === 1 ? [600] : Array.from({ length: 8 }, () => 650) },
    ],
  };
  return makeLog(opts);
}

export async function fixtureStore(opts: { dungeons?: number; raids?: number } = {}): Promise<{ store: Store; installs: InstallInfo[]; dir: string; write: (name: string, body: string) => void; rescan: () => Promise<void> }> {
  const dir = mkdtempSync(join(tmpdir(), 'portalstone-scorecards-'));
  const paths: string[] = [];
  const write = (name: string, body: string): void => {
    const path = join(dir, name);
    writeFileSync(path, body);
    if (!paths.includes(path)) paths.push(path);
  };
  for (let n = 0; n < (opts.dungeons ?? 4); n++) write(`WoWCombatLog-d${n}.txt`, dungeonLog(n));
  for (let n = 0; n < (opts.raids ?? 2); n++) write(`WoWCombatLog-r${n}.txt`, raidLog(n));
  const store = new Store(join(dir, 'db.sqlite'));
  const installs = (): InstallInfo[] => [
    {
      root: dir,
      flavors: [
        {
          name: '_forever_',
          dir,
          logs: paths.map((path) => {
            const st = statSync(path);
            return { path, bytes: st.size, mtimeMs: Math.round(st.mtimeMs) };
          }),
          accounts: [],
          addons: [],
        },
      ],
    },
  ];
  const live: InstallInfo[] = installs();
  const rescan = async (): Promise<void> => {
    live.splice(0, live.length, ...installs());
    await scan(store, live);
  };
  await rescan();
  return { store, installs: live, dir, write, rescan };
}
