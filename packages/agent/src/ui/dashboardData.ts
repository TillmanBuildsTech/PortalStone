/**
 * The data side of dashboards: what a card can show, and the numbers behind it.
 *
 * A dashboard card is a (metric, view, range) triple. This module is the contract between them:
 * every metric declares its unit and its shape —
 *
 *   time   a series measured at a moment     (a session, a SavedVariables flush)
 *   split  a total broken into categories   (zones, bag droppers)
 *
 * Shape decides which views are honest. A line over categories would invent an ordering, so `line`
 * only applies to time metrics and `pie` only to splits. Everything else works for both.
 *
 * A card's range is a window in minutes, applied by the metric's reader. 0 means all time. The
 * window is relative to now, not to the newest point: "last 24 hours" that quietly shows last week
 * is worse than an honest empty state.
 *
 * No HTML lives here: pages render, this computes.
 */
import type { AddonQueryRow, SessionRow, Store, TrackedMetricRow, ZoneAggregateRow } from '../store';
import { keyOwner, listSeries, parseResult, seriesSamples, type Series } from '../series';
import { scorecards as allScorecards, subjects as scorecardSubjects } from '../scorecards/db';
import type { InstallInfo } from '../discover';
import { isCharacter } from '../characters';
import { readSensor, SENSOR_FILE } from '../sensor';
import { hiddenMetricIds } from './owners';
import { compact, dateLabel, num, quantity, quantityAxis, when } from './format';

/**
 * The character a card is scoped to, resolved against both name spaces the app joins.
 *
 * `character` is the combat-log identity key used by session and zone metrics. A tracked metric,
 * though, is keyed by the addon's own name for a character, so matching one to the scoped character
 * needs the name and (for the sensor, which records it) the guid as well — `sensorGuids` maps a
 * sensor entity key to its guid. Null, or a null `character`, means "all characters": nothing is
 * filtered out.
 */
export interface MetricScope {
  character: string | null;
  name: string | null;
  guid: string | null;
  sensorGuids: Map<string, string | null>;
  /** tracked series of hidden characters: their cards show nothing, as if the series were empty */
  hiddenMetrics?: Set<number>;
}

/**
 * Build the scope for a request. Reading the sensor is only needed when a character is actually
 * chosen, so the all-characters view pays nothing for it.
 */
export function metricScope(
  character: string | null,
  name: string | null,
  guid: string | null,
  installs: InstallInfo[],
  store?: Store,
): MetricScope {
  const sensorGuids = new Map<string, string | null>();
  if (character) for (const c of readSensor(installs).chars) sensorGuids.set(c.key, c.meta.guid);
  return { character, name, guid, sensorGuids, hiddenMetrics: store ? hiddenMetricIds(store, installs) : undefined };
}

/**
 * `text` (a query that answers in words) and `rows` (a query that returns a table) only come from
 * saved queries: text shows as one line, rows only as a table.
 */
export type MetricShape = 'time' | 'split' | 'text' | 'rows' | 'compare';
export type CardView = 'stat' | 'bar' | 'pie' | 'line' | 'table' | 'text';
export type CardSpan = 1 | 2;
export type Unit = 'damage' | 'healing' | 'count' | 'seconds' | 'copper' | 'percent' | 'plain';

/** The units a tracked value or a query can be shown in. Anything unknown reads as a plain number. */
export const TRACK_UNITS = ['plain', 'copper', 'seconds', 'percent'] as const;
export type TrackUnit = (typeof TRACK_UNITS)[number];
export function trackUnit(raw: string | null | undefined): TrackUnit {
  return (TRACK_UNITS as readonly string[]).includes(raw ?? '') ? (raw as TrackUnit) : 'plain';
}

export interface CardPoint {
  label: string;
  value: number;
  /** present only on time metrics: where the point sits on the clock */
  ts?: number;
  /** 'damage', 'healing' or a zone kind, which paints bars in the app's own colours */
  kind?: string;
  href?: string;
  title?: string;
}

