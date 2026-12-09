/**
 * Scorecards: the list, one scorecard (with the raid roster for a members card), and the editor.
 *
 * Grades are read from `scorecard_result`, which the scan keeps current; these pages never grade
 * anything themselves except the editor's preview.
 */
import type { Ctx } from '../context';
import { ago, compact, dateLabel, dayLabel, esc, num, plural, when } from '../format';
import { emptyState, page, table } from '../shell';
import { listSeries } from '../../series';
import { results, scorecards, type CheckResult, type Draft, type ResultRow } from '../../scorecards/db';
import { isGrading, tierRows, type Preview, type Suggestion } from '../../scorecards/evaluate';
import { isSimple } from '../../scorecards/form';
import {
  GRAINS,
  GRAIN_WORDS,
  MAX_TIERS,
  METRICS,
  NO_TIER,
  OPS,
  ROLES,
  SCOPE_WORDS,
  SCOPES,
  TIER_COLORS,
  checkLabel,
  checkTarget,
  hasRoles,
  metric,
  parseSimple,
  tierPalette,
  tiersFor,
  type Role,
  type Scope,
  type Scorecard,
  type Tier,
} from '../../scorecards/model';
import { templates } from '../../scorecards/templates';

const STYLES = ['/assets/scorecard.css'];

/* ------------------------------------------------------------------------------------------------
 * Small pieces.
 * ---------------------------------------------------------------------------------------------- */

type Pal = { fill: string; edge: string; ink: string; bg: string };

function tierOf(card: Scorecard, role: Role | null, position: number | null): Tier | null {
  if (position === null) return null;
  return tiersFor(card, role).find((t) => t.position === position) ?? null;
}

function palOf(card: Scorecard, row: Pick<ResultRow, 'role' | 'tier'> | null): Pal {
  const t = row ? tierOf(card, row.role, row.tier) : null;
  return t ? tierPalette(t.color) : NO_TIER;
}

function nameOf(card: Scorecard, row: Pick<ResultRow, 'role' | 'tier'> | null): string {
  return (row && tierOf(card, row.role, row.tier)?.name) ?? 'No tier';
}

export function medal(name: string, pal: Pal, big = false): string {
  const none = name === NO_TIER.name || name === '–';
  const letter = none ? '–' : big && name.length <= 6 ? name.toUpperCase() : name.slice(0, 1).toUpperCase();
  return `<div class="sc-medal${big ? ' big' : ''}" role="img" aria-label="${esc(name)}" style="background:${pal.bg};border:2px solid ${pal.edge};color:${pal.ink};border-radius:50%;display:flex;align-items:center;justify-content:center;flex:none;${big ? '' : 'width:54px;height:54px;'}">${esc(letter)}</div>`;
}

export function chip(card: Scorecard, row: ResultRow | null): string {
  const pal = palOf(card, row);
  return `<span class="sc-chip${row?.partial ? ' partial' : ''}" style="background:${pal.bg};border-color:${pal.edge};color:${pal.ink}"${
    row?.partial ? ' title="Partial: in the log for under 70% of the night"' : ''
  }>${esc(nameOf(card, row))}</span>`;
}

/** The last `n` grades as coloured cells, oldest left. */
export function strip(card: Scorecard, newestFirst: ResultRow[], n: number): string {
  const cells = newestFirst.slice(0, n).reverse();
  const pad = Array.from({ length: Math.max(0, n - cells.length) }, () => `<span style="background:#1b1914;border-radius:3px"></span>`);
  return `<div class="sc-strip" style="display:grid;gap:4px;height:22px;grid-template-columns:repeat(${n},minmax(0,1fr))">${pad.join('')}${cells
    .map((r) => `<span style="background:${palOf(card, r).fill};border-radius:3px" title="${esc(`${when(r.tsMs, offsetOf(r))} · ${nameOf(card, r)}`)}"></span>`)
    .join('')}</div>`;
}

function offsetOf(r: ResultRow): number {
  const o = (r.doc?.occasion as { offsetMin?: number } | undefined)?.offsetMin;
  return typeof o === 'number' ? o : 0;
}

function whoLabel(ctx: Ctx, card: Pick<Scorecard, 'subjects'>): string {
  if (card.subjects === 'members') return 'Each raid member';
  if (card.subjects === 'self:*') return 'All your characters';
  const key = card.subjects.slice('self:'.length);
  return ctx.store.characters({ includeHidden: true }).find((c) => c.key === key)?.name ?? key;
}

function every(card: Pick<Scorecard, 'grain' | 'scope'>): string {
  if (card.grain === 'run') return 'every dungeon run';
  if (card.grain === 'boss') return card.scope === 'raid' ? 'every raid boss fight' : 'every dungeon boss fight';
  return `each ${GRAIN_WORDS[card.grain].one}`;
}

function checkCount(card: Scorecard): number {
  return new Set(card.tiers.flatMap((t) => tierRows(t))).size;
}

/** Same tier as the newest, how many in a row (newest first). */
function streak(rows: ResultRow[]): number {
  if (!rows[0]) return 0;
  let n = 0;
  for (const r of rows) {
    if (r.tier !== rows[0].tier || r.role !== rows[0].role) break;
    n++;
  }
  return n;
}

function bestStreak(rows: ResultRow[], tier: number | null, role: Role | null): number {
  let best = 0;
  let cur = 0;
  for (const r of rows) {
    if (r.tier === tier && r.role === role && tier !== null) best = Math.max(best, ++cur);
    else cur = 0;
  }
  return best;
}

function shownValue(v: CheckResult['value'], expr: string): string {
  if (v === null || v === undefined) return '—';
  if (typeof v === 'number') {
    const unit = metric(parseSimple(expr)?.metric ?? '')?.unit === 'percent' ? '%' : '';
    return `${Math.abs(v) >= 1000 ? num(v) : String(Math.round(v * 10) / 10)}${unit}`;
  }
  return esc(String(v));
}

/** The first check of the next tier up that this grade missed, or null at the top. */
export function nextMiss(card: Scorecard, row: ResultRow): { tier: Tier; check: CheckResult | null } | null {
  const list = tiersFor(card, row.role);
  const i = row.tier === null ? list.length : list.findIndex((t) => t.position === row.tier);
  if (i <= 0) return null;
  const next = list[i - 1]!;
  const mine = row.checks.filter((c) => c.tier === next.position);
  const failed = mine.find((c) => !c.pass) ?? null;
  return { tier: next, check: failed };
}

function missText(card: Scorecard, row: ResultRow): string {
  const m = nextMiss(card, row);
  if (!m) return 'top tier';
  if (!m.check) return `${m.tier.name}: not met`;
  const label = checkLabel(m.check.expr);
  if (m.check.error) return `${m.tier.name}: ${label} (no data)`;
  const target = checkTarget(m.check.expr);
  const had = m.check.value === null ? '' : `, had ${shownValue(m.check.value, m.check.expr)}`;
  return target === 'expression' ? `${m.tier.name}: ${label} not met` : `${m.tier.name} needs ${metric(parseSimple(m.check.expr)?.metric ?? '')?.label ?? label} ${target}${had}`;
}

