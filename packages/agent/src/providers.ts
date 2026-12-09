/**
 * The capability registry, as far as it is known today.
 *
 * `SPEC-providers-and-capabilities.md` names the capabilities; this table is the short list of
 * SavedVariables files the project expects to read them from. It is deliberately data, not code:
 * a file listed here is a *candidate* provider, and the SavedVariables browser shows what it
 * really exposes rather than trusting this table.
 */
export interface ProviderNote {
  /** stable provider id, independent of the file it came from */
  id: string;
  /** capabilities this provider is expected to satisfy */
  caps: string[];
  /** ready-made queries, shown on the addon page; each verified against this file's real shape */
  recipes?: Recipe[];
}

/** A query a player can track in one click, or open and change. */
export interface Recipe {
  id: string;
  name: string;
  what: string;
  expression: string;
  unit: 'plain' | 'copper' | 'seconds' | 'percent';
  display: 'stat' | 'line' | 'bar' | 'pie' | 'table' | 'text';
}

// Realms are a wildcard: BagBrother keys characters under their realm (`forever` on this server).
const BAGBROTHER_RECIPES: Recipe[] = [
  { id: 'gold-total', name: 'Total gold', what: 'every character on every account, added up', expression: '$sum(BrotherBags.*.*.money)', unit: 'copper', display: 'line' },
  {
    id: 'gold-by-character',
    name: 'Gold by character',
    what: 'who holds the money',
    expression: '$merge(BrotherBags.*.$entries($)[$exists(value.money)].{ key: value.money })',
    unit: 'copper',
    display: 'bar',
  },
];

export const PROVIDERS: Record<string, ProviderNote> = {
  'Attune.lua': { id: 'sv.attune', caps: ['progression.attunement', 'roster.levels'] },
  'RareScanner.lua': { id: 'sv.rarescan', caps: ['rare.spawns'] },
  'Questie.lua': { id: 'sv.questie', caps: ['quest.completion'] },
  'QuestieTrace.lua': { id: 'sv.questietrace', caps: ['world.mapdata'] },
  'BagBrother.lua': { id: 'sv.bagbrother', caps: ['character.money', 'character.inventory'], recipes: BAGBROTHER_RECIPES },
  'BagSync.lua': { id: 'sv.bagsync', caps: ['character.money', 'character.inventory'] },
  'Bagnon.lua': { id: 'sv.bagnon', caps: ['character.inventory'] },
  'AtlasLootContinued.lua': { id: 'sv.atlasloot', caps: ['world.loottables'] },
  'Blizzard_AuctionHouseUI.lua': { id: 'blizzard.auctionhouse', caps: ['auction.prices'] },
  'TradeSkillMaster.lua': { id: 'sv.tsm', caps: ['auction.prices', 'profession.skills', 'character.money'] },
  'DBM-Core.lua': { id: 'sv.dbm', caps: [] },
  'Plater.lua': { id: 'sv.plater', caps: [] },
  'HealBot.lua': { id: 'sv.healbot', caps: [] },
  // Our own addon. It exists for the capabilities no other file can supply: the combat log has no
  // talent event, no gear, no professions and no lockouts, and third-party rosters only know their
  // own members. See docs/SENSOR.md.
  'PortalStone.lua': {
    id: 'addon.ours',
    caps: ['character.spec', 'character.gear', 'character.played', 'profession.skills', 'instance.lockouts', 'roster.group'],
    recipes: [
      {
        id: 'played-by-character',
        name: 'Played time by character',
        what: 'where your hours went',
        expression: '$merge(PortalStoneDB.chars.$entries($)[$exists(value.played.total)].{ (value.meta.name ? value.meta.name : key): value.played.total })',
        unit: 'seconds',
        display: 'bar',
      },
      {
        id: 'level-by-character',
        name: 'Level by character',
        what: 'every character\'s level, side by side',
        expression: '$merge(PortalStoneDB.chars.$entries($)[$exists(value.meta.level)].{ (value.meta.name ? value.meta.name : key): value.meta.level })',
        unit: 'plain',
        display: 'bar',
      },
    ],
  },
};

export function providerFor(fileName: string): ProviderNote | undefined {
  return PROVIDERS[fileName];
}