export interface MetricDef {
  id: string;
  label: string;
  group: 'combat' | 'places' | 'bags' | 'tracked' | 'queries' | 'scorecards' | 'compare';
  shape: MetricShape;
  unit: Unit;
  /** what a stat card leads with: the last reading, or the sum of the categories */
  stat: 'total' | 'latest';
  description: string;
  /**
   * The points in the window. `scope` scopes the metric to one character; a metric that adds
   * sessions up has to honour it or a card silently mixes an alt's numbers with a main's.
   */
  points(store: Store, sinceMs: number | null, scope?: MetricScope | null): CardPoint[];
  /** text metrics: the newest answer in the window */
  text?(store: Store, sinceMs: number | null): { value: string; ts: number } | null;
  /** rows metrics: the newest table in the window */
  rows?(store: Store, sinceMs: number | null): QueryRows | null;
  /** compare metrics: each series' points in the window */
  multi?(store: Store, sinceMs: number | null, scope?: MetricScope | null): CompareLine[];
}

/** One series on a compare card. */
export interface CompareLine {
  series: Series;
  color: string;
  points: { t: number; value: number }[];
}

/** Series colours on a compare card, in order. Distinct from each other on the dark theme. */
export const SERIES_COLORS = ['#6ea8fe', '#ffd166', '#56d364', '#ff7b9c', '#bc8cff', '#ffa657'];
export const COMPARE_MAX = 6;

export interface QueryRows {
  columns: string[];
  rows: Record<string, unknown>[];
  ts: number;
}

export const GROUPS: { id: MetricDef['group']; label: string }[] = [
  { id: 'combat', label: 'combat — per session over time' },
  { id: 'places', label: 'places — per zone' },
  { id: 'bags', label: 'bags — drop counts' },
  { id: 'tracked', label: 'tracked values — from addons' },
  { id: 'queries', label: 'queries — your own logic' },
  { id: 'scorecards', label: 'scorecards — your tiers over time' },
];

export const VIEWS: { id: CardView; label: string; hint: string }[] = [
  { id: 'stat', label: 'static value', hint: 'one number' },
  { id: 'bar', label: 'bar chart', hint: 'one column per point' },
  { id: 'pie', label: 'pie chart', hint: 'share of the whole' },
  { id: 'line', label: 'line chart', hint: 'over time' },
  { id: 'table', label: 'table', hint: 'the exact rows' },
  { id: 'text', label: 'text', hint: 'one answer in words' },
];

/** The size a card starts at, in gridstack's 12-column grid. Resizing is a drag away. */
export const DEFAULT_SIZE: Record<CardView, { w: number; h: number }> = {
  stat: { w: 4, h: 2 },
  bar: { w: 6, h: 3 },
  pie: { w: 6, h: 3 },
  line: { w: 12, h: 3 },
  table: { w: 6, h: 4 },
  text: { w: 4, h: 2 },
};

export type CardTier = 'xs' | 'sm' | 'md' | 'lg';

/**
 * How much room a card has, in the four buckets the layout cares about. Width decides whether
 * labels and the legend fit beside a chart; height decides how many rows a table can show.
 */
export function cardTier(w: number, h: number): CardTier {
  if (w <= 3 || h <= 2) return 'xs';
  if (w <= 5) return 'sm';
  if (w <= 8 || h <= 3) return 'md';
  return 'lg';
}

export interface RangeOption {
  minutes: number;
  label: string;
  short: string;
}

/** Preset windows, in the units a player thinks in: minutes, hours, days. 0 is all time. */
export const RANGES: RangeOption[] = [
  { minutes: 0, label: 'all time', short: 'all time' },
  { minutes: 15, label: 'last 15 minutes', short: '15m' },
  { minutes: 60, label: 'last hour', short: '1h' },
  { minutes: 360, label: 'last 6 hours', short: '6h' },
  { minutes: 1440, label: 'last 24 hours', short: '24h' },
  { minutes: 10080, label: 'last 7 days', short: '7d' },
  { minutes: 43200, label: 'last 30 days', short: '30d' },
];

