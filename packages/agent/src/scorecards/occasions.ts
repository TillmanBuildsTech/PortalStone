/**
 * Occasions: what one grade covers, and the document its checks read.
 *
 * Everything here comes from tables the scan already filled (sessions, runs, boss fights, deaths,
 * group members) and from the series catalog for addon numbers. Nothing re-reads a log or an addon
 * file, which is what lets an edited scorecard grade its whole history again in seconds.
 *
 * The document is plain JSON with camelCase names; percentages are 0-100. See `METRICS` in
 * model.ts for the fields the builder offers; an expression may read any of them.
 */
import { inferSpec } from '../../../core/src/combatlog/spec';
import type { InstallInfo } from '../discover';
import { seriesSamples, type SeriesPoint } from '../series';
import type { SegmentRow, SessionRow, Store } from '../store';
import { median } from '../query/helpers';
import { memberRoles } from './db';
import type { Role, Scorecard } from './model';

export interface Occasion {
  key: string;
  subject: string;
  subjectName: string;
  you: boolean;
  role: Role | null;
  /** where the role came from, in words: "set by you", "from Shield Wall", "from output" */
  roleSource: string;
  tsMs: number;
  endMs: number;
  partial: boolean;
  /** the page this occasion is about, when there is one */
  link: string | null;
  doc: Record<string, unknown>;
}

/** Raid segments of one zone less than this far apart are one raid night. */
export const NIGHT_GAP_MS = 2 * 3600_000;
/** A member active for less than this share of your engaged time is marked partial. */
export const PARTIAL_PCT = 70;

const round = (n: number, d = 1): number => {
  const f = 10 ** d;
  return Math.round(n * f) / f;
};

interface Raw {
  durationS: number;
  engagedS: number;
  damageDone: number;
  damageTaken: number;
  healingDone: number;
  overheal: number | null;
  deaths: number;
  kills: number;
  interrupts: number;
  casts: number;
}

const ZERO: Raw = { durationS: 0, engagedS: 0, damageDone: 0, damageTaken: 0, healingDone: 0, overheal: 0, deaths: 0, kills: 0, interrupts: 0, casts: 0 };

function add(a: Raw, b: Raw): Raw {
  return {
    durationS: a.durationS + b.durationS,
    engagedS: a.engagedS + b.engagedS,
    damageDone: a.damageDone + b.damageDone,
    damageTaken: a.damageTaken + b.damageTaken,
    healingDone: a.healingDone + b.healingDone,
    overheal: a.overheal === null || b.overheal === null ? null : a.overheal + b.overheal,
    deaths: a.deaths + b.deaths,
    kills: a.kills + b.kills,
    interrupts: a.interrupts + b.interrupts,
    casts: a.casts + b.casts,
  };
}

/** The rates every document carries, from the raw sums. */
function numbers(r: Raw): Record<string, number | null> {
  const per = (x: number, s: number): number => (s > 0 ? round(x / s) : 0);
  return {
    durationS: round(r.durationS),
    engagedS: round(r.engagedS),
    damageDone: r.damageDone,
    damageTaken: r.damageTaken,
    healingDone: r.healingDone,
    dps: per(r.damageDone, r.durationS),
    dpsActive: per(r.damageDone, r.engagedS || r.durationS),
    hps: per(r.healingDone, r.durationS),
    hpsActive: per(r.healingDone, r.engagedS || r.durationS),
    takenPerMin: per(r.damageTaken, r.durationS / 60),
    overhealPct: r.overheal === null ? null : r.healingDone + r.overheal > 0 ? round((100 * r.overheal) / (r.healingDone + r.overheal)) : 0,
    deaths: r.deaths,
    kills: r.kills,
    interrupts: r.interrupts,
    casts: r.casts,
  };
}

const charKey = (guid: string | null, name: string | null): string => guid ?? (name || 'unknown');

interface EncounterRow {
  id: number;
  session_id: number;
  start_ms: number;
  end_ms: number | null;
  boss_name: string | null;
  success: number | null;
  duration_s: number;
  damage_done: number;
  damage_taken: number;
  healing_done: number;
  deaths: number;
  kills: number;
  dps: number;
  interrupts: number;
}

interface MemberRow {
  segment_id: number | null;
  encounter_id: number | null;
  guid: string;
  name: string;
  you: number;
  damage_done: number;
  healing_done: number;
  overheal: number;
  damage_taken: number;
  deaths: number;
  interrupts: number;
  active_s: number;
  abilities: string | null;
}

