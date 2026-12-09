/**
 * Starting points for a new scorecard. Each is a plain draft the editor pre-fills; nothing about a
 * template is kept once it is saved except its key (for "made from").
 *
 * The numbers are a place to start, not a judgement: "Suggest thresholds" in the editor sets them
 * from the user's own history.
 */
import type { InstallInfo } from '../discover';
import { listSeries, type Series } from '../series';
import type { Store } from '../store';
import type { Draft } from './db';
import type { Tier } from './model';

export interface Template {
  key: string;
  name: string;
  blurb: string;
  /** null when it can be offered; otherwise why not, in words */
  unavailable?: string;
  draft: Draft;
}

const tier = (position: number, name: string, color: string, checks: string[], role: Tier['role'] = null, match: Tier['match'] = 'all'): Tier => ({
  position,
  name,
  color,
  role,
  match,
  checks: checks.map((expr) => ({ expr })),
});

/** A gold series to offer "Weekly gold" with: a copper-unit number, preferring one character's. */
export function goldSeries(store: Store, installs: InstallInfo[]): Series | null {
  const all = listSeries(store, installs, { comparable: true }).filter((s) => s.source !== 'scorecard' && (s.unit === 'copper' || /\bgold\b|money/i.test(s.name)));
  return all.find((s) => s.character) ?? all[0] ?? null;
}

export function templates(store: Store, installs: InstallInfo[]): Template[] {
  const gold = goldSeries(store, installs);
  return [
    {
      key: 'dungeon-dps',
      name: 'Dungeon DPS',
      blurb: 'Every dungeon run: damage while engaged, deaths, and time against your own average there.',
      draft: {
        name: 'Dungeon DPS',
        scope: 'run',
        subjects: 'self:*',
        grain: 'run',
        zones: [],
        inputs: {},
        template: 'dungeon-dps',
        tiers: [
          tier(0, 'Gold', 'gold', ['dpsActive >= 450', 'deaths = 0', 'timeVsAvg <= 100']),
          tier(1, 'Silver', 'silver', ['dpsActive >= 380', 'deaths <= 1']),
          tier(2, 'Bronze', 'bronze', ['dpsActive >= 300']),
        ],
      },
    },
    {
      key: 'clean-raid-night',
      name: 'Clean raid night',
      blurb: 'Each raid night: your deaths and the raid’s wipes.',
      draft: {
        name: 'Clean raid night',
        scope: 'raid',
        subjects: 'self:*',
        grain: 'night',
        zones: [],
        inputs: {},
        template: 'clean-raid-night',
        tiers: [
          tier(0, 'Gold', 'gold', ['deaths = 0', 'wipes = 0']),
          tier(1, 'Silver', 'silver', ['deaths <= 1', 'wipes <= 1']),
          tier(2, 'Bronze', 'bronze', ['deaths <= 2']),
        ],
      },
    },
    {
      key: 'raid-roster',
      name: 'Raid roster by role',
      blurb: 'Everyone your log saw on raid nights, each against the others in their role.',
      draft: {
        name: 'Raid roster',
        scope: 'raid',
        subjects: 'members',
        grain: 'night',
        zones: [],
        inputs: {},
        template: 'raid-roster',
        tiers: [
          tier(0, 'Gold', 'gold', ['vsGroupPct >= 110', 'deaths = 0'], 'damage'),
          tier(1, 'Silver', 'silver', ['vsGroupPct >= 95', 'deaths <= 1'], 'damage'),
          tier(2, 'Bronze', 'bronze', ['vsGroupPct >= 80'], 'damage'),
          tier(0, 'Gold', 'gold', ['vsGroupPct >= 110', 'overhealPct <= 30'], 'healing'),
          tier(1, 'Silver', 'silver', ['vsGroupPct >= 90'], 'healing'),
          tier(2, 'Bronze', 'bronze', ['vsGroupPct >= 75'], 'healing'),
          tier(0, 'Gold', 'gold', ['deaths = 0', 'activePct >= 90'], 'tank'),
          tier(1, 'Silver', 'silver', ['deaths <= 1'], 'tank'),
        ],
      },
    },
    {
      key: 'healer-efficiency',
      name: 'Healer efficiency',
      blurb: 'Every dungeon run as a healer: healing while engaged and how much of it was overheal.',
      draft: {
        name: 'Healer efficiency',
        scope: 'run',
        subjects: 'self:*',
        grain: 'run',
        zones: [],
        inputs: {},
        template: 'healer-efficiency',
        tiers: [
          tier(0, 'Gold', 'gold', ['hpsActive >= 300', 'overhealPct <= 25']),
          tier(1, 'Silver', 'silver', ['hpsActive >= 220', 'overhealPct <= 35']),
          tier(2, 'Bronze', 'bronze', ['overhealPct <= 45']),
        ],
      },
    },
    {
      key: 'weekly-gold',
      name: 'Weekly gold',
      blurb: gold ? `Each week: how much ${gold.label} went up.` : 'Each week: how much your gold went up.',
      ...(gold ? {} : { unavailable: 'Track gold from an addon first (BagBrother has a recipe), then this template appears.' }),
      draft: {
        name: 'Weekly gold',
        scope: 'character',
        subjects: gold?.character ? `self:${gold.character}` : 'self:*',
        grain: 'week',
        zones: [],
        inputs: gold ? { gold: gold.id } : {},
        template: 'weekly-gold',
        // copper: 1000g, 300g, 100g
        tiers: [
          tier(0, 'Gold', 'gold', ['inputs.gold.delta >= 10000000']),
          tier(1, 'Silver', 'silver', ['inputs.gold.delta >= 3000000']),
          tier(2, 'Bronze', 'bronze', ['inputs.gold.delta >= 1000000']),
        ],
      },
    },
  ];
}

export function template(store: Store, installs: InstallInfo[], key: string | null): Template | undefined {
  return key ? templates(store, installs).find((t) => t.key === key && !t.unavailable) : undefined;
}