export function isRange(minutes: number): boolean {
  return RANGES.some((r) => r.minutes === minutes);
}

export function rangeLabel(minutes: number, short = false): string {
  const preset = RANGES.find((r) => r.minutes === minutes);
  if (preset) return short ? preset.short : preset.label;
  if (minutes <= 0) return 'all time';
  if (minutes % 1440 === 0) return `last ${minutes / 1440} days`;
  if (minutes % 60 === 0) return `last ${minutes / 60} hours`;
  return `last ${minutes} minutes`;
}

/** The window start for a card, or null for all time. `now` is injectable for tests. */
export function rangeStart(minutes: number, now = Date.now()): number | null {
  return minutes > 0 ? now - minutes * 60_000 : null;
}

export function isCardView(s: string): s is CardView {
  return VIEWS.some((v) => v.id === s);
}

/** The views that mean something for a shape. `bar` and `table` mean something for both. */
export function viewsFor(shape: MetricShape): CardView[] {
  if (shape === 'text') return ['text'];
  if (shape === 'rows') return ['table'];
  if (shape === 'compare') return ['line', 'bar', 'table'];
  return shape === 'time' ? ['stat', 'line', 'bar', 'table'] : ['stat', 'bar', 'pie', 'table'];
}

export function viewFits(shape: MetricShape, view: CardView): boolean {
  return viewsFor(shape).includes(view);
}

export function defaultView(shape: MetricShape): CardView {
  if (shape === 'text') return 'text';
  if (shape === 'rows') return 'table';
  if (shape === 'compare') return 'line';
  return shape === 'time' ? 'line' : 'bar';
}

/** How a shape reads in a picker. */
export function shapeLabel(shape: MetricShape): string {
  return shape === 'time' ? 'over time' : shape === 'split' ? 'by category' : shape === 'compare' ? 'series side by side' : shape === 'text' ? 'text' : 'rows';
}

/** Readable unit formatting: copper is money, seconds are durations, everything else is a count. */
export function formatUnit(value: number, unit: Unit): string {
  if (unit === 'copper') return quantity(value, 'copper');
  if (unit === 'seconds') return quantity(value, 'seconds');
  if (unit === 'percent') return quantity(value, 'percent');
  return num(value);
}

export function formatUnitAxis(value: number, unit: Unit): string {
  if (unit === 'copper') return quantityAxis(value, 'copper');
  if (unit === 'seconds') return quantityAxis(value, 'seconds');
  if (unit === 'percent') return quantityAxis(value, 'percent');
  return compact(value);
}

/** The colour a chart uses for a unit, matching the colours elsewhere in the app. */
export function colorForUnit(unit: Unit): string {
  if (unit === 'damage') return '#6ea8fe';
  if (unit === 'healing') return '#56d364';
  if (unit === 'copper') return '#ffd166';
  if (unit === 'seconds') return '#bc8cff';
  if (unit === 'percent') return '#5fcf6b';
  return '#6ea8fe';
}

/** A session label that still reads on a crowded axis; the full clock lives in the tooltip. */
function sessionPoints(
  store: Store,
  sinceMs: number | null,
  pick: (s: SessionRow) => number,
  character: string | null = null,
): CardPoint[] {
  const sessions = store
    .listSessions(2000, character)
    .filter((s) => sinceMs === null || s.start_ms >= sinceMs);
  // Oldest first: a trend reads left to right. A cap keeps an "all time" card from drawing
  // thousands of one-pixel bars.
  const capped = sessions.length > 300 ? sessions.slice(0, 300) : sessions;
  return capped
    .slice()
    .reverse()
    .map((s) => ({
      label: dateLabel(s.start_ms, s.offset_min),
      value: pick(s),
      ts: s.start_ms,
      href: `/session?id=${s.id}`,
      title: `${when(s.start_ms, s.offset_min)} · ${s.zone_name ?? 'unknown zone'}`,
    }));
}