interface Member {
  guid: string;
  name: string;
  you: boolean;
  raw: Raw;
  activeS: number;
  abilities: Set<string>;
}

function memberRaw(m: MemberRow, durationS: number): Raw {
  return {
    durationS,
    engagedS: m.active_s,
    damageDone: m.damage_done,
    damageTaken: m.damage_taken,
    healingDone: m.healing_done,
    overheal: m.overheal,
    deaths: m.deaths,
    kills: 0,
    interrupts: m.interrupts,
    casts: 0,
  };
}

/** Fold member rows (several runs of one night, say) into one entry per player. */
function foldMembers(rows: MemberRow[], durationS: number): Map<string, Member> {
  const out = new Map<string, Member>();
  for (const r of rows) {
    const cur = out.get(r.guid);
    const abilities = new Set<string>(r.abilities ? (JSON.parse(r.abilities) as string[]) : []);
    if (!cur) {
      out.set(r.guid, { guid: r.guid, name: r.name, you: r.you === 1, raw: memberRaw(r, durationS), activeS: r.active_s, abilities });
      continue;
    }
    cur.raw = add(cur.raw, { ...memberRaw(r, 0) });
    cur.activeS += r.active_s;
    if (!cur.name && r.name) cur.name = r.name;
    for (const a of abilities) cur.abilities.add(a);
  }
  return out;
}

/**
 * A player's role: the one you set by hand wins; then a talent marker in what they cast; then what
 * their output looks like. Returned with its reason so the page can show why.
 */
export function roleOf(m: Member, group: Member[], manual: Map<string, Role>): { role: Role; source: string } {
  const set = manual.get(m.guid);
  if (set) return { role: set, source: 'set by you' };
  if (m.abilities.size) {
    const guess = inferSpec({ abilities: [...m.abilities].map((name) => ({ name, kind: 'cast', amount: 0, hits: 1 })) });
    if (guess) return { role: guess.role, source: `from ${guess.evidence[0]?.spell ?? guess.spec}` };
  }
  if (m.raw.healingDone > m.raw.damageDone) return { role: 'healing', source: 'from output' };
  const taken = group.reduce((a, g) => a + g.raw.damageTaken, 0);
  const top = group.reduce((a, g) => Math.max(a, g.raw.damageTaken), 0);
  if (group.length >= 5 && taken > 0 && m.raw.damageTaken === top && m.raw.damageTaken / taken >= 0.25) return { role: 'tank', source: 'from damage taken' };
  return { role: 'damage', source: 'from output' };
}

/** Group context: medians per role, and where each member stands within their role. */
function groupContext(members: Member[], roles: Map<string, Role>): Map<string, { size: number; medianDps: number | null; medianHps: number | null; rank: number | null; vsGroupPct: number | null }> {
  const out = new Map<string, { size: number; medianDps: number | null; medianHps: number | null; rank: number | null; vsGroupPct: number | null }>();
  const output = (m: Member, role: Role): number => (role === 'healing' ? m.raw.healingDone : role === 'tank' ? m.raw.damageTaken : m.raw.damageDone);
  const byRole = new Map<Role, Member[]>();
  for (const m of members) {
    const r = roles.get(m.guid) ?? 'damage';
    byRole.set(r, [...(byRole.get(r) ?? []), m]);
  }
  const dur = members[0]?.raw.durationS ?? 0;
  const rate = (x: number): number => (dur > 0 ? x / dur : 0);
  const medDps = median((byRole.get('damage') ?? []).map((m) => rate(m.raw.damageDone)));
  const medHps = median((byRole.get('healing') ?? []).map((m) => rate(m.raw.healingDone)));
  for (const m of members) {
    const role = roles.get(m.guid) ?? 'damage';
    const peers = byRole.get(role) ?? [m];
    const sorted = [...peers].sort((a, b) => output(b, role) - output(a, role));
    const med = median(peers.map((p) => output(p, role)));
    out.set(m.guid, {
      size: members.length,
      medianDps: medDps === undefined ? null : round(medDps),
      medianHps: medHps === undefined ? null : round(medHps),
      rank: sorted.findIndex((p) => p.guid === m.guid) + 1,
      vsGroupPct: role === 'tank' || !med ? null : round((100 * output(m, role)) / med),
    });
  }
  return out;
}