function statusLine(card: Scorecard, rows: ResultRow[]): string {
  const last = rows[0];
  if (!last) return `<span style="color:#a79c83">Nothing graded yet.</span>`;
  const pal = palOf(card, last);
  const name = nameOf(card, last);
  const one = GRAIN_WORDS[card.grain].one;
  const miss = nextMiss(card, last);
  if (!miss) {
    const n = streak(rows);
    return `<span style="color:${pal.ink}">${esc(name)} on the last ${esc(one)}${n > 1 ? `, ${n} in a row` : ''}</span>`;
  }
  return `<span style="color:${pal.ink}">${esc(name)}. ${esc(missText(card, last))}</span>`;
}

/** "Stratholme, 2h ago" / "week of 2026-12-07". */
function occasionWhere(r: ResultRow): string {
  const o = (r.doc?.occasion ?? {}) as { zone?: string | null; label?: string; kind?: string };
  const boss = r.doc?.boss as string | undefined;
  if (o.kind === 'week') return `week of ${o.label ?? ''}`;
  if (o.kind === 'day') return o.label ?? '';
  return [boss, o.zone].filter(Boolean).join(', ') || '—';
}

function keyMetrics(card: Scorecard): string[] {
  const used: string[] = [];
  for (const t of card.tiers)
    for (const c of t.checks) {
      const s = parseSimple(c.expr);
      if (s && !used.includes(s.metric)) used.push(s.metric);
    }
  const base = card.scope === 'character' && card.grain !== 'session' ? ['dpsActive', 'deaths'] : ['dpsActive', 'deaths'];
  return [...used, ...base.filter((b) => !used.includes(b))].slice(0, 3);
}

function metricHead(key: string): string {
  if (key.startsWith('inputs.')) return key.slice('inputs.'.length);
  return metric(key)?.label ?? key;
}

function readPath(doc: Record<string, unknown> | null, path: string): unknown {
  let cur: unknown = doc;
  for (const p of path.split('.')) {
    if (cur === null || typeof cur !== 'object') return undefined;
    cur = (cur as Record<string, unknown>)[p];
  }
  return cur;
}

function metricCell(doc: Record<string, unknown> | null, key: string): string {
  const v = readPath(doc, key);
  if (typeof v !== 'number') return '—';
  const unit = metric(key)?.unit;
  if (unit === 'percent') return `${Math.round(v)}%`;
  if (unit === 'seconds') return `${Math.round(v)}s`;
  return Math.abs(v) >= 1000 ? num(v) : String(Math.round(v * 10) / 10);
}

/* ------------------------------------------------------------------------------------------------
 * The list.
 * ---------------------------------------------------------------------------------------------- */

function templateButtons(ctx: Ctx): string {
  return templates(ctx.store, ctx.installs)
    .filter((t) => !t.unavailable)
    .map((t) => `<a class="sc-btn" href="/scorecard/new?template=${esc(t.key)}" title="${esc(t.blurb)}">${esc(t.name)}</a>`)
    .join('');
}

function listCard(ctx: Ctx, card: Scorecard): string {
  const all = results(ctx.store, card, { limit: 2000 });
  const tag = card.subjects === 'members' ? 'Raid leader' : card.scope === 'character' ? 'Character' : card.scope === 'run' ? 'Run' : 'Raid';
  const sub = `${esc(whoLabel(ctx, card))} · ${esc(every(card))} · ${plural(checkCount(card), 'check')}${card.inputs && Object.keys(card.inputs).length ? ' · uses addon data' : ''}`;
  if (card.subjects === 'members') {
    const lastKey = all[0]?.occasion;
    const night = all.filter((r) => r.occasion === lastKey);
    const counts = new Map<string, { n: number; pal: Pal; rank: number }>();
    for (const r of [...night].sort((a, b) => rankIn(card, b) - rankIn(card, a))) {
      const k = nameOf(card, r);
      counts.set(k, { n: (counts.get(k)?.n ?? 0) + 1, pal: palOf(card, r), rank: rankIn(card, r) });
    }
    const total = night.length || 1;
    const bar = [...counts.values()].map((c) => `<span style="background:${c.pal.fill};grid-column:span ${Math.max(1, Math.round((c.n / total) * 40))}"></span>`).join('');
    return `<a class="sc-card" href="/scorecard?id=${card.id}">
      <div class="sc-card-top">${medal(card.name, { fill: '#3a3322', edge: '#8a7752', ink: '#f0d98a', bg: '#1b1710' })}
        <div class="sc-main"><div class="sc-card-title">${esc(card.name)}</div><div class="sc-card-sub">${sub}</div>
        <div class="sc-status" style="color:#e7ddc8">${night.length ? `Last ${esc(GRAIN_WORDS[card.grain].one)}, ${plural(night.length, 'member')} seen in your log` : 'Nothing graded yet.'}</div></div>
        <span class="sc-tag">${tag}</span></div>
      ${night.length ? `<div class="sc-strip" style="grid-template-columns:repeat(40,minmax(0,1fr))">${bar}</div>` : ''}
      <div class="sc-card-foot">${
        night.length
          ? [...counts.entries()].map(([k, c]) => `${c.n} ${esc(k.toLowerCase())}`).join(' · ')
          : 'Grades appear after your next raid with advanced combat logging on.'
      }</div></a>`;
  }
  // One subject: the newest graded one.
  const subject = all[0]?.subject;
  const rows = subject ? all.filter((r) => r.subject === subject) : [];
  const last = rows[0] ?? null;
  const n = card.grain === 'night' || card.grain === 'week' || card.grain === 'day' ? 8 : 16;
  const name = last ? nameOf(card, last) : '';
  const foot = last
    ? `Last ${esc(GRAIN_WORDS[card.grain].one)}: ${esc(occasionWhere(last))}${card.grain === 'week' ? '' : `, ${esc(ago(last.tsMs))}`} · ${keyMetrics(card)
        .slice(0, 2)
        .map((k) => `${metricCell(last.doc, k)} ${esc(metricHead(k).toLowerCase())}`)
        .join(' · ')}`
    : `No ${esc(GRAIN_WORDS[card.grain].many)} graded yet.`;
  // A week in progress with one number between it and the next tier: show how far along.
  let progress = '';
  if (last && card.grain === 'week') {
    const m = nextMiss(card, last);
    const s = m?.check ? parseSimple(m.check.expr) : null;
    if (m && s && s.op === '>=' && typeof m.check?.value === 'number' && s.value > 0) {
      const f = Math.max(0, Math.min(1, m.check.value / s.value));
      progress = `<div><div class="sc-bar"><i style="width:${(f * 100).toFixed(0)}%"></i></div><div class="sc-note">${esc(compact(m.check.value))} of ${esc(compact(s.value))} for ${esc(m.tier.name.toLowerCase())}</div></div>`;
    }
  }
  return `<a class="sc-card" href="/scorecard?id=${card.id}">
    <div class="sc-card-top">${medal(last ? name : '–', palOf(card, last))}
      <div class="sc-main"><div class="sc-card-title">${esc(card.name)}</div><div class="sc-card-sub">${sub}</div>
      <div class="sc-status">${statusLine(card, rows)}</div></div>
      <span class="sc-tag">${tag}</span></div>
    ${progress}
    <div><div class="sc-label">Last ${n} ${esc(GRAIN_WORDS[card.grain].many)}, oldest left</div>${strip(card, rows, n)}</div>
    <div class="sc-card-foot">${foot}</div></a>`;
}

