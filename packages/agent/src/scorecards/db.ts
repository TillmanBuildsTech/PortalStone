/**
 * Scorecards in the database: the configs the user writes and the grades derived from them.
 */
import type { Store } from '../store';
import { configHash, type Grain, type Match, type Role, type Scope, type Scorecard, type Tier } from './model';

interface CardRow {
  id: number;
  name: string;
  scope: string;
  subjects: string;
  grain: string;
  zones: string;
  inputs: string;
  template: string | null;
  config_hash: string;
  enabled: number;
  created_ms: number;
  updated_ms: number;
}

interface TierRow {
  scorecard_id: number;
  position: number;
  name: string;
  color: string;
  role: string | null;
  match: string;
  checks: string;
}

export interface CheckResult {
  tier: number;
  expr: string;
  pass: boolean;
  value: number | string | boolean | null;
  error?: string;
}

export interface ResultRow {
  subject: string;
  subjectName: string;
  occasion: string;
  tsMs: number;
  /** position of the tier earned, or null for none */
  tier: number | null;
  role: Role | null;
  checks: CheckResult[];
  /** the numbers it was graded on, for the page (not the inputs' history) */
  doc: Record<string, unknown> | null;
  partial: boolean;
}

function parse<T>(json: string | null, otherwise: T): T {
  if (!json) return otherwise;
  try {
    return JSON.parse(json) as T;
  } catch {
    return otherwise;
  }
}

function toCard(r: CardRow, tiers: TierRow[]): Scorecard {
  return {
    id: r.id,
    name: r.name,
    scope: r.scope as Scope,
    subjects: r.subjects,
    grain: r.grain as Grain,
    zones: parse<string[]>(r.zones, []),
    inputs: parse<Record<string, string>>(r.inputs, {}),
    template: r.template,
    configHash: r.config_hash,
    enabled: r.enabled === 1,
    createdMs: r.created_ms,
    updatedMs: r.updated_ms,
    tiers: tiers
      .filter((t) => t.scorecard_id === r.id)
      .map(
        (t): Tier => ({
          position: t.position,
          name: t.name,
          color: t.color,
          role: (t.role as Role | null) ?? null,
          match: t.match === 'any' ? 'any' : ('all' as Match),
          checks: parse<{ expr: string }[]>(t.checks, []),
        }),
      )
      .sort((a, b) => (a.role ?? '').localeCompare(b.role ?? '') || a.position - b.position),
  };
}

export function scorecards(store: Store): Scorecard[] {
  const rows = store.db.prepare('SELECT * FROM scorecard ORDER BY created_ms, id').all() as unknown as CardRow[];
  const tiers = store.db.prepare('SELECT * FROM scorecard_tier').all() as unknown as TierRow[];
  return rows.map((r) => toCard(r, tiers));
}

export function scorecard(store: Store, id: number): Scorecard | undefined {
  const r = store.db.prepare('SELECT * FROM scorecard WHERE id = ?').get(id) as unknown as CardRow | undefined;
  if (!r) return undefined;
  const tiers = store.db.prepare('SELECT * FROM scorecard_tier WHERE scorecard_id = ?').all(id) as unknown as TierRow[];
  return toCard(r, tiers);
}

export type Draft = Pick<Scorecard, 'name' | 'scope' | 'subjects' | 'grain' | 'zones' | 'inputs' | 'tiers'> & { template?: string | null };

/**
 * Create or update a scorecard with its tiers, in one transaction. When the rules changed, every
 * stored grade is dropped with them, so the history is graded again under the new rules.
 */