function encounterDocs(list: EncounterRow[]): Record<string, unknown> {
  return {
    encounters: list.map((e) => ({ boss: e.boss_name ?? '', success: e.success === 1, durationS: round(e.duration_s), dps: round(e.dps), deaths: e.deaths })),
    bossKills: list.filter((e) => e.success === 1).length,
    wipes: list.filter((e) => e.success === 0).length,
  };
}

/* ------------------------------------------------------------------------------------------------
 * Input series (addon numbers) over an occasion's window.
 * ---------------------------------------------------------------------------------------------- */

export type InputSamples = Map<string, SeriesPoint[]>;

export function loadInputs(store: Store, card: Scorecard): InputSamples {
  const out: InputSamples = new Map();
  for (const id of new Set(Object.values(card.inputs))) out.set(id, seriesSamples(store, id, null, 20000));
  return out;
}

function lastAtOrBefore(points: SeriesPoint[], ms: number): SeriesPoint | undefined {
  let lo = 0;
  let hi = points.length - 1;
  let hit: SeriesPoint | undefined;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (points[mid]!.ts_ms <= ms) {
      hit = points[mid];
      lo = mid + 1;
    } else hi = mid - 1;
  }
  return hit;
}

/** `{latest, delta, min, max}` for each named input over [start, end]. */
export function inputsDoc(card: Scorecard, samples: InputSamples, startMs: number, endMs: number): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [name, id] of Object.entries(card.inputs)) {
    const pts = samples.get(id) ?? [];
    const latest = lastAtOrBefore(pts, endMs);
    const before = lastAtOrBefore(pts, startMs - 1);
    const inside = pts.filter((p) => p.ts_ms >= startMs && p.ts_ms <= endMs).map((p) => p.value);
    const base = before ?? pts.find((p) => p.ts_ms >= startMs && p.ts_ms <= endMs);
    out[name] = {
      latest: latest?.value ?? null,
      delta: latest && base ? round(latest.value - base.value, 2) : null,
      min: inside.length ? Math.min(...inside) : (latest?.value ?? null),
      max: inside.length ? Math.max(...inside) : (latest?.value ?? null),
    };
  }
  return out;
}

/* ------------------------------------------------------------------------------------------------
 * Building the occasions.
 * ---------------------------------------------------------------------------------------------- */

interface Built extends Omit<Occasion, 'doc'> {
  doc: Record<string, unknown>;
}

function wantsSelf(card: Scorecard, key: string, hidden: Set<string>): boolean {
  if (hidden.has(key)) return false;
  if (card.subjects === 'self:*' || card.subjects === 'members') return true;
  return card.subjects === `self:${key}`;
}

function zoneOk(card: Scorecard, zone: string): boolean {
  return card.zones.length === 0 || card.zones.some((z) => z.toLowerCase() === zone.toLowerCase());
}

/** Local calendar day and Monday-start week for a time, in the log's own timezone. */
export function localDay(ms: number, offsetMin: number): string {
  return new Date(ms + offsetMin * 60_000).toISOString().slice(0, 10);
}

export function weekStart(day: string): string {
  const d = new Date(`${day}T00:00:00Z`);
  const dow = (d.getUTCDay() + 6) % 7; // Monday = 0
  return new Date(d.getTime() - dow * 86400_000).toISOString().slice(0, 10);
}

/**
 * Every occasion a scorecard covers, oldest first. `sinceMs` limits the output (history before it
 * is still read where an average needs it).
 */
export function buildOccasions(store: Store, installs: InstallInfo[], card: Scorecard, opts: { sinceMs?: number | null; samples?: InputSamples } = {}): Occasion[] {
  void installs;
  const hidden = store.hiddenKeys();
  const samples = opts.samples ?? loadInputs(store, card);
  const since = opts.sinceMs ?? 0;
  const out: Built[] =
    card.scope === 'character' ? characterOccasions(store, card, hidden) : instanceOccasions(store, card, hidden);
  const kept = out.filter((o) => o.endMs >= since || o.tsMs >= since).sort((a, b) => a.tsMs - b.tsMs || a.key.localeCompare(b.key));
  if (Object.keys(card.inputs).length) {
    for (const o of kept) o.doc.inputs = inputsDoc(card, samples, o.tsMs, o.endMs);
  } else {
    for (const o of kept) o.doc.inputs = {};
  }
  return kept;
}

