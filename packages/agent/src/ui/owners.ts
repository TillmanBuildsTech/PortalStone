/**
 * Whose a tracked value is, and which characters the user hid.
 *
 * A tracked series is keyed by an addon's name for a character, not by the combat log's identity
 * key, so "is this series hidden" needs the same join the Tracked page uses to group series under a
 * character: the entity (or the character's step in the path), matched against the roster by guid
 * when the sensor recorded one and by name otherwise. A character only an addon knows is keyed
 * `addon:<normalized name>`, which is what the Tracked page hides it under.
 */
import type { InstallInfo } from '../discover';
import type { CharacterRow, Store, TrackedMetricRow } from '../store';
import { isCharacter, normalizedCharacter, sameCharacter } from '../characters';
import { readSensor, SENSOR_FILE } from '../sensor';
import { parsePath } from '../tracking';

export interface Subject {
  name: string;
  /** the path without the global's name, with the character's step turned into a wildcard */
  path: string[];
}

/**
 * The one character a series is about: chosen when it was tracked, or written into its path (tracking
 * `forever["Some Name"].level` straight from the addon page does that).
 */
export function subjectOf(m: TrackedMetricRow, segments: string[], characters: string[]): Subject | null {
  const rel = segments[0] === m.global_name ? segments.slice(1) : segments;
  if (m.entity) return rel.includes('*') ? { name: m.entity, path: rel } : null;
  const at = rel.findIndex((step) => characters.some((c) => sameCharacter(step, c)));
  return at < 0 ? null : { name: rel[at]!, path: rel.map((step, i) => (i === at ? '*' : step)) };
}

export interface Owner {
  /** the roster key, or `addon:<name>` for a character the logs have never seen */
  key: string;
  name: string;
  /** the roster row, when the logs know this character */
  row: CharacterRow | null;
}

/** The owner of an addon's name for a character (with the guid, when the addon recorded one). */
export function ownerOfName(roster: CharacterRow[], name: string, guid: string | null): Owner {
  const row = roster.find((c) => isCharacter(c, { name, guid })) ?? null;
  return row ? { key: row.key, name: row.name, row } : { key: `addon:${normalizedCharacter(name)}`, name, row: null };
}

/**
 * Resolves series to their owners. Built once per request: it reads the full roster (hidden
 * characters included, so their series still find them) and the sensor's guids.
 */
export function metricOwners(store: Store, installs: InstallInfo[]): (m: TrackedMetricRow) => Owner | null {
  const roster = store.characters({ includeHidden: true });
  const names = roster.map((c) => c.name);
  const sensorGuids = new Map(readSensor(installs).chars.map((c) => [c.key, c.meta.guid] as const));
  return (m) => {
    const name = m.entity ?? subjectOf(m, parsePath(m.path), names)?.name;
    if (!name) return null;
    // The sensor's name for a character and the log's can differ outright, so its guid decides.
    const guid = m.addon_file === SENSOR_FILE ? (sensorGuids.get(name) ?? null) : null;
    return ownerOfName(roster, name, guid);
  };
}

/**
 * Ids of the tracked series that belong to a hidden character. Empty, and free, when nobody is
 * hidden. Shared series (sums, account-wide values) belong to no one and are never hidden.
 */
export function hiddenMetricIds(store: Store, installs: InstallInfo[]): Set<number> {
  const hidden = store.hiddenKeys();
  if (hidden.size === 0) return new Set();
  const owner = metricOwners(store, installs);
  return new Set(
    store
      .trackedMetrics()
      .filter((m) => {
        const o = owner(m);
        return o !== null && hidden.has(o.key);
      })
      .map((m) => m.id),
  );
}

/** Tracked series minus those of hidden characters. */
export function visibleTrackedMetrics(store: Store, installs: InstallInfo[]): TrackedMetricRow[] {
  const hidden = hiddenMetricIds(store, installs);
  const all = store.trackedMetrics();
  return hidden.size ? all.filter((m) => !hidden.has(m.id)) : all;
}
