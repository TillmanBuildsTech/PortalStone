/**
 * Scorecards: what one is, and the rules every part agrees on.
 *
 * A scorecard grades occasions (a run, a raid night, a boss fight, a session, a day, a week) for
 * subjects (one of your characters, each of them, or each raid member your log saw) against tiers
 * the user names. A tier is a list of checks, each a JSONata expression that must come out `true`
 * against the occasion's document. Tiers are tried best first; the first that passes is the grade.
 *
 * Grades are derived from data PortalStone already stores, never from a log re-read, so the stored
 * results are a cache keyed by the config's hash: change the config and every past occasion is
 * graded again under the new rules.
 */
import { createHash } from 'node:crypto';
import jsonata from 'jsonata';

export type Scope = 'character' | 'run' | 'raid';
export type Grain = 'session' | 'day' | 'week' | 'run' | 'boss' | 'night';
export type Role = 'damage' | 'healing' | 'tank';
export type Match = 'all' | 'any';
export type Op = '>=' | '<=' | '=' | 'between';

export const SCOPES: Scope[] = ['character', 'run', 'raid'];
export const ROLES: Role[] = ['damage', 'healing', 'tank'];
export const GRAINS: Record<Scope, Grain[]> = {
  character: ['session', 'day', 'week'],
  run: ['run', 'boss'],
  raid: ['night', 'boss'],
};
export const MAX_TIERS = 5;
export const MAX_CHECKS = 20;

export interface Check {
  /** the expression, exactly as it is evaluated */
  expr: string;
}

export interface Tier {
  position: number;
  name: string;
  color: string;
  /** raid scorecards grade each role against its own tiers; null applies to every role */
  role: Role | null;
  match: Match;
  checks: Check[];
}

export interface Scorecard {
  id: number;
  name: string;
  scope: Scope;
  /** `self:*` each of my characters · `self:<roster key>` one · `members` everyone in my raids */
  subjects: string;
  grain: Grain;
  /** zone names to limit to; empty = anywhere */
  zones: string[];
  /** input name -> series id (`tracked:12`, `query:7/Aldric`) */
  inputs: Record<string, string>;
  template: string | null;
  configHash: string;
  enabled: boolean;
  createdMs: number;
  updatedMs: number;
  tiers: Tier[];
}

/** The four default tier colours. They differ in lightness, not only hue, and a tier always shows its name too. */
export const TIER_COLORS = [
  { key: 'gold', fill: '#e0c070', edge: '#f0d98a', ink: '#f0d98a', bg: '#2a2412', name: 'Gold' },
  { key: 'silver', fill: '#8f949c', edge: '#c9cdd4', ink: '#e4e7eb', bg: '#1d1f22', name: 'Silver' },
  { key: 'bronze', fill: '#8a5a36', edge: '#d79a6a', ink: '#d79a6a', bg: '#24170e', name: 'Bronze' },
  { key: 'iron', fill: '#5b6b7a', edge: '#8fa3b5', ink: '#a9bccd', bg: '#151b21', name: 'Iron' },
  { key: 'stone', fill: '#6b6254', edge: '#a39582', ink: '#bfb29d', bg: '#1b1813', name: 'Stone' },
];
export const NO_TIER = { fill: '#3a3322', edge: '#766d58', ink: '#a79c83', bg: '#141310', name: 'No tier' };