function zonePoints(
  store: Store,
  sinceMs: number | null,
  pick: (z: ZoneAggregateRow) => number,
  character: string | null = null,
): CardPoint[] {
  return store.zoneAggregates(sinceMs, character).map((z) => ({
    label: z.zone_name,
    value: pick(z),
    kind: z.kind,
    title: `${z.zone_name} · ${z.runs} run${z.runs === 1 ? '' : 's'}`,
  }));
}

const COMBAT: MetricDef[] = [
  {
    id: 'session_damage',
    label: 'damage per session',
    group: 'combat',
    shape: 'time',
    unit: 'damage',
    stat: 'latest',
    description: 'Damage you dealt, totalled for each session in the window.',
    points: (store, since, scope) => sessionPoints(store, since, (s) => s.damage_done, scope?.character ?? null),
  },
  {
    id: 'session_healing',
    label: 'healing per session',
    group: 'combat',
    shape: 'time',
    unit: 'healing',
    stat: 'latest',
    description: 'Healing you did, totalled for each session in the window.',
    points: (store, since, scope) => sessionPoints(store, since, (s) => s.healing_done, scope?.character ?? null),
  },
  {
    id: 'session_damage_taken',
    label: 'damage taken per session',
    group: 'combat',
    shape: 'time',
    unit: 'damage',
    stat: 'latest',
    description: 'Damage you took, totalled for each session in the window.',
    points: (store, since, scope) => sessionPoints(store, since, (s) => s.damage_taken, scope?.character ?? null),
  },
  {
    id: 'session_kills',
    label: 'kills per session',
    group: 'combat',
    shape: 'time',
    unit: 'count',
    stat: 'latest',
    description: 'Killing blows you landed, per session in the window.',
    points: (store, since, scope) => sessionPoints(store, since, (s) => s.kills, scope?.character ?? null),
  },
  {
    id: 'session_deaths',
    label: 'your deaths per session',
    group: 'combat',
    shape: 'time',
    unit: 'count',
    stat: 'latest',
    description: 'Times you died, per session in the window.',
    points: (store, since, scope) => sessionPoints(store, since, (s) => s.my_deaths, scope?.character ?? null),
  },
  {
    id: 'session_casts',
    label: 'casts per session',
    group: 'combat',
    shape: 'time',
    unit: 'count',
    stat: 'latest',
    description: 'Spells you cast, per session in the window.',
    points: (store, since, scope) => sessionPoints(store, since, (s) => s.casts, scope?.character ?? null),
  },
  {
    id: 'session_time',
    label: 'time played per session',
    group: 'combat',
    shape: 'time',
    unit: 'seconds',
    stat: 'latest',
    description: 'Wall-clock length of each session in the window.',
    points: (store, since, scope) => sessionPoints(store, since, (s) => s.duration_s, scope?.character ?? null),
  },
  {
    id: 'session_combat_time',
    label: 'time in combat per session',
    group: 'combat',
    shape: 'time',
    unit: 'seconds',
    stat: 'latest',
    description: 'Time actually spent engaged, per session in the window.',
    points: (store, since, scope) => sessionPoints(store, since, (s) => s.engaged_s, scope?.character ?? null),
  },
];