export function renderScorecards(ctx: Ctx, opts: { scope?: string | null } = {}): string {
  const cards = scorecards(ctx.store);
  const scope = SCOPES.includes(opts.scope as Scope) ? (opts.scope as Scope) : null;
  const shown = scope ? cards.filter((c) => c.scope === scope) : cards;
  const head = `<div class="sc-head"><div><h1>Scorecards</h1>
    <div class="sub">Set the bar for gold, silver and bronze, and PortalStone grades every run, raid night or week against it from what it already records.</div></div>
    <div class="sc-actions"><a class="sc-btn primary" href="/scorecard/new">New scorecard</a></div></div>`;
  if (cards.length === 0) {
    return page(
      'Scorecards',
      `${head}${emptyState(
        'No scorecards yet. Start from a template, or make your own.',
        `<div class="sc-actions" style="justify-content:center;margin-top:10px">${templateButtons(ctx)}</div>`,
      )}`,
      { active: 'scorecards', ctx, styles: STYLES },
    );
  }
  const count = (s: Scope | null): number => (s ? cards.filter((c) => c.scope === s).length : cards.length);
  const filter = (s: Scope | null, label: string): string =>
    count(s) || s === null ? `<a href="/scorecards${s ? `?scope=${s}` : ''}"${scope === s ? ' class="on"' : ''}>${esc(label)} ${count(s)}</a>` : '';
  const legend = `<div class="sc-legend">${TIER_COLORS.slice(0, 3)
    .map((c) => `<span><i style="background:${c.fill}"></i>${esc(c.name)}</span>`)
    .join('')}<span><i style="background:${NO_TIER.fill}"></i>No tier</span><span>Tier names and colours are yours to choose; these are the defaults.</span></div>`;
  return page(
    'Scorecards',
    `${head}<div class="sc-filters">${filter(null, 'All')}${filter('character', 'Characters')}${filter('run', 'Dungeon runs')}${filter('raid', 'Raids')}</div>
     <div class="sc-grid">${shown.map((c) => listCard(ctx, c)).join('')}</div>${legend}
     <div class="sc-actions" style="margin-top:18px"><span class="sub">Start from a template:</span>${templateButtons(ctx)}</div>`,
    { active: 'scorecards', ctx, styles: STYLES },
  );
}

/* ------------------------------------------------------------------------------------------------
 * One scorecard.
 * ---------------------------------------------------------------------------------------------- */

/** Step chart of tier over time, with an optional dashed metric on a right axis. */
function stepChart(card: Scorecard, oldestFirst: ResultRow[], overlay: string | null): string {
  if (oldestFirst.length < 2) return '';
  const role = oldestFirst.at(-1)?.role ?? null;
  const list = tiersFor(card, role);
  const levels = list.length + 1; // + "no tier"
  const W = 760;
  const H = 220;
  const L = 70;
  const R = overlay ? 54 : 16;
  const T = 10;
  const B = 26;
  const band = (H - T - B) / levels;
  const x = (i: number): number => L + ((W - L - R) * i) / Math.max(1, oldestFirst.length - 1);
  const rankOf = (r: ResultRow): number => {
    const i = list.findIndex((t) => t.position === r.tier);
    return i < 0 ? levels - 1 : i;
  };
  const y = (rank: number): number => T + band * rank + band / 2;
  const bands = [...list.map((t) => ({ name: t.name, pal: tierPalette(t.color) })), { name: 'None', pal: NO_TIER }]
    .map(
      (b, i) =>
        `<rect x="${L}" y="${T + band * i}" width="${W - L - R}" height="${band}" fill="${b.pal.bg}" opacity=".9"/><text x="${L - 8}" y="${y(i) + 4}" text-anchor="end" font-size="11" fill="${b.pal.ink}">${esc(b.name)}</text>`,
    )
    .join('');
  let d = '';
  oldestFirst.forEach((r, i) => {
    const yy = y(rankOf(r));
    d += i === 0 ? `M${x(i)},${yy}` : `H${x(i)}V${yy}`;
  });
  const dots = oldestFirst
    .map((r, i) => `<circle cx="${x(i)}" cy="${y(rankOf(r))}" r="3" fill="${palOf(card, r).edge}"><title>${esc(`${when(r.tsMs, offsetOf(r))} · ${nameOf(card, r)}`)}</title></circle>`)
    .join('');
  let over = '';
  if (overlay) {
    const vals = oldestFirst.map((r) => readPath(r.doc, overlay)).map((v) => (typeof v === 'number' ? v : null));
    const nums = vals.filter((v): v is number => v !== null);
    if (nums.length >= 2) {
      const lo = Math.min(...nums);
      const hi = Math.max(...nums);
      const span = hi - lo || 1;
      const yv = (v: number): number => T + (H - T - B) * (1 - (v - lo) / span);
      let p = '';
      vals.forEach((v, i) => {
        if (v === null) return;
        p += `${p ? 'L' : 'M'}${x(i)},${yv(v)}`;
      });
      over = `<path d="${p}" fill="none" stroke="#c8aa6e" stroke-width="1.5" stroke-dasharray="5 4" opacity=".85"/>
        <text x="${W - R + 6}" y="${T + 10}" font-size="11" fill="#a79c83">${esc(compact(hi))}</text>
        <text x="${W - R + 6}" y="${H - B}" font-size="11" fill="#a79c83">${esc(compact(lo))}</text>`;
    }
  }
  const first = oldestFirst[0]!;
  const lastR = oldestFirst.at(-1)!;
  return `<svg class="sc-chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="Tier per ${esc(GRAIN_WORDS[card.grain].one)} over time">${bands}
    <path d="${d}" fill="none" stroke="#f0d98a" stroke-width="2"/>${dots}${over}
    <text x="${L}" y="${H - 6}" font-size="11" fill="#766d58">${esc(dateLabel(first.tsMs, offsetOf(first)))}</text>
    <text x="${W - R}" y="${H - 6}" font-size="11" fill="#766d58" text-anchor="end">${esc(dateLabel(lastR.tsMs, offsetOf(lastR)))}</text></svg>`;
}