/** A tier's colours from its stored colour (a palette key or a #rrggbb). */
export function tierPalette(color: string): { fill: string; edge: string; ink: string; bg: string } {
  const known = TIER_COLORS.find((c) => c.key === color);
  if (known) return known;
  if (/^#[0-9a-f]{6}$/i.test(color)) return { fill: color, edge: color, ink: color, bg: '#14130f' };
  return TIER_COLORS[0]!;
}

/* ------------------------------------------------------------------------------------------------
 * The fields a check can read. The builder offers these; an expression can read anything in the
 * document. `pct` fields are 0-100.
 * ---------------------------------------------------------------------------------------------- */

export interface Metric {
  key: string;
  label: string;
  unit: 'plain' | 'percent' | 'seconds';
  scopes: Scope[];
  /** higher is better (true) or lower is better (false): which way thresholds are suggested */
  higher: boolean;
}

export const METRICS: Metric[] = [
  { key: 'dpsActive', label: 'DPS while engaged', unit: 'plain', scopes: ['run', 'raid', 'character'], higher: true },
  { key: 'dps', label: 'DPS over the whole time', unit: 'plain', scopes: ['run', 'raid', 'character'], higher: true },
  { key: 'hpsActive', label: 'HPS while engaged', unit: 'plain', scopes: ['run', 'raid', 'character'], higher: true },
  { key: 'deaths', label: 'Deaths', unit: 'plain', scopes: ['run', 'raid', 'character'], higher: false },
  { key: 'damageDone', label: 'Damage done', unit: 'plain', scopes: ['run', 'raid', 'character'], higher: true },
  { key: 'healingDone', label: 'Healing done', unit: 'plain', scopes: ['run', 'raid', 'character'], higher: true },
  { key: 'damageTaken', label: 'Damage taken', unit: 'plain', scopes: ['run', 'raid', 'character'], higher: false },
  { key: 'takenPerMin', label: 'Damage taken per minute', unit: 'plain', scopes: ['run', 'raid', 'character'], higher: false },
  { key: 'overhealPct', label: 'Overheal %', unit: 'percent', scopes: ['run', 'raid', 'character'], higher: false },
  { key: 'interrupts', label: 'Interrupts', unit: 'plain', scopes: ['run', 'raid', 'character'], higher: true },
  { key: 'kills', label: 'Killing blows', unit: 'plain', scopes: ['run', 'raid', 'character'], higher: true },
  { key: 'durationS', label: 'Time taken (seconds)', unit: 'seconds', scopes: ['run', 'raid', 'character'], higher: false },
  { key: 'timeVsAvg', label: 'Time vs your average here %', unit: 'percent', scopes: ['run', 'raid'], higher: false },
  { key: 'bossKills', label: 'Bosses killed', unit: 'plain', scopes: ['run', 'raid', 'character'], higher: true },
  { key: 'wipes', label: 'Wipes', unit: 'plain', scopes: ['run', 'raid', 'character'], higher: false },
  { key: 'vsGroupPct', label: 'Output vs group median %', unit: 'percent', scopes: ['run', 'raid'], higher: true },
  { key: 'activePct', label: 'Active time %', unit: 'percent', scopes: ['raid', 'run'], higher: true },
];

export function metric(key: string): Metric | undefined {
  return METRICS.find((m) => m.key === key);
}

/* ------------------------------------------------------------------------------------------------
 * Simple checks: "DPS while engaged at least 450" <-> `dpsActive >= 450`.
 * ---------------------------------------------------------------------------------------------- */

export interface SimpleCheck {
  metric: string;
  op: Op;
  value: number;
  value2?: number;
}

const NUM = '(-?\\d+(?:\\.\\d+)?)';
const PATH = '([A-Za-z_][\\w]*(?:\\.[A-Za-z_][\\w]*)*)';

/** The simple form of a check, or null when it is anything else. */
export function parseSimple(expr: string): SimpleCheck | null {
  const t = expr.trim();
  let m = new RegExp(`^${PATH}\\s*(>=|<=|=)\\s*${NUM}$`).exec(t);
  if (m) return { metric: m[1]!, op: m[2] as Op, value: Number(m[3]) };
  m = new RegExp(`^\\$between\\(\\s*${PATH}\\s*,\\s*${NUM}\\s*,\\s*${NUM}\\s*\\)$`).exec(t);
  if (m) return { metric: m[1]!, op: 'between', value: Number(m[2]), value2: Number(m[3]) };
  return null;
}

export function simpleExpr(c: SimpleCheck): string {
  if (c.op === 'between') return `$between(${c.metric}, ${c.value}, ${c.value2 ?? c.value})`;
  return `${c.metric} ${c.op} ${c.value}`;
}

const OP_WORDS: Record<Op, string> = { '>=': 'at least', '<=': 'at most', '=': 'equals', between: 'between' };
export const OPS: { op: Op; label: string }[] = (Object.keys(OP_WORDS) as Op[]).map((op) => ({ op, label: OP_WORDS[op] }));

/** "DPS while engaged at least 450", or the expression itself. */
export function checkLabel(expr: string): string {
  const s = parseSimple(expr);
  if (!s) return expr.trim();
  const name = metric(s.metric)?.label ?? s.metric;
  const unit = metric(s.metric)?.unit === 'percent' ? '%' : '';
  if (s.op === 'between') return `${name} between ${fmt(s.value)}${unit} and ${fmt(s.value2 ?? s.value)}${unit}`;
  return `${name} ${OP_WORDS[s.op]} ${fmt(s.value)}${unit}`;
}

function fmt(n: number): string {
  return Number.isInteger(n) ? n.toLocaleString('en-US') : String(n);
}

/** A short target for a check: "≥ 450", "= 0", "28–40", or "expression". */
export function checkTarget(expr: string): string {
  const s = parseSimple(expr);
  if (!s) return 'expression';
  const unit = metric(s.metric)?.unit === 'percent' ? '%' : '';
  if (s.op === 'between') return `${fmt(s.value)}–${fmt(s.value2 ?? s.value)}${unit}`;
  return `${s.op === '>=' ? '≥' : s.op === '<=' ? '≤' : '='} ${fmt(s.value)}${unit}`;
}

type Node = { type?: string; value?: unknown; position?: number; lhs?: Node; rhs?: Node };

/**
 * One expression joined by top-level `and`s, as separate checks: `dps >= 450 and deaths = 0` is two
 * rows on the scorecard page, so "what you missed" works for hand-written expressions too. Splits
 * on the parsed tree (never on the text), so an `and` inside parentheses or a string stays put.
 */
export function splitAnd(expr: string): string[] {
  let ast: Node;
  try {
    ast = jsonata(expr).ast() as Node;
  } catch {
    return [expr.trim()];
  }
  const out: string[] = [];
  const walk = (src: string, node: Node): void => {
    // JSONata's `position` on a binary node is just past its operator.
    if (node.type === 'binary' && node.value === 'and' && typeof node.position === 'number') {
      const opEnd = node.position;
      const left = src.slice(0, opEnd - 3);
      const right = src.slice(opEnd);
      if (left.trim() && right.trim()) {
        walk(left, node.lhs ?? {});
        out.push(stripParens(right.trim()));
        return;
      }
    }
    out.push(stripParens(src.trim()));
  };
  walk(expr, ast);
  return out.filter(Boolean);
}

function stripParens(s: string): string {
  if (!s.startsWith('(') || !s.endsWith(')')) return s;
  let depth = 0;
  for (let i = 0; i < s.length; i++) {
    if (s[i] === '(') depth++;
    else if (s[i] === ')') depth--;
    if (depth === 0 && i < s.length - 1) return s; // the first paren closes before the end
  }
  return s.slice(1, -1).trim();
}

/**
 * What to show beside a check: the value it compares. `dps >= 450` shows `dps`; a hand-written
 * comparison shows its left side; anything else shows nothing (the pass or fail still shows).
 */
export function valueExpr(expr: string): string | null {
  const s = parseSimple(expr);
  if (s) return s.metric;
  let ast: Node;
  try {
    ast = jsonata(expr).ast() as Node;
  } catch {
    return null;
  }
  const ops = ['>=', '<=', '=', '!=', '<', '>'];
  if (ast.type === 'binary' && typeof ast.value === 'string' && ops.includes(ast.value) && typeof ast.position === 'number') {
    const left = expr.slice(0, ast.position - ast.value.length).trim();
    return left || null;
  }
  return null;
}

/* ------------------------------------------------------------------------------------------------
 * The config hash and validation.
 * ---------------------------------------------------------------------------------------------- */

export function configHash(c: Pick<Scorecard, 'scope' | 'subjects' | 'grain' | 'zones' | 'inputs' | 'tiers'>): string {
  const canonical = JSON.stringify({
    scope: c.scope,
    subjects: c.subjects,
    grain: c.grain,
    zones: [...c.zones].sort(),
    inputs: Object.fromEntries(Object.entries(c.inputs).sort(([a], [b]) => a.localeCompare(b))),
    tiers: c.tiers.map((t) => ({ p: t.position, n: t.name, r: t.role, m: t.match, c: t.checks.map((k) => k.expr) })),
  });
  return createHash('sha256').update(canonical).digest('hex').slice(0, 16);
}

/** Problems with a draft, in words, or [] when it can be saved. Expressions are compiled separately. */
export function validate(c: Pick<Scorecard, 'name' | 'scope' | 'subjects' | 'grain' | 'tiers' | 'inputs'>): string[] {
  const errors: string[] = [];
  if (!c.name.trim()) errors.push('Give the scorecard a name.');
  if (c.name.length > 60) errors.push('Keep the name to 60 characters.');
  if (!SCOPES.includes(c.scope)) errors.push('Pick what is scored.');
  if (!GRAINS[c.scope]?.includes(c.grain)) errors.push('Pick what each grade covers.');
  if (c.subjects === 'members' && c.scope !== 'raid') errors.push('Every raid member can only be graded on a raid scorecard.');
  if (c.tiers.length === 0) errors.push('Add at least one tier.');
  const byRole = new Map<string, Tier[]>();
  for (const t of c.tiers) {
    const k = t.role ?? '*';
    byRole.set(k, [...(byRole.get(k) ?? []), t]);
    if (!t.name.trim()) errors.push('Every tier needs a name.');
    if (t.checks.length === 0) errors.push(`${t.name || 'A tier'} needs at least one check.`);
    if (t.checks.length > MAX_CHECKS) errors.push(`${t.name}: at most ${MAX_CHECKS} checks.`);
  }
  for (const [role, tiers] of byRole) {
    const who = role === '*' ? '' : ` for ${role}`;
    if (tiers.length > MAX_TIERS) errors.push(`At most ${MAX_TIERS} tiers${who}.`);
    const names = tiers.map((t) => t.name.trim().toLowerCase());
    if (new Set(names).size !== names.length) errors.push(`Tier names must differ${who}.`);
  }
  for (const name of Object.keys(c.inputs)) {
    if (!/^[a-z][A-Za-z0-9]{0,23}$/.test(name)) errors.push(`"${name}" can't be a data name: start with a lowercase letter, letters and digits only.`);
  }
  return errors;
}

/** The tiers a subject of this role is graded against, best first. */
export function tiersFor(card: Pick<Scorecard, 'tiers'>, role: Role | null): Tier[] {
  const own = role ? card.tiers.filter((t) => t.role === role) : [];
  const list = own.length ? own : card.tiers.filter((t) => t.role === null);
  // A raid card with only per-role tiers still grades a role it has none for against nothing.
  return [...list].sort((a, b) => a.position - b.position);
}

/** Does this card hold tiers per role? */
export function hasRoles(card: Pick<Scorecard, 'tiers'>): boolean {
  return card.tiers.some((t) => t.role !== null);
}

/* ------------------------------------------------------------------------------------------------
 * Words for scope and grain.
 * ---------------------------------------------------------------------------------------------- */

export const GRAIN_WORDS: Record<Grain, { one: string; many: string }> = {
  session: { one: 'session', many: 'sessions' },
  day: { one: 'day', many: 'days' },
  week: { one: 'week', many: 'weeks' },
  run: { one: 'run', many: 'runs' },
  boss: { one: 'boss fight', many: 'boss fights' },
  night: { one: 'raid night', many: 'raid nights' },
};

export const SCOPE_WORDS: Record<Scope, string> = { character: 'Character', run: 'Dungeon runs', raid: 'Raids' };
