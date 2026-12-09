/**
 * The series catalog: everything PortalStone records over time from addons, as one list.
 *
 * THIS IS THE CONTRACT for features that compare or summarise addon data — dashboards (compare
 * cards), reports and scorecards. They read series, never addon files or query expressions, so they
 * work the same whether a number came from a tracked value or from a user's query, and whichever
 * addon wrote it.
 *
 *   tracked:<id>        a tracked number (set metrics stay on the Tracked page and are not here)
 *   query:<id>          a saved query; a breakdown's parent is its total
 *   query:<id>/<key>    one key of a breakdown query (usually one character)
 *   scorecard:<id>/<subject>  a scorecard's tier per graded occasion: the best tier is the
 *                       number of tiers, the next one less, "no tier" 0. Not offered as a
 *                       scorecard input (a card cannot grade on its own grades).
 *
 * `character` is the owner key the Tracked page uses (the roster key, or `addon:<name>` for a
 * character only an addon knows), so the same character from two addons lines up. Series of hidden
 * characters, and hidden keys of a breakdown, are left out here, once, for every consumer.
 */
import type { InstallInfo } from './discover';
import type { AddonQueryRow, CharacterRow, Store, TrackedMetricRow, TrackedSampleRow } from './store';
import { metricOwners, ownerOfName } from './ui/owners';
import { trackUnit, type TrackUnit } from './ui/dashboardData';
import { results, scorecard, scorecards, subjects } from './scorecards/db';
import { tiersFor } from './scorecards/model';

export type SeriesKind = 'number' | 'breakdown' | 'rows' | 'text';

export interface Series {
  id: string;
  label: string;
  /** the label without the character: what the series measures ('Gold by character') */
  name: string;
  /** the SavedVariables file it comes from, e.g. 'BagBrother.lua' */
  addon: string;
  source: 'tracked' | 'query' | 'scorecard';
  unit: TrackUnit;
  /** owner key when the series is about one character, else null */
  character: string | null;
  /** the character's display name, when `character` is set */
  characterName: string | null;
  kind: SeriesKind;
  /** a number over time: can sit beside other series on one chart */
  comparable: boolean;
}

export interface SeriesPoint {
  ts_ms: number;
  value: number;
}

/** How many of a breakdown's newest samples are read to find its keys. */
const KEY_SAMPLES = 50;

export function parseResult(json: string | null): unknown {
  if (!json) return null;
  try {
    return JSON.parse(json);
  } catch {
    return null;
  }
}

/** The owner of a breakdown key, and whether the user hid that character. */
export function keyOwner(roster: CharacterRow[], hidden: Set<string>, key: string): { key: string; name: string; hidden: boolean } {
  const o = ownerOfName(roster, key, null);
  return { key: o.key, name: o.name, hidden: hidden.has(o.key) };
}

/** Keys seen in a breakdown query's recent samples, newest sample's order first. */
export function breakdownKeys(store: Store, queryId: number): string[] {
  const keys = new Set<string>();
  const samples = store.querySamples(queryId, null, KEY_SAMPLES).reverse();
  for (const s of samples) {
    const r = parseResult(s.result);
    if (r && typeof r === 'object' && !Array.isArray(r)) for (const k of Object.keys(r)) keys.add(k);
  }
  return [...keys];
}

function querySeries(q: AddonQueryRow, roster: CharacterRow[], hidden: Set<string>, store: Store): Series[] {
  const unit = trackUnit(q.unit);
  const base: Series = {
    id: `query:${q.id}`,
    label: q.name,
    name: q.name,
    addon: q.source_file,
    source: 'query',
    unit,
    character: null,
    characterName: null,
    kind: q.kind,
    comparable: q.kind === 'number' || q.kind === 'breakdown',
  };
  if (q.kind !== 'breakdown') return [base];
  const children = breakdownKeys(store, q.id)
    .map((k) => ({ k, o: keyOwner(roster, hidden, k) }))
    .filter(({ o }) => !o.hidden)
    .map(
      ({ k, o }): Series => ({
        ...base,
        id: `query:${q.id}/${k}`,
        label: `${q.name} · ${k}`,
        kind: 'number',
        character: o.key,
        characterName: o.name,
        comparable: true,
      }),
    );
  return [base, ...children];
}

export function listSeries(
  store: Store,
  /** only used to read the sensor's guids; [] still works, matching sensor characters by name */
  installs: InstallInfo[],
  filter: { addon?: string; character?: string; comparable?: boolean } = {},
): Series[] {
  const roster = store.characters({ includeHidden: true });
  const hidden = store.hiddenKeys();
  const owner = metricOwners(store, installs);
  const out: Series[] = [];
  for (const m of store.trackedMetrics()) {
    if (m.kind !== 'number') continue;
    const o = owner(m);
    if (o && hidden.has(o.key)) continue;
    out.push({
      id: `tracked:${m.id}`,
      label: m.label,
      name: m.entity && m.label.endsWith(` · ${m.entity}`) ? m.label.slice(0, -(m.entity.length + 3)) : m.label,
      addon: m.addon_file,
      source: 'tracked',
      unit: trackUnit(m.unit),
      // only a pinned series is one character's; a sum over a path is everyone's
      character: m.entity && o ? o.key : null,
      characterName: m.entity && o ? o.name : null,
      kind: 'number',
      comparable: true,
    });
  }
  for (const q of store.queries()) out.push(...querySeries(q, roster, hidden, store));
  out.push(...scorecardSeries(store, hidden));
  return out.filter(
    (s) =>
      (!filter.addon || s.addon.toLowerCase() === filter.addon.toLowerCase()) &&
      (!filter.character || s.character === filter.character) &&
      (!filter.comparable || s.comparable),
  );
}