function needsTable(card: Scorecard, last: ResultRow): string {
  const list = tiersFor(card, last.role);
  // One row per thing checked: a metric's checks in every tier share a row; an expression is its own.
  const keyOf = (e: string): string => parseSimple(e)?.metric ?? e;
  const keys: string[] = [];
  for (const t of list) for (const e of tierRows(t)) if (!keys.includes(keyOf(e))) keys.push(keyOf(e));
  const rows = keys.map((k) => {
    const simple = metric(k) !== undefined || k.startsWith('inputs.') || k.startsWith('group.');
    const any = last.checks.find((c) => keyOf(c.expr) === k);
    const cells = list.map((t) => {
      const mine = tierRows(t).filter((e) => keyOf(e) === k);
      if (mine.length === 0) return `<td><span class="na">no check</span></td>`;
      return `<td>${mine
        .map((e) => {
          const c = last.checks.find((x) => x.tier === t.position && x.expr === e);
          const target = checkTarget(e);
          if (!c) return esc(target);
          if (c.error) return `<span class="no" title="${esc(c.error)}">no data</span>`;
          return `<span class="${c.pass ? 'ok' : 'no'}">${c.pass ? '✓' : '✗'}</span> ${esc(target === 'expression' ? '' : target)}`;
        })
        .join('<br>')}</td>`;
    });
    const label = simple ? esc(metricHead(k)) : `<code>${esc(k)}</code>`;
    return `<tr><td class="l">${label}</td><td class="cur">${any ? shownValue(any.value, any.expr) : '—'}</td>${cells.join('')}</tr>`;
  });
  return `<div class="sc-needs">${table(['Check', `Last ${esc(GRAIN_WORDS[card.grain].one)}`, ...list.map((t) => esc(t.name))], rows, { dense: true })}</div>`;
}

export function renderScorecard(
  ctx: Ctx,
  card: Scorecard,
  opts: { subject?: string | null; range?: string | null; overlay?: string | null; role?: string | null } = {},
): string {
  if (card.subjects === 'members' && !opts.subject) return renderRoster(ctx, card, opts);
  const grading = isGrading(card.id);
  const all = results(ctx.store, card, { limit: 5000 });
  const subjects = new Map<string, string>();
  for (const r of all) if (!subjects.has(r.subject)) subjects.set(r.subject, r.subjectName);
  const subject = opts.subject && subjects.has(opts.subject) ? opts.subject : (all[0]?.subject ?? null);
  const rows = subject ? all.filter((r) => r.subject === subject) : [];
  const range = opts.range === 'all' ? 'all' : opts.range === '10' ? '10' : '30';
  const ranged = range === 'all' ? rows : rows.slice(0, Number(range));
  const last = rows[0] ?? null;
  const one = GRAIN_WORDS[card.grain].one;
  const crumbs = `<div class="sc-crumb"><a href="/scorecards">Scorecards</a> / ${esc(card.name)}${
    card.subjects === 'members' ? ` / <a href="/scorecard?id=${card.id}">roster</a> / ${esc(subjects.get(subject ?? '') ?? '')}` : ''
  }</div>`;
  const base = `/scorecard?id=${card.id}${subject ? `&subject=${encodeURIComponent(subject)}` : ''}`;
  const picker =
    subjects.size > 1 && card.subjects !== 'members'
      ? `<form method="get" action="/scorecard" class="sc-actions"><input type="hidden" name="id" value="${card.id}">
        <label class="f">Character <select name="subject" onchange="this.form.submit()">${[...subjects]
          .map(([k, n]) => `<option value="${esc(k)}"${k === subject ? ' selected' : ''}>${esc(n)}</option>`)
          .join('')}</select></label><noscript><button class="sc-btn small">Show</button></noscript></form>`
      : '';
  const actions = `<div class="sc-actions">${picker}<a class="sc-btn" href="/scorecard/edit?id=${card.id}">Edit scorecard</a>
    <a class="sc-btn danger" href="/scorecard/delete?id=${card.id}">Delete</a></div>`;
  const pal = palOf(card, last);
  const n = streak(rows);
  const best = last ? bestStreak([...rows].reverse(), last.tier, last.role) : 0;
  const role = last?.role ? ` · graded as ${last.role}` : '';
  const hero = `<div class="sc-hero">${medal(last ? nameOf(card, last) : '–', pal, true)}<div class="sc-main">
    <h1>${esc(card.name)}</h1>
    <div class="sub">${esc(last?.subjectName ?? whoLabel(ctx, card))} · scored on ${esc(every(card))}${
      last ? ` · last ${esc(one)} ${esc(occasionWhere(last))}, ${esc(ago(last.tsMs))}` : ''
    }${esc(role)}</div>
    ${last ? `<div class="sc-status" style="color:${pal.ink}">${last.tier !== null ? `${esc(nameOf(card, last))} ${plural(n, one, GRAIN_WORDS[card.grain].many)} in a row. Your best streak is ${best}.` : esc(missText(card, last))}</div>` : ''}
    ${grading ? '<span class="sc-grading">Re-grading history…</span>' : ''}</div>${actions}</div>`;
  if (!last) {
    return page(
      card.name,
      `${crumbs}${hero}${emptyState(
        grading ? 'Grading your history now. This page refreshes in a few seconds.' : `No ${esc(GRAIN_WORDS[card.grain].many)} to grade yet.`,
        grading ? '' : card.scope === 'character' ? 'Play a session and it is graded on the next scan.' : 'Finish a run and it is graded on the next scan.',
      )}`,
      { active: 'scorecards', ctx, styles: STYLES, refresh: grading ? 3 : undefined },
    );
  }
  const overlays = keyMetrics(card);
  const overlay = opts.overlay && (overlays.includes(opts.overlay) || metric(opts.overlay)) ? opts.overlay : null;
  const rangeLink = (r: string, label: string): string =>
    `<a href="${esc(`${base}&range=${r}${overlay ? `&overlay=${encodeURIComponent(overlay)}` : ''}`)}"${r === range ? ' class="on"' : ''}>${esc(label)}</a>`;
  const overlayLink = (k: string | null, label: string): string =>
    `<a href="${esc(`${base}&range=${range}${k ? `&overlay=${encodeURIComponent(k)}` : ''}`)}"${k === overlay ? ' class="on"' : ''}>${esc(label)}</a>`;
  const tally = new Map<string, number>();
  for (const r of ranged) tally.set(nameOf(card, r), (tally.get(nameOf(card, r)) ?? 0) + 1);
  const chart = `<div class="sc-panel"><h2 style="margin-top:0">Tier over time</h2>
    <div class="sc-range" style="margin-bottom:10px">${rangeLink('10', 'Last 10')}${rangeLink('30', 'Last 30')}${rangeLink('all', 'All')}<span class="sc-label" style="margin-left:8px">Overlay</span>${overlayLink(null, 'None')}${overlays
      .map((k) => overlayLink(k, metricHead(k)))
      .join('')}</div>
    ${stepChart(card, [...ranged].reverse(), overlay) || '<div class="sub">The chart appears after two grades.</div>'}
    <div class="sc-note">${range === 'all' ? 'All' : `Last ${ranged.length}`}: ${[...tally].map(([k, v]) => `${v} ${esc(k.toLowerCase())}`).join(' · ')}</div></div>`;
  const keys = keyMetrics(card);
  const tableRows = ranged.map((r) => {
    const link = (r.doc?.occasion as { kind?: string } | undefined)?.kind;
    const href = linkFor(r);
    return `<tr><td class="l">${href ? `<a href="${esc(href)}">${esc(when(r.tsMs, offsetOf(r)))}</a>` : esc(dayLabel(r.tsMs, offsetOf(r)) + ' ' + when(r.tsMs, offsetOf(r)))}</td>
      <td class="l">${esc(occasionWhere(r))}${link === 'night' && typeof r.doc?.runs === 'number' && (r.doc.runs as number) > 1 ? ` <span class="sub">(${r.doc.runs} runs)</span>` : ''}</td>
      <td class="l">${chip(card, r)}</td>${keys.map((k) => `<td>${metricCell(r.doc, k)}</td>`).join('')}<td class="l">${esc(missText(card, r))}</td></tr>`;
  });
  const occasions = `<h2>${esc(GRAIN_WORDS[card.grain].many[0]!.toUpperCase() + GRAIN_WORDS[card.grain].many.slice(1))}</h2>${table(
    ['When', 'Where', 'Tier', ...keys.map((k) => esc(metricHead(k))), 'Missed for next tier'],
    tableRows,
    { dense: true },
  )}`;
  const needs = `<div class="sc-panel"><h2 style="margin-top:0">What each tier needs, against your last ${esc(one)}</h2>
    <div class="sub" style="margin-bottom:10px">A tier is met when ${tiersFor(card, last.role).some((t) => t.match === 'any') ? 'all (or, where it says so, any) of' : 'all'} its checks pass. The best tier met wins.</div>${needsTable(card, last)}</div>`;
  const note = `<div class="sc-note">Changing the checks re-grades every past ${esc(one)} from the stored log data, so the chart always shows one set of rules.${
    card.subjects === 'members' ? ' Numbers for other players are what your own log saw: out of range means missing, and pet damage is not credited to its owner.' : ''
  }</div>`;
  return page(card.name, `${crumbs}${hero}${needs}${chart}${occasions}${note}`, { active: 'scorecards', ctx, styles: STYLES, refresh: grading ? 3 : undefined });
}