export function saveScorecard(store: Store, draft: Draft, id: number | null = null): number {
  const hash = configHash(draft);
  const now = Date.now();
  const db = store.db;
  db.exec('BEGIN');
  try {
    let cardId = id;
    if (cardId) {
      const prev = db.prepare('SELECT config_hash FROM scorecard WHERE id = ?').get(cardId) as { config_hash: string } | undefined;
      if (!prev) throw new Error('no such scorecard');
      db.prepare('UPDATE scorecard SET name=?, scope=?, subjects=?, grain=?, zones=?, inputs=?, config_hash=?, updated_ms=? WHERE id=?').run(
        draft.name.trim(),
        draft.scope,
        draft.subjects,
        draft.grain,
        JSON.stringify(draft.zones),
        JSON.stringify(draft.inputs),
        hash,
        now,
        cardId,
      );
      if (prev.config_hash !== hash) db.prepare('DELETE FROM scorecard_result WHERE scorecard_id = ?').run(cardId);
      db.prepare('DELETE FROM scorecard_tier WHERE scorecard_id = ?').run(cardId);
    } else {
      const info = db
        .prepare(
          `INSERT INTO scorecard (name, scope, subjects, grain, zones, inputs, template, config_hash, enabled, created_ms, updated_ms)
           VALUES (?,?,?,?,?,?,?,?,1,?,?)`,
        )
        .run(draft.name.trim(), draft.scope, draft.subjects, draft.grain, JSON.stringify(draft.zones), JSON.stringify(draft.inputs), draft.template ?? null, hash, now, now);
      cardId = Number(info.lastInsertRowid);
    }
    const ins = db.prepare('INSERT INTO scorecard_tier (scorecard_id, position, name, color, role, match, checks) VALUES (?,?,?,?,?,?,?)');
    for (const t of draft.tiers) {
      ins.run(cardId, t.position, t.name.trim(), t.color, t.role, t.match, JSON.stringify(t.checks.map((c) => ({ expr: c.expr }))));
    }
    db.exec('COMMIT');
    return cardId;
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

export function deleteScorecard(store: Store, id: number): void {
  store.db.prepare('DELETE FROM scorecard WHERE id = ?').run(id);
}

interface ResultDbRow {
  subject: string;
  subject_name: string;
  occasion: string;
  ts_ms: number;
  tier: number | null;
  role: string | null;
  checks: string;
  doc: string | null;
  partial: number;
}

function toResult(r: ResultDbRow): ResultRow {
  return {
    subject: r.subject,
    subjectName: r.subject_name,
    occasion: r.occasion,
    tsMs: r.ts_ms,
    tier: r.tier,
    role: (r.role as Role | null) ?? null,
    checks: parse<CheckResult[]>(r.checks, []),
    doc: parse<Record<string, unknown> | null>(r.doc, null),
    partial: r.partial === 1,
  };
}

/** Grades, newest first; for one subject, since a time, capped. Only grades under the current rules. */
export function results(store: Store, card: Scorecard, opts: { subject?: string | null; sinceMs?: number | null; limit?: number } = {}): ResultRow[] {
  const clauses = ['scorecard_id = ?', 'config_hash = ?'];
  const args: (string | number)[] = [card.id, card.configHash];
  if (opts.subject) {
    clauses.push('subject = ?');
    args.push(opts.subject);
  }
  if (opts.sinceMs) {
    clauses.push('ts_ms >= ?');
    args.push(opts.sinceMs);
  }
  args.push(opts.limit ?? 500);
  const rows = store.db
    .prepare(`SELECT * FROM scorecard_result WHERE ${clauses.join(' AND ')} ORDER BY ts_ms DESC, occasion DESC LIMIT ?`)
    .all(...args) as unknown as ResultDbRow[];
  return rows.map(toResult);
}

/** Each subject graded under the current rules, with its newest name, newest first. */
export function subjects(store: Store, card: Scorecard): { subject: string; name: string; lastMs: number }[] {
  const rows = store.db
    .prepare(
      `SELECT subject, subject_name AS name, MAX(ts_ms) AS lastMs FROM scorecard_result WHERE scorecard_id = ? AND config_hash = ? GROUP BY subject ORDER BY lastMs DESC`,
    )
    .all(card.id, card.configHash) as { subject: string; name: string; lastMs: number }[];
  return rows;
}

/** The newest grade time, or null when nothing is graded under the current rules. */
export function latestGradedMs(store: Store, card: Scorecard): number | null {
  const r = store.db.prepare('SELECT MAX(ts_ms) AS ts FROM scorecard_result WHERE scorecard_id = ? AND config_hash = ?').get(card.id, card.configHash) as {
    ts: number | null;
  };
  return r.ts ?? null;
}

export function gradedCount(store: Store, card: Scorecard): number {
  const r = store.db.prepare('SELECT COUNT(*) AS n FROM scorecard_result WHERE scorecard_id = ? AND config_hash = ?').get(card.id, card.configHash) as { n: number };
  return r.n;
}

/** Write grades (insert or replace by occasion), in one transaction. */
export function writeResults(store: Store, card: Scorecard, rows: ResultRow[]): void {
  if (rows.length === 0) return;
  const db = store.db;
  const ins = db.prepare(
    `INSERT INTO scorecard_result (scorecard_id, subject, subject_name, occasion, ts_ms, config_hash, tier, role, checks, doc, partial)
     VALUES (?,?,?,?,?,?,?,?,?,?,?)
     ON CONFLICT(scorecard_id, subject, occasion) DO UPDATE SET subject_name=excluded.subject_name, ts_ms=excluded.ts_ms,
       config_hash=excluded.config_hash, tier=excluded.tier, role=excluded.role, checks=excluded.checks, doc=excluded.doc, partial=excluded.partial`,
  );
  db.exec('BEGIN');
  try {
    for (const r of rows) {
      ins.run(card.id, r.subject, r.subjectName, r.occasion, r.tsMs, card.configHash, r.tier, r.role, JSON.stringify(r.checks), r.doc ? JSON.stringify(r.doc) : null, r.partial ? 1 : 0);
    }
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

/** Drop grades for occasions that no longer exist (a log re-read can merge or split a run). */
export function pruneResults(store: Store, card: Scorecard, sinceMs: number, keep: Set<string>): void {
  const rows = store.db
    .prepare('SELECT subject, occasion FROM scorecard_result WHERE scorecard_id = ? AND ts_ms >= ?')
    .all(card.id, sinceMs) as { subject: string; occasion: string }[];
  const del = store.db.prepare('DELETE FROM scorecard_result WHERE scorecard_id = ? AND subject = ? AND occasion = ?');
  for (const r of rows) if (!keep.has(`${r.subject}\u0000${r.occasion}`)) del.run(card.id, r.subject, r.occasion);
}

/* Roles set by hand on the People page. */
export function memberRoles(store: Store): Map<string, Role> {
  const rows = store.db.prepare('SELECT guid, role FROM member_role').all() as { guid: string; role: string }[];
  return new Map(rows.map((r) => [r.guid, r.role as Role]));
}

export function setMemberRole(store: Store, guid: string, role: Role | null): void {
  if (role) store.db.prepare('INSERT INTO member_role (guid, role, set_ms) VALUES (?,?,?) ON CONFLICT(guid) DO UPDATE SET role=excluded.role, set_ms=excluded.set_ms').run(guid, role, Date.now());
  else store.db.prepare('DELETE FROM member_role WHERE guid = ?').run(guid);
}