function characterOccasions(store: Store, card: Scorecard, hidden: Set<string>): Built[] {
  const sessions = store.db.prepare('SELECT * FROM session ORDER BY start_ms').all() as unknown as (SessionRow & { offset_min: number; interrupts: number; overheal: number })[];
  const encounters = store.db.prepare('SELECT * FROM encounter ORDER BY start_ms').all() as unknown as EncounterRow[];
  const encBySession = new Map<number, EncounterRow[]>();
  for (const e of encounters) encBySession.set(e.session_id, [...(encBySession.get(e.session_id) ?? []), e]);
  const rawOf = (s: SessionRow & { interrupts: number; overheal: number }): Raw => ({
    durationS: s.duration_s,
    engagedS: s.engaged_s,
    damageDone: s.damage_done,
    damageTaken: s.damage_taken,
    healingDone: s.healing_done,
    overheal: s.overheal,
    deaths: s.my_deaths,
    kills: s.kills,
    interrupts: s.interrupts ?? 0,
    casts: s.casts,
  });
  const out: Built[] = [];
  if (card.grain === 'session') {
    for (const s of sessions) {
      const key = charKey(s.character_guid, s.character_name);
      if (!wantsSelf(card, key, hidden) || !zoneOk(card, s.zone_name ?? '')) continue;
      const end = s.end_ms ?? s.start_ms;
      out.push({
        key: `session:${key}:${s.start_ms}`,
        subject: key,
        subjectName: s.character_name ?? 'unknown',
        you: true,
        role: null,
        roleSource: '',
        tsMs: s.start_ms,
        endMs: end,
        partial: false,
        link: `/session?id=${s.id}`,
        doc: {
          subject: { name: s.character_name ?? 'unknown', role: null, you: true },
          occasion: { kind: 'session', zone: s.zone_name ?? '', startMs: s.start_ms, durationS: s.duration_s, offsetMin: s.offset_min ?? 0 },
          ...numbers(rawOf(s)),
          ...encounterDocs(encBySession.get(s.id) ?? []),
        },
      });
    }
    return out;
  }
  // Days and weeks: sessions summed within the window, in the log's own local time.
  const groups = new Map<string, { key: string; name: string; label: string; start: number; end: number; raw: Raw; enc: EncounterRow[]; zones: Set<string>; sessions: number; offsetMin: number }>();
  for (const s of sessions) {
    const key = charKey(s.character_guid, s.character_name);
    if (!wantsSelf(card, key, hidden) || !zoneOk(card, s.zone_name ?? '')) continue;
    const day = localDay(s.start_ms, s.offset_min ?? 0);
    const label = card.grain === 'day' ? day : weekStart(day);
    const windowStart = Date.parse(`${label}T00:00:00Z`) - (s.offset_min ?? 0) * 60_000;
    const windowEnd = windowStart + (card.grain === 'day' ? 1 : 7) * 86400_000 - 1;
    const g = groups.get(`${key}\u0000${label}`) ?? { key, name: s.character_name ?? 'unknown', label, start: windowStart, end: windowEnd, raw: { ...ZERO }, enc: [], zones: new Set(), sessions: 0, offsetMin: s.offset_min ?? 0 };
    g.raw = add(g.raw, rawOf(s));
    g.enc.push(...(encBySession.get(s.id) ?? []));
    if (s.zone_name) g.zones.add(s.zone_name);
    g.sessions++;
    groups.set(`${key}\u0000${label}`, g);
  }
  for (const g of groups.values()) {
    out.push({
      key: `${card.grain}:${g.key}:${g.label}`,
      subject: g.key,
      subjectName: g.name,
      you: true,
      role: null,
      roleSource: '',
      tsMs: g.start,
      endMs: Math.min(g.end, Date.now()),
      partial: false,
      link: null,
      doc: {
        subject: { name: g.name, role: null, you: true },
        occasion: { kind: card.grain, zone: null, startMs: g.start, durationS: round(g.raw.durationS), label: g.label, sessions: g.sessions, offsetMin: g.offsetMin },
        ...numbers(g.raw),
        ...encounterDocs(g.enc),
      },
    });
  }
  return out;
}

interface Night {
  key: string;
  charKey: string;
  charName: string;
  zone: string;
  segments: SegmentRow[];
  start: number;
  end: number;
}