function linkFor(r: ResultRow): string | null {
  const o = (r.doc?.occasion ?? {}) as { kind?: string };
  void o;
  return (r.doc?.link as string | undefined) ?? null;
}

/* ------------------------------------------------------------------------------------------------
 * The raid roster: everyone your log saw, over the last six nights.
 * ---------------------------------------------------------------------------------------------- */

const NIGHTS = 6;

function rankIn(card: Scorecard, r: ResultRow): number {
  const list = tiersFor(card, r.role);
  const i = list.findIndex((t) => t.position === r.tier);
  return i < 0 ? 0 : list.length - i;
}

export function renderRoster(ctx: Ctx, card: Scorecard, opts: { role?: string | null } = {}): string {
  const grading = isGrading(card.id);
  const all = results(ctx.store, card, { limit: 20000 });
  const occasionKeys: string[] = [];
  for (const r of all) if (!occasionKeys.includes(r.occasion)) occasionKeys.push(r.occasion);
  const cols = occasionKeys.slice(0, NIGHTS);
  const colTs = new Map(cols.map((k) => [k, all.find((r) => r.occasion === k)!]));
  const recent = all.filter((r) => cols.includes(r.occasion));
  const members = new Map<string, { name: string; role: Role | null; you: boolean; cells: Map<string, ResultRow> }>();
  for (const r of recent) {
    const m = members.get(r.subject) ?? { name: r.subjectName, role: r.role, you: !!(r.doc?.subject as { you?: boolean } | undefined)?.you, cells: new Map() };
    m.cells.set(r.occasion, r);
    members.set(r.subject, m);
  }
  const role = ROLES.includes(opts.role as Role) ? (opts.role as Role) : null;
  const roleCount = (x: Role | null): number => [...members.values()].filter((m) => x === null || m.role === x).length;
  const roleLink = (x: Role | null, label: string): string =>
    `<a href="/scorecard?id=${card.id}${x ? `&role=${x}` : ''}"${x === role ? ' class="on"' : ''}>${esc(label)} ${roleCount(x)}</a>`;
  const lastKey = cols[0];
  const lastNight = all.filter((r) => r.occasion === lastKey);
  const tiles = new Map<string, { n: number; pal: Pal }>();
  for (const r of [...lastNight].sort((a, b) => rankIn(card, b) - rankIn(card, a))) tiles.set(nameOf(card, r), { n: (tiles.get(nameOf(card, r))?.n ?? 0) + 1, pal: palOf(card, r) });
  const head = `<div class="sc-crumb"><a href="/scorecards">Scorecards</a> / ${esc(card.name)}</div>
    <div class="sc-hero"><div class="sc-main"><h1>${esc(card.name)}</h1>
    <div class="sub">Each raid member · ${esc(every(card))}${hasRoles(card) ? ' · each role against its own tiers' : ''}${lastKey ? ` · last ${esc(GRAIN_WORDS[card.grain].one)} ${esc(occasionWhere(colTs.get(lastKey)!))}, ${esc(ago(colTs.get(lastKey)!.tsMs))}` : ''}</div>
    ${grading ? '<span class="sc-grading">Re-grading history…</span>' : ''}</div>
    <div class="sc-actions"><a class="sc-btn" href="/scorecard/edit?id=${card.id}">Edit scorecard</a><a class="sc-btn danger" href="/scorecard/delete?id=${card.id}">Delete</a></div></div>`;
  if (members.size === 0) {
    return page(
      card.name,
      `${head}${emptyState(
        grading ? 'Grading your raids now. This page refreshes in a few seconds.' : 'No raid members graded yet.',
        'Raid members come from your own combat log, recorded with advanced combat logging on. Logs read before 1.2 are read again once, on the first start.',
      )}`,
      { active: 'scorecards', ctx, styles: STYLES, refresh: grading ? 3 : undefined },
    );
  }
  const tileHtml = `<div class="sc-tiles"><div class="sc-tile"><div class="v">${lastNight.length}</div><div class="k">members seen last ${esc(GRAIN_WORDS[card.grain].one)}</div></div>${[...tiles]
    .map(([k, t]) => `<div class="sc-tile" style="border-color:${t.pal.edge}55"><div class="v" style="color:${t.pal.ink}">${t.n}</div><div class="k">${esc(k)}</div></div>`)
    .join('')}</div>`;
  const shown = [...members.entries()]
    .filter(([, m]) => role === null || m.role === role)
    .sort((a, b) => {
      const ra = a[1].cells.get(lastKey ?? '');
      const rb = b[1].cells.get(lastKey ?? '');
      return (rb ? rankIn(card, rb) : -1) - (ra ? rankIn(card, ra) : -1) || a[1].name.localeCompare(b[1].name);
    });
  const rows = shown.map(([guid, m]) => {
    const cells = [...cols]
      .reverse()
      .map((k) => {
        const r = m.cells.get(k);
        if (!r) return `<td class="cell absent" title="Not in your log">·</td>`;
        const pal = palOf(card, r);
        const name = nameOf(card, r);
        return `<td class="cell${r.partial ? ' partial' : ''}" style="background:${pal.bg};border-color:${pal.edge};color:${pal.ink}" title="${esc(`${name}${r.partial ? ' (partial)' : ''} · ${missText(card, r)}`)}">${esc(r.tier === null ? '–' : name.slice(0, 1))}${r.partial ? '<sup>p</sup>' : ''}</td>`;
      })
      .join('');
    const seen = [...m.cells.values()].sort((a, b) => b.tsMs - a.tsMs);
    const ranks = seen.slice(0, 3).map((r) => rankIn(card, r));
    const trend =
      ranks.length === 3 && ranks[0]! < ranks[1]! && ranks[1]! < ranks[2]!
        ? '<span class="trend down">slipping ↓</span>'
        : ranks.length === 3 && ranks[0]! > ranks[1]! && ranks[1]! > ranks[2]!
          ? '<span class="trend up">rising ↑</span>'
          : ranks.length >= 2 && ranks[0]! > ranks[1]!
            ? '<span class="trend up">↑</span>'
            : ranks.length >= 2 && ranks[0]! < ranks[1]!
              ? '<span class="trend down">↓</span>'
              : '<span class="trend">–</span>';
    return `<tr><td class="who l"><a href="/scorecard?id=${card.id}&subject=${encodeURIComponent(guid)}">${esc(m.name || 'unknown')}</a>${m.you ? ' <span class="sc-tag">you</span>' : ''}<div class="sub">${esc(m.role ?? '')}</div></td>${cells}<td class="l">${trend}</td><td>${m.cells.size}/${cols.length}</td></tr>`;
  });
  const colHeads = [...cols]
    .reverse()
    .map((k) => {
      const r = colTs.get(k)!;
      return `<th title="${esc(occasionWhere(r))}">${esc(dayLabel(r.tsMs, offsetOf(r)))}<br>${esc(dateLabel(r.tsMs, offsetOf(r)))}</th>`;
    })
    .join('');
  const matrix = `<div class="sc-panel"><div class="sc-roles">${roleLink(null, 'Everyone')}${roleLink('damage', 'Damage')}${roleLink('healing', 'Healing')}${roleLink('tank', 'Tank')}</div>
    <div class="sc-matrix scroll" data-end><table><thead><tr><th class="l">Member</th>${colHeads}<th class="l">Trend</th><th>Seen</th></tr></thead><tbody>${rows.join('')}</tbody></table></div>
    <div class="sc-note">A dashed cell is partial: in your log for under 70% of the night. A dot means not in your log that night.</div></div>`;
  const note = `<div class="sc-note">Everyone here is who <b>your</b> combat log saw. Players out of range of you are missing or partial, pet damage is not credited to its owner, and other players' numbers need advanced combat logging on. Roles come from what each player cast or did; set one by hand on a player's page under People.</div>`;
  return page(card.name, `${head}${tileHtml}${matrix}${note}`, { active: 'scorecards', ctx, styles: STYLES, refresh: grading ? 3 : undefined });
}

