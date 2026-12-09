/**
 * The editor's form, both ways: a draft from posted fields, and the editing buttons (add a tier,
 * remove a check, change scope) applied to it. Every button is a submit, so the editor works with
 * JavaScript off; the script only makes the same changes without a round trip.
 *
 * Field names: `name`, `scope`, `subjects`, `grain`, `zones` (comma separated), `template`,
 * `in{n}_name` / `in{n}_series` for inputs, and per tier `t{i}_name|color|role|match`, with its
 * checks `t{i}_c{j}_metric|op|v|v2|expr`. A check whose metric is `expr` is the expression text.
 */
import type { Draft } from './db';
import { GRAINS, MAX_CHECKS, MAX_TIERS, ROLES, SCOPES, TIER_COLORS, parseSimple, simpleExpr, type Grain, type Op, type Role, type Scope, type Tier } from './model';

export type Action =
  | { kind: 'save' }
  | { kind: 'preview' }
  | { kind: 'suggest' }
  | { kind: 'refresh' }
  | { kind: 'addTier'; role: Role | null }
  | { kind: 'removeTier'; tier: number }
  | { kind: 'addCheck'; tier: number }
  | { kind: 'removeCheck'; tier: number; check: number }
  | { kind: 'addInput' }
  | { kind: 'removeInput'; input: number };

export function parseAction(raw: string | null): Action {
  const [kind, a, b] = (raw ?? 'save').split(':');
  const n = (x: string | undefined): number => Math.max(0, Math.floor(Number(x) || 0));
  switch (kind) {
    case 'preview':
    case 'suggest':
    case 'refresh':
    case 'addInput':
      return { kind };
    case 'addTier':
      return { kind, role: ROLES.includes(a as Role) ? (a as Role) : null };
    case 'removeTier':
      return { kind, tier: n(a) };
    case 'addCheck':
      return { kind, tier: n(a) };
    case 'removeCheck':
      return { kind, tier: n(a), check: n(b) };
    case 'removeInput':
      return { kind, input: n(a) };
    default:
      return { kind: 'save' };
  }
}

const OPS: Op[] = ['>=', '<=', '=', 'between'];

function text(form: URLSearchParams, name: string, max: number): string {
  return (form.get(name) ?? '').trim().slice(0, max);
}

/** One check from its row of fields; '' when the row is empty. */
function checkFrom(form: URLSearchParams, p: string): string {
  const metric = text(form, `${p}_metric`, 80);
  if (metric === 'expr' || !metric) return text(form, `${p}_expr`, 8192);
  const op = (OPS as string[]).includes(form.get(`${p}_op`) ?? '') ? (form.get(`${p}_op`) as Op) : '>=';
  const v = text(form, `${p}_v`, 40);
  const v2 = text(form, `${p}_v2`, 40);
  if (v === '' || !Number.isFinite(Number(v))) return v === '' ? '' : `${metric} ${op === 'between' ? '>=' : op} ${v}`;
  if (op === 'between') return simpleExpr({ metric, op, value: Number(v), value2: Number.isFinite(Number(v2)) && v2 !== '' ? Number(v2) : Number(v) });
  return simpleExpr({ metric, op, value: Number(v) });
}

/**
 * The draft the form describes. Empty check rows are kept as '' while editing (so "Add check"
 * shows a blank row) and dropped by `cleaned` before saving.
 */