/** Each scorecard's subjects as series of tier ranks. Hidden characters are left out. */
function scorecardSeries(store: Store, hidden: Set<string>): Series[] {
  const out: Series[] = [];
  for (const card of scorecards(store)) {
    for (const { subject, name } of subjects(store, card)) {
      if (hidden.has(subject)) continue;
      out.push({
        id: `scorecard:${card.id}/${subject}`,
        label: `${card.name} · ${name}`,
        name: card.name,
        addon: 'Scorecards',
        source: 'scorecard',
        unit: 'plain',
        character: card.subjects === 'members' ? null : subject,
        characterName: card.subjects === 'members' ? null : name,
        kind: 'number',
        comparable: true,
      });
    }
  }
  return out;
}

/** A scorecard's tier for one subject over time, oldest first: best tier = number of tiers, none = 0. */
function scorecardSamples(store: Store, id: number, subject: string, sinceMs: number | null, limit: number): SeriesPoint[] {
  const card = scorecard(store, id);
  if (!card) return [];
  return results(store, card, { subject, sinceMs, limit })
    .map((r) => {
      const list = tiersFor(card, r.role);
      const i = list.findIndex((t) => t.position === r.tier);
      return { ts_ms: r.tsMs, value: i < 0 ? 0 : list.length - i };
    })
    .reverse();
}

/** Parse a series id. */
export function parseSeriesId(
  id: string,
): { source: 'tracked'; id: number } | { source: 'query'; id: number; key: string | null } | { source: 'scorecard'; id: number; key: string } | null {
  const sc = /^scorecard:(\d+)\/(.+)$/s.exec(id);
  if (sc) return { source: 'scorecard', id: Number(sc[1]), key: sc[2]! };
  const t = /^tracked:(\d+)$/.exec(id);
  if (t) return { source: 'tracked', id: Number(t[1]) };
  const q = /^query:(\d+)(?:\/(.+))?$/s.exec(id);
  if (q) return { source: 'query', id: Number(q[1]), key: q[2] ?? null };
  return null;
}

/** Numbers over time, oldest first. Rows and text series have none. */
export function seriesSamples(store: Store, id: string, sinceMs: number | null = null, limit = 2000): SeriesPoint[] {
  const p = parseSeriesId(id);
  if (!p) return [];
  if (p.source === 'scorecard') return scorecardSamples(store, p.id, p.key, sinceMs, limit);
  if (p.source === 'tracked') {
    return store
      .samples(p.id, limit)
      .filter((s) => sinceMs === null || s.ts_ms >= sinceMs)
      .map((s) => ({ ts_ms: s.ts_ms, value: s.value }));
  }
  const samples = store.querySamples(p.id, sinceMs, limit);
  if (p.key === null) {
    return samples.filter((s) => s.value !== null && Number.isFinite(s.value)).map((s) => ({ ts_ms: s.ts_ms, value: s.value! }));
  }
  const out: SeriesPoint[] = [];
  for (const s of samples) {
    const r = parseResult(s.result) as Record<string, unknown> | null;
    const v = r && typeof r === 'object' ? r[p.key] : undefined;
    if (typeof v === 'number' && Number.isFinite(v)) out.push({ ts_ms: s.ts_ms, value: v });
  }
  return out;
}

/** The newest reading of each series. Text series carry their text. */
export function latestBySeries(store: Store, ids: string[]): Map<string, { ts_ms: number; value: number | null; text?: string }> {
  const out = new Map<string, { ts_ms: number; value: number | null; text?: string }>();
  for (const id of ids) {
    const p = parseSeriesId(id);
    if (!p) continue;
    if (p.source === 'scorecard') {
      const last = scorecardSamples(store, p.id, p.key, null, 1).at(-1);
      if (last) out.set(id, { ts_ms: last.ts_ms, value: last.value });
      continue;
    }
    if (p.source === 'tracked') {
      const s = store.latestSample(p.id);
      if (s) out.set(id, { ts_ms: s.ts_ms, value: s.value });
      continue;
    }
    const s = store.latestQuerySample(p.id);
    if (!s) continue;
    const r = parseResult(s.result);
    if (p.key !== null) {
      const v = r && typeof r === 'object' ? (r as Record<string, unknown>)[p.key] : undefined;
      out.set(id, { ts_ms: s.ts_ms, value: typeof v === 'number' ? v : null });
    } else if (typeof r === 'string') {
      out.set(id, { ts_ms: s.ts_ms, value: null, text: r });
    } else {
      out.set(id, { ts_ms: s.ts_ms, value: s.value });
    }
  }
  return out;
}

/**
 * Number queries in the shape session reports read tracked values in, so a query's change across a
 * session is reported beside gold and XP. Ids are negative (-query id) to keep the two apart; the
 * label links through `/query?id=`.
 */
export function queriesAsTracked(store: Store): { metrics: TrackedMetricRow[]; samples: Map<number, TrackedSampleRow[]> } {
  const metrics: TrackedMetricRow[] = [];
  const samples = new Map<number, TrackedSampleRow[]>();
  for (const q of store.queries()) {
    if (q.kind !== 'number') continue;
    const id = -q.id;
    metrics.push({ id, addon_file: q.source_file, global_name: '', path: '[]', label: q.name, unit: q.unit, kind: 'number', entity: null, enabled: 1, created_ms: q.created_ms });
    samples.set(
      id,
      store
        .querySamples(q.id, null, 1000)
        .filter((s) => s.value !== null)
        .map((s) => ({ metric_id: id, ts_ms: s.ts_ms, value: s.value!, instances: 1, min_value: null, max_value: null, members: null, source_file: null, source_mtime_ms: s.source_mtime_ms })),
    );
  }
  return { metrics, samples };
}