/* ------------------------------------------------------------------------------------------------
 * The editor.
 * ---------------------------------------------------------------------------------------------- */

export interface EditState {
  id: number | null;
  draft: Draft;
  errors?: string[];
  notice?: string;
  preview?: Preview | null;
  suggestions?: Suggestion[];
}

const SCOPE_BLURB: Record<Scope, string> = {
  character: 'Per session, day or week, anywhere you play.',
  run: 'Each dungeon run, or each boss in one.',
  raid: 'Each raid night or boss; you, or every member.',
};

function opt(value: string, label: string, on: boolean): string {
  return `<option value="${esc(value)}"${on ? ' selected' : ''}>${esc(label)}</option>`;
}

function metricOptions(scope: Scope, inputs: string[], current: string): string {
  const own = METRICS.filter((m) => m.scopes.includes(scope)).map((m) => opt(m.key, m.label, m.key === current));
  const extra = ['group.medianDps', 'group.medianHps', 'group.rank'].filter(() => scope === 'raid' || scope === 'run').map((k) => opt(k, k, k === current));
  const data = inputs.flatMap((n) => ['delta', 'latest', 'min', 'max'].map((f) => opt(`inputs.${n}.${f}`, `${n} (${f === 'delta' ? 'change' : f})`, `inputs.${n}.${f}` === current)));
  const known = METRICS.some((m) => m.key === current) || current === 'expr' || current === '' || current.startsWith('inputs.') || current.startsWith('group.');
  return [
    ...own,
    ...extra,
    ...(data.length ? [`<optgroup label="Addon data">${data.join('')}</optgroup>`] : []),
    ...(known ? [] : [opt(current, current, true)]),
    opt('expr', 'Expression…', current === 'expr'),
  ].join('');
}

function checkRow(scope: Scope, inputs: string[], i: number, j: number, expr: string): string {
  const s = parseSimple(expr);
  const simple = isSimple(expr);
  const p = `t${i}_c${j}`;
  const mkey = simple ? (s?.metric ?? METRICS.find((m) => m.scopes.includes(scope))!.key) : 'expr';
  const op = s?.op ?? '>=';
  return `<div class="sc-check ${simple ? 'is-simple' : 'is-expr'}${op === 'between' ? '' : ' no-v2'}">
    <select name="${p}_metric" aria-label="What to check" data-sc="metric">${metricOptions(scope, inputs, mkey)}</select>
    <select name="${p}_op" class="simple" aria-label="Comparison" data-sc="op">${OPS.map((o) => opt(o.op, o.label, o.op === op)).join('')}</select>
    <input type="number" step="any" name="${p}_v" class="simple" aria-label="Value" value="${esc(s ? String(s.value) : '')}">
    <input type="number" step="any" name="${p}_v2" class="simple v2" aria-label="Up to" value="${esc(s?.value2 !== undefined ? String(s.value2) : '')}">
    <input type="text" name="${p}_expr" class="expr" aria-label="Expression" spellcheck="false" placeholder="e.g. dps >= group.medianDps * 1.1" value="${esc(simple ? '' : expr)}">
    <button class="sc-btn small link" name="action" value="removeCheck:${i}:${j}" aria-label="Remove this check" title="Remove this check">✕</button></div>`;
}