const PLACES: MetricDef[] = [
  {
    id: 'zone_damage',
    label: 'damage by zone',
    group: 'places',
    shape: 'split',
    unit: 'damage',
    stat: 'total',
    description: 'Every zone you dealt damage in during the window, largest first.',
    points: (store, since, scope) => zonePoints(store, since, (z) => z.damage_done, scope?.character ?? null),
  },
  {
    id: 'zone_healing',
    label: 'healing by zone',
    group: 'places',
    shape: 'split',
    unit: 'healing',
    stat: 'total',
    description: 'Every zone you healed in during the window, largest first.',
    points: (store, since, scope) => zonePoints(store, since, (z) => z.healing_done, scope?.character ?? null),
  },
  {
    id: 'zone_time',
    label: 'time spent by zone',
    group: 'places',
    shape: 'split',
    unit: 'seconds',
    stat: 'total',
    description: 'Wall-clock time in each zone visit, added up over the window.',
    points: (store, since, scope) => zonePoints(store, since, (z) => z.duration_s, scope?.character ?? null),
  },
  {
    id: 'zone_kills',
    label: 'kills by zone',
    group: 'places',
    shape: 'split',
    unit: 'count',
    stat: 'total',
    description: 'Killing blows you landed, grouped by zone, over the window.',
    points: (store, since, scope) => zonePoints(store, since, (z) => z.kills, scope?.character ?? null),
  },
  {
    id: 'zone_deaths',
    label: 'your deaths by zone',
    group: 'places',
    shape: 'split',
    unit: 'count',
    stat: 'total',
    description: 'Where you died during the window, grouped by zone.',
    points: (store, since, scope) => zonePoints(store, since, (z) => z.my_deaths, scope?.character ?? null),
  },
  {
    id: 'zone_runs',
    label: 'visits by zone',
    group: 'places',
    shape: 'split',
    unit: 'count',
    stat: 'total',
    description: 'How many times you visited each zone in the window.',
    points: (store, since, scope) => zonePoints(store, since, (z) => z.runs, scope?.character ?? null),
  },
];

const BAGS: MetricDef[] = [
  {
    id: 'bags_zone',
    label: 'bag drops by zone',
    group: 'bags',
    shape: 'split',
    unit: 'count',
    stat: 'total',
    description: 'Where sleeping bags were unrolled during the window.',
    points: (store, since) =>
      store.bagDropStats(since).zones.map((z) => ({
        label: z.zone_name,
        value: z.count,
        title: `${z.zone_name} · ${z.count} drop${z.count === 1 ? '' : 's'}`,
      })),
  },
  {
    id: 'bags_player',
    label: 'bag drops by player',
    group: 'bags',
    shape: 'split',
    unit: 'count',
    stat: 'total',
    description: 'Who unrolled bags during the window. The log names the caster, not who benefited.',
    points: (store, since) =>
      store.bagDropStats(since).droppers.map((p) => ({
        label: p.mine ? `${p.name} (you)` : p.name,
        value: p.count,
        title: `${p.name} · ${p.count} drop${p.count === 1 ? '' : 's'}`,
      })),
  },
];

/**
 * Tracked addon properties become metrics on the fly, because the user can add, rename and remove
 * them at any time. Only numeric series are chartable; sets (equipment, attunements) are members
 * diffed at each flush and belong on the tracked page.
 */
function trackedMetrics(store: Store): MetricDef[] {
  return store
    .trackedMetrics()
    .filter((m) => m.kind === 'number')
    .map((m: TrackedMetricRow): MetricDef => ({
      id: `tracked:${m.id}`,
      label: m.label,
      group: 'tracked',
      shape: 'time',
      unit: trackUnit(m.unit),
      stat: 'latest',
      description: `Sampled from ${m.addon_file} at every SavedVariables flush.`,
      points: (s, since, scope) => trackedPoints(s, m, since, scope),
    }));
}

/**
 * When a character is chosen, a tracked series is only theirs if it is pinned to them. A series
 * pinned to someone else is someone else's number, and an unpinned one is a sum over every wallet —
 * neither is this character's, so the card shows nothing rather than a misleading figure. Unscoped,
 * every series is shown as stored. This is the same rule the sessions page applies to its cards.
 */
function trackedBelongsToScope(metric: TrackedMetricRow, scope: MetricScope): boolean {
  if (metric.entity === null) return false;
  const guid = metric.addon_file === SENSOR_FILE ? (scope.sensorGuids.get(metric.entity) ?? null) : null;
  return isCharacter({ name: scope.name, guid: scope.guid }, { name: metric.entity, guid });
}

function trackedPoints(
  store: Store,
  metric: TrackedMetricRow,
  sinceMs: number | null,
  scope?: MetricScope | null,
): CardPoint[] {
  if (scope?.hiddenMetrics?.has(metric.id)) return [];
  if (scope?.character && !trackedBelongsToScope(metric, scope)) return [];
  const unit: Unit = trackUnit(metric.unit);
  return store
    .samples(metric.id, 2000)
    .filter((sample) => sinceMs === null || sample.ts_ms >= sinceMs)
    .map((sample) => ({
      label: dateLabel(sample.ts_ms),
      value: sample.value,
      ts: sample.ts_ms,
      title: `${when(sample.ts_ms)} · ${formatUnit(sample.value, unit)}`,
    }));
}