function instanceOccasions(store: Store, card: Scorecard, hidden: Set<string>): Built[] {
  const kind = card.scope === 'raid' ? 'raid' : 'dungeon';
  const segments = (store.db.prepare('SELECT * FROM zone_segment WHERE kind = ? ORDER BY start_ms').all(kind) as unknown as SegmentRow[]).filter((s) =>
    zoneOk(card, s.zone_name),
  );
  const encounters = store.db.prepare('SELECT * FROM encounter ORDER BY start_ms').all() as unknown as EncounterRow[];
  const deaths = store.db.prepare('SELECT session_id, ms FROM death').all() as { session_id: number; ms: number }[];
  const encOf = (seg: SegmentRow): EncounterRow[] => encounters.filter((e) => e.session_id === seg.session_id && e.start_ms >= seg.start_ms && e.start_ms <= seg.end_ms);
  const memberStmt = store.db.prepare('SELECT * FROM member_stat WHERE segment_id = ? AND encounter_id IS NULL');
  const encMemberStmt = store.db.prepare('SELECT * FROM member_stat WHERE encounter_id = ?');
  const manual = memberRoles(store);
  const offsets = new Map((store.db.prepare('SELECT id, offset_min FROM session').all() as { id: number; offset_min: number | null }[]).map((r) => [r.id, r.offset_min ?? 0]));
  const segRaw = (s: SegmentRow, overheal: number | null): Raw => ({
    durationS: s.duration_s,
    engagedS: s.engaged_s,
    damageDone: s.damage_done,
    damageTaken: s.damage_taken,
    healingDone: s.healing_done,
    overheal,
    deaths: s.my_deaths,
    kills: s.kills,
    interrupts: s.interrupts ?? 0,
    casts: s.casts,
  });

  // The average time a character takes in a place, from runs before this one (last 20).
  const history = new Map<string, number[]>();
  const timeVsAvg = new Map<number, number | null>();
  for (const s of segments) {
    const k = `${charKey(s.character_guid, s.character_name)}\u0000${s.zone_name}`;
    const prev = history.get(k) ?? [];
    const mean = prev.length ? prev.reduce((a, b) => a + b, 0) / prev.length : null;
    timeVsAvg.set(s.id, mean ? round((100 * s.duration_s) / mean) : null);
    history.set(k, [...prev, s.duration_s].slice(-20));
  }

  // Occasion units: one run, or one raid night of runs.
  const units: Night[] = [];
  for (const s of segments) {
    const ck = charKey(s.character_guid, s.character_name);
    if (card.subjects !== 'members' && !wantsSelf(card, ck, hidden)) continue;
    if (card.subjects === 'members' && hidden.has(ck)) continue;
    const last = units.at(-1);
    if (card.scope === 'raid' && card.grain === 'night' && last && last.charKey === ck && last.zone === s.zone_name && s.start_ms - last.end <= NIGHT_GAP_MS) {
      last.segments.push(s);
      last.end = s.end_ms;
      continue;
    }
    units.push({ key: '', charKey: ck, charName: s.character_name ?? 'unknown', zone: s.zone_name, segments: [s], start: s.start_ms, end: s.end_ms });
  }

  const out: Built[] = [];
  const emit = (base: { key: string; tsMs: number; endMs: number; link: string | null; zone: string; kind: string; selfKey: string; selfName: string; selfRaw: Raw; extra: Record<string, unknown>; memberRows: MemberRow[]; durationS: number; offsetMin: number }): void => {
    const members = [...foldMembers(base.memberRows, base.durationS).values()];
    const roles = new Map<string, Role>();
    const roleSource = new Map<string, string>();
    for (const m of members) {
      const r = roleOf(m, members, manual);
      roles.set(m.guid, r.role);
      roleSource.set(m.guid, r.source);
    }
    const ctx = members.length >= 2 ? groupContext(members, roles) : new Map();
    const youActive = base.selfRaw.engagedS || base.durationS;
    const occ = { kind: base.kind, zone: base.zone, startMs: base.tsMs, durationS: round(base.durationS), offsetMin: base.offsetMin };
    if (card.subjects === 'members') {
      for (const m of members) {
        if (!m.you && hidden.has(m.guid)) continue;
        const raw = m.you ? base.selfRaw : m.raw;
        const activePct = youActive > 0 ? round(Math.min(100, (100 * m.activeS) / youActive)) : 100;
        const g = ctx.get(m.guid) ?? null;
        out.push({
          key: base.key,
          subject: m.you ? base.selfKey : m.guid,
          subjectName: m.name || (m.you ? base.selfName : 'unknown'),
          you: m.you,
          role: roles.get(m.guid) ?? null,
          roleSource: roleSource.get(m.guid) ?? '',
          tsMs: base.tsMs,
          endMs: base.endMs,
          partial: !m.you && activePct < PARTIAL_PCT,
          link: base.link,
          doc: {
            subject: { name: m.name, role: roles.get(m.guid) ?? null, you: m.you },
            occasion: occ,
            ...numbers({ ...raw, durationS: base.durationS }),
            ...base.extra,
            activePct: m.you ? 100 : activePct,
            group: g ? { size: g.size, medianDps: g.medianDps, medianHps: g.medianHps, rank: g.rank } : null,
            vsGroupPct: g?.vsGroupPct ?? null,
          },
        });
      }
      return;
    }
    const me = members.find((m) => m.you);
    const g = me ? (ctx.get(me.guid) ?? null) : null;
    out.push({
      key: base.key,
      subject: base.selfKey,
      subjectName: base.selfName,
      you: true,
      role: me ? (roles.get(me.guid) ?? null) : null,
      roleSource: me ? (roleSource.get(me.guid) ?? '') : '',
      tsMs: base.tsMs,
      endMs: base.endMs,
      partial: false,
      link: base.link,
      doc: {
        subject: { name: base.selfName, role: me ? (roles.get(me.guid) ?? null) : null, you: true },
        occasion: occ,
        ...numbers(base.selfRaw),
        ...base.extra,
        activePct: 100,
        group: g ? { size: g.size, medianDps: g.medianDps, medianHps: g.medianHps, rank: g.rank } : null,
        vsGroupPct: g?.vsGroupPct ?? null,
      },
    });
  };

  for (const u of units) {
    const youRows = (seg: SegmentRow): MemberRow[] => memberStmt.all(seg.id) as unknown as MemberRow[];
    if (card.grain === 'boss') {
      for (const seg of u.segments) {
        for (const e of encOf(seg)) {
          const rows = encMemberStmt.all(e.id) as unknown as MemberRow[];
          const mine = rows.find((r) => r.you === 1);
          const end = e.end_ms ?? e.start_ms + e.duration_s * 1000;
          const myDeaths = deaths.filter((d) => d.session_id === e.session_id && d.ms >= e.start_ms && d.ms <= end).length;
          const raw: Raw = {
            durationS: e.duration_s,
            engagedS: mine?.active_s || e.duration_s,
            damageDone: e.damage_done,
            damageTaken: e.damage_taken,
            healingDone: e.healing_done,
            overheal: mine ? mine.overheal : null,
            deaths: myDeaths,
            kills: e.kills,
            interrupts: e.interrupts ?? 0,
            casts: 0,
          };
          emit({
            key: `boss:${u.charKey}:${e.start_ms}`,
            tsMs: e.start_ms,
            endMs: end,
            link: `/session?id=${e.session_id}`,
            zone: seg.zone_name,
            kind: 'boss',
            selfKey: u.charKey,
            selfName: u.charName,
            selfRaw: raw,
            extra: { boss: e.boss_name ?? '', success: e.success === 1, ...encounterDocs([e]) },
            memberRows: rows,
            durationS: e.duration_s,
            offsetMin: offsets.get(e.session_id) ?? 0,
          });
        }
      }
      continue;
    }
    const rows = u.segments.flatMap(youRows);
    const mine = rows.filter((r) => r.you === 1);
    const overheal = mine.length ? mine.reduce((a, r) => a + r.overheal, 0) : null;
    const selfRaw = u.segments.reduce((acc, s) => add(acc, segRaw(s, 0)), { ...ZERO });
    selfRaw.overheal = overheal;
    const durationS = selfRaw.durationS;
    const first = u.segments[0]!;
    const isNight = card.scope === 'raid';
    const tva = u.segments.length === 1 ? (timeVsAvg.get(first.id) ?? null) : null;
    emit({
      key: `${isNight ? 'night' : 'run'}:${u.charKey}:${first.start_ms}`,
      tsMs: u.start,
      endMs: u.end,
      link: `/run?id=${first.id}`,
      zone: u.zone,
      kind: isNight ? 'night' : 'run',
      selfKey: u.charKey,
      selfName: u.charName,
      selfRaw,
      extra: { timeVsAvg: tva, runs: u.segments.length, ...encounterDocs(u.segments.flatMap(encOf)) },
      memberRows: rows,
      durationS,
      offsetMin: offsets.get(first.session_id) ?? 0,
    });
  }
  return out;
}