function tierBlock(d: Draft, t: Tier, i: number, inputs: string[]): string {
  const pal = tierPalette(t.color);
  const colors = TIER_COLORS.map((c) => opt(c.key, c.name, c.key === t.color)).join('') + (TIER_COLORS.some((c) => c.key === t.color) ? '' : opt(t.color, t.color, true));
  const roles = d.scope === 'raid' ? `<select name="t${i}_role" aria-label="Role">${opt('', 'All roles', t.role === null)}${ROLES.map((r) => opt(r, r[0]!.toUpperCase() + r.slice(1), t.role === r)).join('')}</select>` : '';
  return `<div class="sc-tier" style="border-left-color:${pal.edge}">
    <div class="sc-tier-head">${medal(t.name || '?', pal)}
      <input type="text" name="t${i}_name" value="${esc(t.name)}" maxlength="24" aria-label="Tier name" required>
      <select name="t${i}_color" aria-label="Colour">${colors}</select>${roles}
      <select name="t${i}_match" aria-label="When is it met">${opt('all', 'All checks pass', t.match === 'all')}${opt('any', 'Any check passes', t.match === 'any')}</select>
      <button class="sc-btn small danger" name="action" value="removeTier:${i}">Remove tier</button></div>
    ${t.checks.map((c, j) => checkRow(d.scope, inputs, i, j, c.expr)).join('')}
    <button class="sc-btn small" name="action" value="addCheck:${i}">+ Add check</button></div>`;
}

export function previewHtml(card: Pick<Scorecard, 'tiers' | 'grain'>, p: Preview | null | undefined): string {
  if (!p) return `<div class="sub">Press Preview to grade your recent ${esc(GRAIN_WORDS[card.grain].many)} with these rules. Nothing is saved.</div>`;
  const errors = p.errors.length
    ? `<div class="sc-errors">These checks do not run:<ul>${p.errors.map((e) => `<li><b>${esc(e.tier)}</b> <code>${esc(e.expr)}</code>: ${esc(e.message)}</li>`).join('')}</ul></div>`
    : '';
  if (p.occasions === 0) return `${errors}<div class="sub">Nothing to grade yet: no ${esc(GRAIN_WORDS[card.grain].many)} recorded that this scorecard covers.</div>`;
  const counts = p.counts
    .filter((c) => c.n > 0 || c.name !== null)
    .map((c) => {
      const pal = c.name === null ? NO_TIER : tierPalette(c.color ?? 'gold');
      return `<div class="sc-prev-row"><span style="color:${pal.ink}">${esc(c.name ?? 'No tier')}</span><b>${c.n}</b></div>`;
    })
    .join('');
  const hardest = p.checks
    .filter((c) => c.total > 0)
    .sort((a, b) => a.passed / a.total - b.passed / b.total)
    .slice(0, 5)
    .map((c) => `<div class="sc-prev-check"><span>${esc(c.tierName)}${c.role ? ` (${esc(c.role)})` : ''}: ${esc(checkLabel(c.expr))}</span><span>${c.passed}/${c.total}${c.noData ? `, ${c.noData} no data` : ''}</span></div>`)
    .join('');
  return `${errors}<div class="sc-label">Your last ${p.occasions} graded</div>${counts}
    ${hardest ? `<div class="sc-label" style="margin-top:12px">Hardest checks</div>${hardest}` : ''}
    ${p.latest ? `<div class="sc-label" style="margin-top:12px">Latest: ${esc(p.latest.subjectName)}, ${esc(p.latest.tier ?? 'no tier')}</div>` : ''}`;
}

const FIELD_HELP = `<details class="sc-note"><summary>Fields an expression can read</summary>
<p>Every check is a JSONata expression that must come out <code>true</code>. Numbers: ${METRICS.map((m) => `<code>${m.key}</code>`).join(', ')}.
Also <code>subject.name</code>, <code>subject.role</code>, <code>occasion.zone</code>, <code>occasion.kind</code>, <code>encounters[]</code> (<code>boss</code>, <code>success</code>, <code>durationS</code>, <code>dps</code>, <code>deaths</code>),
<code>group.medianDps</code>, <code>group.medianHps</code>, <code>group.rank</code>, <code>inputs.&lt;name&gt;.latest|delta|min|max</code>, and <code>recent[]</code> (your previous 10 grades, newest first, each with <code>tier</code> and the same numbers).
Helpers: <code>$median</code>, <code>$percentile</code>, <code>$between</code>. Example: <code>$count(recent[[0..2]][tier = "Gold"]) = 3</code>.</p></details>`;