/* ---------------------------------------------------------------------------------------------
 * Saved queries. Each becomes one metric whose shape follows what the query returns.
 * ------------------------------------------------------------------------------------------- */

/** Rows with exactly one text column and one number column read as labelled points. */
export function labelledPair(rows: Record<string, unknown>[]): { label: string; value: string } | null {
  const first = rows[0];
  if (!first) return null;
  const cols = Object.keys(first).filter((k) => k !== 'account');
  const text = cols.filter((k) => rows.every((r) => typeof r[k] === 'string'));
  const nums = cols.filter((k) => rows.every((r) => typeof r[k] === 'number'));
  return text.length === 1 && nums.length === 1 && cols.length === 2 ? { label: text[0]!, value: nums[0]! } : null;
}

/** The shape a query of this kind (and, for rows, this result) takes on a card. */
export function queryShape(kind: AddonQueryRow['kind'], latest: unknown): MetricShape {
  if (kind === 'number') return 'time';
  if (kind === 'breakdown') return 'split';
  if (kind === 'text') return 'text';
  return Array.isArray(latest) && labelledPair(latest as Record<string, unknown>[]) ? 'split' : 'rows';
}

export function columnsOf(rows: Record<string, unknown>[]): string[] {
  const cols = new Set<string>();
  for (const r of rows.slice(0, 200)) for (const k of Object.keys(r)) cols.add(k);
  return [...cols];
}

/**
 * Points of a split from one result. A breakdown is one point per key; when a character is chosen
 * only that character's key stays. Hidden characters' keys are always left out.
 */
export function splitPoints(store: Store, kind: AddonQueryRow['kind'], result: unknown, unit: Unit, scope?: MetricScope | null): CardPoint[] {
  if (kind === 'breakdown' && result && typeof result === 'object' && !Array.isArray(result)) {
    const roster = store.characters({ includeHidden: true });
    const hidden = store.hiddenKeys();
    return Object.entries(result as Record<string, unknown>)
      .filter(([k, v]) => typeof v === 'number' && !keyOwner(roster, hidden, k).hidden)
      .filter(([k]) => !scope?.character || isCharacter({ name: scope.name, guid: scope.guid }, { name: k, guid: null }))
      .map(([k, v]) => ({ label: k, value: v as number, title: `${k}: ${formatUnit(v as number, unit)}` }));
  }
  if (kind === 'rows' && Array.isArray(result)) {
    const pair = labelledPair(result as Record<string, unknown>[]);
    if (!pair) return [];
    return (result as Record<string, unknown>[]).map((r) => ({
      label: String(r[pair.label]),
      value: r[pair.value] as number,
      title: `${String(r[pair.label])}: ${formatUnit(r[pair.value] as number, unit)}`,
    }));
  }
  return [];
}

/** The newest sample in the window, parsed. */
function latestResult(store: Store, q: AddonQueryRow, sinceMs: number | null): { result: unknown; ts: number } | null {
  const s = store.querySamples(q.id, sinceMs, 1)[0];
  return s ? { result: parseResult(s.result), ts: s.ts_ms } : null;
}