export function draftFromForm(form: URLSearchParams): Draft {
  const scope = (SCOPES as string[]).includes(form.get('scope') ?? '') ? (form.get('scope') as Scope) : 'run';
  const grainRaw = form.get('grain') as Grain;
  const grain = GRAINS[scope].includes(grainRaw) ? grainRaw : GRAINS[scope][0]!;
  let subjects = text(form, 'subjects', 200) || 'self:*';
  if (subjects === 'members' && scope !== 'raid') subjects = 'self:*';
  if (subjects !== 'members' && !subjects.startsWith('self:')) subjects = 'self:*';
  const zones = text(form, 'zones', 600)
    .split(',')
    .map((z) => z.trim())
    .filter(Boolean)
    .slice(0, 20);
  const inputs: Record<string, string> = {};
  for (let n = 0; n < 12; n++) {
    const name = text(form, `in${n}_name`, 24);
    const series = text(form, `in${n}_series`, 300);
    if (name || series) inputs[name || `data${n + 1}`] = series;
  }
  const tiers: Tier[] = [];
  const roleCount = new Map<string, number>();
  for (let i = 0; i < MAX_TIERS * 4; i++) {
    if (!form.has(`t${i}_name`)) continue;
    const role = ROLES.includes(form.get(`t${i}_role`) as Role) && scope === 'raid' ? (form.get(`t${i}_role`) as Role) : null;
    const checks: { expr: string }[] = [];
    for (let j = 0; j < MAX_CHECKS; j++) {
      const p = `t${i}_c${j}`;
      if (!form.has(`${p}_metric`) && !form.has(`${p}_expr`)) continue;
      checks.push({ expr: checkFrom(form, p) });
    }
    const k = role ?? '*';
    const position = roleCount.get(k) ?? 0;
    roleCount.set(k, position + 1);
    const color = text(form, `t${i}_color`, 7);
    tiers.push({
      position,
      name: text(form, `t${i}_name`, 24),
      color: TIER_COLORS.some((c) => c.key === color) || /^#[0-9a-f]{6}$/i.test(color) ? color : TIER_COLORS[Math.min(position, TIER_COLORS.length - 1)]!.key,
      role,
      match: form.get(`t${i}_match`) === 'any' ? 'any' : 'all',
      checks,
    });
  }
  return { name: text(form, 'name', 60), scope, subjects, grain, zones, inputs, tiers, template: text(form, 'template', 40) || null };
}

/** Renumber positions within each role, best first, in the order given. */
function renumber(tiers: Tier[]): Tier[] {
  const count = new Map<string, number>();
  return tiers.map((t) => {
    const k = t.role ?? '*';
    const position = count.get(k) ?? 0;
    count.set(k, position + 1);
    return { ...t, position };
  });
}

/** The editing buttons. Returns the changed draft. */
export function applyAction(d: Draft, a: Action): Draft {
  const tiers = d.tiers.map((t) => ({ ...t, checks: [...t.checks] }));
  switch (a.kind) {
    case 'addTier': {
      const mine = tiers.filter((t) => t.role === a.role);
      if (mine.length >= MAX_TIERS) return d;
      const names = ['Gold', 'Silver', 'Bronze', 'Iron', 'Stone'];
      const name = names.find((n) => !mine.some((t) => t.name === n)) ?? `Tier ${mine.length + 1}`;
      const color = TIER_COLORS[Math.min(mine.length, TIER_COLORS.length - 1)]!.key;
      tiers.push({ position: mine.length, name, color, role: a.role, match: 'all', checks: [{ expr: '' }] });
      return { ...d, tiers: renumber(groupByRole(tiers)) };
    }
    case 'removeTier':
      return { ...d, tiers: renumber(tiers.filter((_, i) => i !== a.tier)) };
    case 'addCheck': {
      const t = tiers[a.tier];
      if (t && t.checks.length < MAX_CHECKS) t.checks.push({ expr: '' });
      return { ...d, tiers };
    }
    case 'removeCheck': {
      const t = tiers[a.tier];
      if (t) t.checks = t.checks.filter((_, j) => j !== a.check);
      return { ...d, tiers };
    }
    case 'addInput': {
      if (Object.keys(d.inputs).length >= 12) return d;
      let n = Object.keys(d.inputs).length + 1;
      while (`data${n}` in d.inputs) n++;
      return { ...d, inputs: { ...d.inputs, [`data${n}`]: '' } };
    }
    case 'removeInput':
      return { ...d, inputs: Object.fromEntries(Object.entries(d.inputs).filter((_, i) => i !== a.input)) };
    default:
      return d;
  }
}

/** Roles in a steady order (all roles first), keeping each role's tiers in their order. */
export function groupByRole(tiers: Tier[]): Tier[] {
  const order = (r: Role | null): number => (r === null ? 0 : ROLES.indexOf(r) + 1);
  return tiers.map((t, i) => ({ t, i })).sort((a, b) => order(a.t.role) - order(b.t.role) || a.i - b.i).map((x) => x.t);
}

/** The draft as it will be saved: empty checks, inputs without a series, and empty tiers dropped. */
export function cleaned(d: Draft): Draft {
  return {
    ...d,
    inputs: Object.fromEntries(Object.entries(d.inputs).filter(([, id]) => id)),
    tiers: renumber(groupByRole(d.tiers.map((t) => ({ ...t, checks: t.checks.filter((c) => c.expr.trim()) })))),
  };
}

/** Is this check one the builder can show as metric / operator / value? */
export function isSimple(expr: string): boolean {
  return expr.trim() === '' || parseSimple(expr) !== null;
}