export function renderScorecardEdit(ctx: Ctx, s: EditState): string {
  const d = s.draft;
  const roster = ctx.store.characters();
  const subjects = [
    opt('self:*', 'All my characters', d.subjects === 'self:*'),
    ...roster.map((c) => opt(`self:${c.key}`, c.name, d.subjects === `self:${c.key}`)),
    ...(d.scope === 'raid' ? [opt('members', 'Every raid member (raid leader)', d.subjects === 'members')] : []),
  ].join('');
  const grains = GRAINS[d.scope].map((g) => opt(g, g === 'run' ? 'Run' : g === 'boss' ? 'Boss fight' : g === 'night' ? 'Raid night' : g[0]!.toUpperCase() + g.slice(1), g === d.grain)).join('');
  const scopes = SCOPES.map(
    (sc) => `<label class="sc-scope"><input type="radio" name="scope" value="${sc}"${sc === d.scope ? ' checked' : ''} data-sc="scope"><b>${esc(SCOPE_WORDS[sc])}</b><span>${esc(SCOPE_BLURB[sc])}</span></label>`,
  ).join('');
  const series = listSeries(ctx.store, ctx.installs, { comparable: true }).filter((x) => x.source !== 'scorecard');
  const inputNames = Object.keys(d.inputs);
  const inputs = Object.entries(d.inputs)
    .map(
      ([name, id], n) => `<div class="sc-row"><label class="f">Name it<input type="text" name="in${n}_name" value="${esc(name)}" maxlength="24" pattern="[a-z][A-Za-z0-9]{0,23}"></label>
      <label class="f">Series<select name="in${n}_series">${opt('', 'Pick addon data…', !id)}${series
        .map((x) => opt(x.id, `${x.label} (${x.addon})`, x.id === id))
        .join('')}${id && !series.some((x) => x.id === id) ? opt(id, `${id} (missing)`, true) : ''}</select></label>
      <div style="flex:0 0 auto"><button class="sc-btn small danger" name="action" value="removeInput:${n}">Remove</button></div></div>`,
    )
    .join('');
  const tiersHtml = (() => {
    const groups: (Role | null)[] = d.scope === 'raid' ? [null, ...ROLES] : [null];
    return groups
      .map((role) => {
        const list = d.tiers.map((t, i) => ({ t, i })).filter((x) => x.t.role === role);
        if (role !== null && list.length === 0) return '';
        const title = d.scope === 'raid' && hasRoles(d) ? `<div class="sc-role-title">${role ? esc(role) : 'All roles'}</div>` : '';
        const add = list.length < MAX_TIERS ? `<button class="sc-btn small" name="action" value="addTier${role ? `:${role}` : ''}">+ Add tier${role ? ` for ${esc(role)}` : ''}</button>` : '';
        return `${title}${list.map((x) => tierBlock(d, x.t, x.i, inputNames)).join('')}${add}`;
      })
      .join('');
  })();
  const roleButtons =
    d.scope === 'raid'
      ? `<div class="sc-actions" style="margin-top:10px">${ROLES.filter((r) => !d.tiers.some((t) => t.role === r))
          .map((r) => `<button class="sc-btn small" name="action" value="addTier:${r}">Separate tiers for ${esc(r)}</button>`)
          .join('')}</div><div class="sc-note">A role without its own tiers is graded on the "All roles" tiers.</div>`
      : '';
  const errors = s.errors?.length ? `<div class="sc-errors" role="alert">Fix these first:<ul>${s.errors.map((e) => `<li>${esc(e)}</li>`).join('')}</ul></div>` : '';
  const notice = s.notice ? `<div class="sc-ok" role="status">${esc(s.notice)}</div>` : '';
  const suggestions = s.suggestions?.length
    ? `<div class="sc-panel"><div class="sc-label">Suggested from your history</div>${s.suggestions
        .map((x) => `<div class="sc-prev-check"><span>${esc(x.tier)}${x.role ? ` (${esc(x.role)})` : ''}: ${esc(metric(x.metric)?.label ?? x.metric)}</span><span>${esc(String(x.from))} → <b>${esc(String(x.to))}</b></span></div>`)
        .join('')}<div class="sc-note">Applied to the form. Nothing is saved until you press Save.</div></div>`
    : '';
  const title = s.id ? `Edit ${d.name || 'scorecard'}` : 'New scorecard';
  const body = `<div class="sc-crumb"><a href="/scorecards">Scorecards</a> / ${s.id ? `<a href="/scorecard?id=${s.id}">${esc(d.name)}</a> / edit` : 'new'}</div>
  <h1>${esc(title)}</h1>${errors}${notice}
  <form method="post" action="/scorecard/save" id="sc-form" class="sc-edit" novalidate>
    <div>
      ${s.id ? `<input type="hidden" name="id" value="${s.id}">` : ''}${d.template ? `<input type="hidden" name="template" value="${esc(d.template)}">` : ''}
      <fieldset><legend>What is scored</legend>
        <label class="f" style="margin-bottom:14px">Name<input type="text" name="name" value="${esc(d.name)}" maxlength="60" required placeholder="Dungeon DPS"></label>
        <div class="sc-scopes">${scopes}</div>
        <div class="sc-row">
          <label class="f">Who<select name="subjects">${subjects}</select></label>
          <label class="f">Grade each<select name="grain">${grains}</select></label>
          <label class="f">Only in<input type="text" name="zones" value="${esc(d.zones.join(', '))}" placeholder="anywhere (or: Stratholme, Scholomance)"></label>
        </div>
        <noscript><div class="sc-note">Changed what is scored? <button class="sc-btn small" name="action" value="refresh">Update the choices</button></div></noscript>
        <button class="sc-btn small sc-refresh" name="action" value="refresh" hidden>Update the choices</button>
      </fieldset>
      <fieldset class="sc-inputs"><legend>Addon data (optional)</legend>
        <div class="sub" style="margin-bottom:10px">Numbers your addons record (tracked values and saved queries). Each is read over the ${esc(GRAIN_WORDS[d.grain].one)}: its latest value, its change, its lowest and highest.</div>
        ${inputs}${series.length ? `<button class="sc-btn small" name="action" value="addInput">+ Add data</button>` : '<div class="sub">No addon numbers are recorded yet. Track one on an addon page first.</div>'}
      </fieldset>
      <fieldset><legend>Tiers, best first</legend>${tiersHtml}${roleButtons}${FIELD_HELP}</fieldset>
    </div>
    <aside class="sc-aside">
      <div class="sc-panel"><div class="sc-label" style="margin-bottom:8px">Preview</div><div id="sc-preview" aria-live="polite">${previewHtml(d, s.preview)}</div>
        <div class="sc-actions" style="margin-top:12px"><button class="sc-btn small" name="action" value="preview">Preview</button><button class="sc-btn small" name="action" value="suggest">Suggest thresholds</button></div></div>
      ${suggestions}
      <button class="sc-btn primary" name="action" value="save" style="width:100%">Save and re-grade history</button>
      <div class="sc-note">Saving grades every past ${esc(GRAIN_WORDS[d.grain].one)} again under these rules.</div>
    </aside>
  </form>`;
  return page(title, body, { active: 'scorecards', ctx, styles: STYLES, scripts: ['/assets/scorecard.js'] });
}

export function renderDeleteConfirm(ctx: Ctx, card: Scorecard): string {
  return page(
    `Delete ${card.name}`,
    `<div class="sc-crumb"><a href="/scorecards">Scorecards</a> / <a href="/scorecard?id=${card.id}">${esc(card.name)}</a></div>
     <h1>Delete ${esc(card.name)}?</h1><div class="sub">Its grades go with it. Your sessions, runs and addon data are not touched.</div>
     <form method="post" action="/scorecard/delete" class="sc-actions" style="margin-top:16px"><input type="hidden" name="id" value="${card.id}">
       <button class="sc-btn primary danger">Delete scorecard</button><a class="sc-btn" href="/scorecard?id=${card.id}">Keep it</a></form>`,
    { active: 'scorecards', ctx, styles: STYLES },
  );
}

/** The dashboard card for a scorecard: medal, status and the recent strip. */
export function scorecardCardHtml(ctx: Ctx, id: number): string | null {
  const card = scorecards(ctx.store).find((c) => c.id === id);
  if (!card) return null;
  const all = results(ctx.store, card, { limit: 400 });
  const subject = all[0]?.subject;
  const rows = subject ? all.filter((r) => r.subject === subject) : [];
  const last = rows[0] ?? null;
  return `<a href="/scorecard?id=${card.id}" style="display:flex;flex-direction:column;gap:10px;color:inherit;text-decoration:none">
    <div style="display:flex;gap:12px;align-items:center">${medal(last ? nameOf(card, last) : '–', palOf(card, last))}
    <div style="min-width:0"><div style="font-size:13px">${statusLine(card, rows)}</div><div class="sub">${esc(last?.subjectName ?? '')}${last ? ` · ${esc(ago(last.tsMs))}` : ''}</div></div></div>
    ${rows.length ? strip(card, rows, 12) : ''}</a>`;
}