export function queryMetric(store: Store, q: AddonQueryRow): MetricDef {
  const unit: Unit = trackUnit(q.unit);
  const latest = q.kind === 'rows' ? store.latestQuerySample(q.id) : undefined;
  const shape = queryShape(q.kind, latest ? parseResult(latest.result) : null);
  const def: MetricDef = {
    id: `query:${q.id}`,
    label: q.name,
    group: 'queries',
    shape,
    unit,
    stat: shape === 'split' ? 'total' : 'latest',
    description: `Your query on ${q.source_file}, run at every SavedVariables flush.`,
    points: (s, since, scope) => {
      if (shape === 'time') {
        // An unscoped sum is everyone's: a chosen character sees nothing, as with tracked sums.
        if (scope?.character) return [];
        return s
          .querySamples(q.id, since, 2000)
          .filter((x) => x.value !== null)
          .map((x) => ({ label: dateLabel(x.ts_ms), value: x.value!, ts: x.ts_ms, title: `${when(x.ts_ms)} · ${formatUnit(x.value!, unit)}` }));
      }
      if (shape === 'split') {
        const r = latestResult(s, q, since);
        return r ? splitPoints(s, q.kind, r.result, unit, scope) : [];
      }
      return [];
    },
  };
  if (shape === 'text') {
    def.text = (s, since) => {
      const r = latestResult(s, q, since);
      return r && typeof r.result === 'string' ? { value: r.result, ts: r.ts } : null;
    };
  }
  if (shape === 'rows') {
    def.rows = (s, since) => {
      const r = latestResult(s, q, since);
      if (!r || !Array.isArray(r.result)) return null;
      const rows = r.result as Record<string, unknown>[];
      return { columns: columnsOf(rows), rows, ts: r.ts };
    };
  }
  return def;
}

/* ---------------------------------------------------------------------------------------------
 * Compare cards: up to six series from any addons on one card, read through the series catalog.
 * The id lists the series: compare:<series id>,<series id>,… (each URI-encoded).
 * ------------------------------------------------------------------------------------------- */

export function compareId(seriesIds: string[]): string {
  return `compare:${[...new Set(seriesIds)].slice(0, COMPARE_MAX).map(encodeURIComponent).join(',')}`;
}

export function compareSeriesIds(id: string): string[] | null {
  if (!id.startsWith('compare:')) return null;
  const ids = id
    .slice(8)
    .split(',')
    .filter(Boolean)
    .map((x) => {
      try {
        return decodeURIComponent(x);
      } catch {
        return '';
      }
    })
    .filter(Boolean);
  return ids.length ? ids.slice(0, COMPARE_MAX) : null;
}

/** The compare metric for an id. Series that no longer exist (or are hidden) simply drop out. */
export function compareMetric(store: Store, id: string, all?: Series[]): MetricDef | undefined {
  const ids = compareSeriesIds(id);
  if (!ids) return undefined;
  const catalog = all ?? listSeries(store, []);
  const chosen = ids.map((x) => catalog.find((s) => s.id === x)).filter((s): s is Series => !!s && s.comparable);
  if (chosen.length === 0) return undefined;
  const units = new Set(chosen.map((s) => s.unit));
  return {
    id,
    label: chosen.map((s) => s.label).join(' vs '),
    group: 'compare',
    shape: 'compare',
    unit: units.size === 1 ? chosen[0]!.unit : 'plain',
    stat: 'latest',
    description: `Compares ${chosen.map((s) => `${s.label} (${s.addon})`).join(', ')}.`,
    points: () => [],
    multi: (s, since, scope) =>
      chosen
        // a chosen character sees only their own series, as with tracked values
        .filter((x) => !scope?.character || x.character === scope.character)
        .map((x, i) => ({
          series: x,
          color: SERIES_COLORS[i % SERIES_COLORS.length]!,
          points: seriesSamples(s, x.id, since).map((p) => ({ t: p.ts_ms, value: p.value })),
        })),
  };
}

/**
 * A scorecard on a dashboard: its tier over time (best tier = number of tiers, none = 0) for its
 * newest subject. The stat view shows the medal and the recent strip instead of a number.
 */
export function scorecardMetrics(store: Store): MetricDef[] {
  return allScorecards(store)
    .filter((c) => c.subjects !== 'members')
    .map((c) => ({
      id: `scorecard:${c.id}`,
      label: c.name,
      group: 'scorecards' as const,
      shape: 'time' as const,
      unit: 'plain' as const,
      stat: 'latest' as const,
      description: `Your "${c.name}" scorecard: the tier earned each time, best tier highest.`,
      points: (s: Store, since: number | null) => {
        const subject = scorecardSubjects(s, c)[0]?.subject;
        if (!subject) return [];
        return seriesSamples(s, `scorecard:${c.id}/${subject}`, since, 500).map((p) => ({ label: dateLabel(p.ts_ms), value: p.value, ts: p.ts_ms, title: `${when(p.ts_ms)} · tier ${p.value}` }));
      },
    }));
}

