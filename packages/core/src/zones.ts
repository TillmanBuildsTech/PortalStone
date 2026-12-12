/**
 * What kind of place is this?
 *
 * Keyed by name, not id: Forever reuses zone ids across different zones (Durotar, Orgrimmar and
 * The Barrens all report id 1; Undercity and Tirisfal Glades both report 0), so the id is a
 * continent/world hint at best. Names are the only stable key in the log.
 *
 * Anything not listed falls back to the instance difficulty its ZONE_CHANGE carried: WoW Forever
 * adds dungeons of its own (Krol'dok Stronghold) that no list knows, and the difficulty is what
 * says they are instances. With no difficulty it is a plain 'zone', the safe default: the entry
 * still appears as its own segment, it just isn't labelled as an instance.
 */
export type ZoneKind = 'battleground' | 'dungeon' | 'raid' | 'city' | 'zone';

const KIND_BY_NAME: Record<string, ZoneKind> = {
  // battlegrounds
  'Warsong Gulch': 'battleground',
  'Arathi Basin': 'battleground',
  'Alterac Valley': 'battleground',

  // capitals. The log names some with a "City" suffix (Stormwind City) and some without
  // (Ironforge), so both forms are listed where they differ.
  Undercity: 'city',
  Orgrimmar: 'city',
  'Thunder Bluff': 'city',
  Darnassus: 'city',
  Stormwind: 'city',
  'Stormwind City': 'city',
  Ironforge: 'city',

  // classic dungeons
  'The Deadmines': 'dungeon',
  'Wailing Caverns': 'dungeon',
  'Ragefire Chasm': 'dungeon',
  'Shadowfang Keep': 'dungeon',
  'Blackfathom Deeps': 'dungeon',
  Gnomeregan: 'dungeon',
  'Razorfen Kraul': 'dungeon',
  'Razorfen Downs': 'dungeon',
  'Scarlet Monastery': 'dungeon',
  Uldaman: 'dungeon',
  "Zul'Farrak": 'dungeon',
  Maraudon: 'dungeon',
  'The Temple of Atal\'Hakkar': 'dungeon',
  'Blackrock Depths': 'dungeon',
  'Lower Blackrock Spire': 'dungeon',
  'Upper Blackrock Spire': 'dungeon',
  'Dire Maul': 'dungeon',
  Stratholme: 'dungeon',
  Scholomance: 'dungeon',
  // The Stockade sits inside Stormwind; the log has been seen to write both spellings.
  'The Stockade': 'dungeon',
  'The Stockades': 'dungeon',

  // classic raids
  'Molten Core': 'raid',
  "Onyxia's Lair": 'raid',
  'Blackwing Lair': 'raid',
  "Zul'Gurub": 'raid',
  "Ruins of Ahn'Qiraj": 'raid',
  "Temple of Ahn'Qiraj": 'raid',
  Naxxramas: 'raid',
};

/** Raid difficulty ids (10, 25, 40 and 20 player, normal and heroic); any other non-zero id is a dungeon. */
const RAID_DIFFICULTIES = new Set([3, 4, 5, 6, 7, 9, 14, 15, 16, 17, 148, 175, 176, 185, 186, 215, 226]);

export function zoneKind(name: string | null | undefined, difficulty = 0): ZoneKind {
  const listed = name ? KIND_BY_NAME[name] : undefined;
  if (listed) return listed;
  if (!difficulty) return 'zone';
  return RAID_DIFFICULTIES.has(difficulty) ? 'raid' : 'dungeon';
}

/** The difficulty that stands for a kind, to seed a resumed read with what the stored row knew. */
export function difficultyFor(kind: string | null | undefined): number {
  return kind === 'raid' ? 9 : kind === 'dungeon' ? 1 : 0;
}

/** Instances are the runs worth listing on their own; open-world zones roll up into a session. */
export function isInstance(kind: ZoneKind): boolean {
  return kind === 'dungeon' || kind === 'raid' || kind === 'battleground';
}