export function metricCatalog(store: Store): MetricDef[] {
  return [...COMBAT, ...PLACES, ...BAGS, ...trackedMetrics(store), ...store.queries().map((q) => queryMetric(store, q)), ...scorecardMetrics(store)];
}

export function findMetric(store: Store, id: string): MetricDef | undefined {
  if (id.startsWith('compare:')) return compareMetric(store, id);
  return metricCatalog(store).find((m) => m.id === id);
}

export interface CardData {
  metric: MetricDef;
  /** the window the points were read with, in minutes (0 = all time) */
  rangeMinutes: number;
  /** chronological for time metrics, largest first for splits */
  points: CardPoint[];
  total: number;
  /** time metrics: the last reading, and the one before it */
  latest: number | null;
  previous: number | null;
  /** text metrics */
  text?: { value: string; ts: number } | null;
  /** rows metrics */
  rows?: QueryRows | null;
  /** compare metrics */
  multi?: CompareLine[];
}

export function cardData(
  store: Store,
  metric: MetricDef,
  rangeMinutes = 0,
  now = Date.now(),
  scope: MetricScope | null = null,
): CardData {
  const since = rangeStart(rangeMinutes, now);
  if (metric.shape === 'compare') {
    const multi = metric.multi?.(store, since, scope) ?? [];
    return { metric, rangeMinutes, points: [], total: 0, latest: null, previous: null, multi };
  }
  if (metric.shape === 'text' || metric.shape === 'rows') {
    return {
      metric,
      rangeMinutes,
      points: [],
      total: 0,
      latest: null,
      previous: null,
      text: metric.text?.(store, since) ?? null,
      rows: metric.rows?.(store, since) ?? null,
    };
  }
  const points = metric.points(store, since, scope).filter((p) => Number.isFinite(p.value));
  const total = points.reduce((sum, p) => sum + p.value, 0);

  if (metric.shape === 'split') {
    return {
      metric,
      rangeMinutes,
      points: [...points].sort((a, b) => b.value - a.value || a.label.localeCompare(b.label)),
      total,
      latest: null,
      previous: null,
    };
  }

  const ordered = [...points].sort((a, b) => (a.ts ?? 0) - (b.ts ?? 0));
  return {
    metric,
    rangeMinutes,
    points: ordered,
    total,
    latest: ordered.length ? ordered[ordered.length - 1]!.value : null,
    previous: ordered.length > 1 ? ordered[ordered.length - 2]!.value : null,
  };
}

/**
 * The example dashboard, so an empty install has something to look at before it has opinions.
 * It only uses metrics every database has; tracked values are added when one exists.
 */
export function createExampleDashboard(store: Store): number {
  const id = store.createDashboard('Overview');
  store.addDashboardCard({
    dashboardId: id,
    metric: 'session_damage',
    view: 'line',
    title: 'damage per session',
    w: 12,
    h: 3,
  });
  store.addDashboardCard({ dashboardId: id, metric: 'zone_time', view: 'pie', title: 'where the time went', w: 6, h: 3 });
  store.addDashboardCard({ dashboardId: id, metric: 'session_kills', view: 'bar', title: 'kills per session', w: 6, h: 3 });
  const tracked = store.trackedMetrics().filter((m) => m.kind === 'number')[0];
  if (tracked) {
    store.addDashboardCard({
      dashboardId: id,
      metric: `tracked:${tracked.id}`,
      view: 'stat',
      title: tracked.label,
      w: 4,
      h: 2,
      rangeMinutes: 10080,
    });
  } else {
    store.addDashboardCard({ dashboardId: id, metric: 'zone_damage', view: 'bar', title: 'damage by zone', w: 6, h: 3 });
  }
  return id;
}
