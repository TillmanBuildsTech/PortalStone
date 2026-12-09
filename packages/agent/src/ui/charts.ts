/**
 * Charts, as strings.
 *
 * The UI has no build step and no JavaScript, so a chart here is inline SVG built from numbers —
 * which means the geometry is testable and nothing can fail at runtime on the client. Two shapes
 * cover everything the app needs:
 *
 *   columnChart    one bar per session, over time        (the headline trend)
 *   timelineChart  one row per zone visit, positioned in the session's wall clock (the drill map)
 *
 * Colour is semantic: damage and healing keep the same two colours everywhere, and zone kinds keep
 * theirs, so a bar reads the same on every page it appears on.
 */
import { compact, esc, share } from './format';

const COLORS: Record<string, string> = {
  damage: '#6ea8fe',
  healing: '#56d364',
  dungeon: '#6ea8fe',
  raid: '#bc8cff',
  battleground: '#ffa657',
  city: '#5b6675',
  zone: '#48525f',
};

export function colorFor(kind: string | undefined): string {
  return (kind && COLORS[kind]) || '#6ea8fe';
}

export interface ColumnDatum {
  label: string;
  value: number;
  /** paints the bar: 'damage', 'healing', or a zone kind */
  kind?: string;
  href?: string;
  /** native tooltip; without it the label and value are shown */
  title?: string;
}

export interface ColumnOptions {
  caption?: string;
  width?: number;
  height?: number;
  /** unit suffix for tooltips, e.g. " dmg" */
  unit?: string;
}

/**
 * Vertical bars, oldest left. Labels thin out rather than overlap, so a hundred sessions still
 * render legibly; the value labels only appear when they fit.
 */
export function columnChart(data: ColumnDatum[], opts: ColumnOptions = {}): string {
  if (data.length === 0) return '<div class="empty">Nothing to chart yet.</div>';
  const W = opts.width ?? 960;
  const H = opts.height ?? 190;
  const tiny = W < 340;
  const small = W < 470;
  const top = tiny ? 14 : 18;
  const right = 6;
  const bottom = H < 110 ? 18 : 22;
  const left = tiny ? 36 : small ? 44 : 52;
  const plotW = W - left - right;
  const plotH = H - top - bottom;
  const max = Math.max(...data.map((d) => d.value), 1);
  const slot = plotW / data.length;
  const barW = Math.max(Math.min(slot * 0.72, 44), 1.5);
  const showValues = data.length <= (tiny ? 4 : small ? 6 : 10) && barW >= 12;
  // Labels thin out to fit the width available, rather than a fixed count that overlaps on a
  // narrow card and wastes room on a wide one.
  const labelWidth = tiny ? 34 : small ? 44 : 54;
  const labelEvery = Math.max(1, Math.ceil(data.length / Math.max(2, Math.floor(plotW / labelWidth))));

  const grid = [1, 0.5].map((f) => {
    const y = top + plotH - plotH * f;
    return `<line x1="${left}" y1="${y.toFixed(1)}" x2="${W - right}" y2="${y.toFixed(1)}" class="grid"/>
      <text x="${left - 8}" y="${(y + 3.5).toFixed(1)}" class="axis-label" text-anchor="end">${esc(compact(max * f))}</text>`;
  });

  const bars = data
    .map((d, i) => {
      const h = Math.max((d.value / max) * plotH, d.value > 0 ? 2 : 0);
      const x = left + i * slot + (slot - barW) / 2;
      const y = top + plotH - h;
      const tip = d.title ?? `${d.label}: ${compact(d.value)}${opts.unit ?? ''}`;
      const fill = colorFor(d.kind);
      const bar = `<rect x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${barW.toFixed(1)}" height="${h.toFixed(1)}"
        rx="${Math.min(2, barW / 2).toFixed(1)}" fill="${fill}" opacity="0.92"><title>${esc(tip)}</title></rect>`;
      const hover = `<rect x="${(left + i * slot).toFixed(1)}" y="${top}" width="${slot.toFixed(1)}" height="${plotH}"
        fill="transparent"><title>${esc(tip)}</title></rect>`;
      const label =
        i % labelEvery === 0
          ? `<text x="${(left + i * slot + slot / 2).toFixed(1)}" y="${H - 6}" class="axis-label" text-anchor="middle">${esc(d.label)}</text>`
          : '';
      const value =
        showValues && d.value > 0
          ? `<text x="${(x + barW / 2).toFixed(1)}" y="${(y - 5).toFixed(1)}" class="bar-label" text-anchor="middle">${esc(compact(d.value))}</text>`
          : '';
      const group = `${hover}${bar}${value}${label}`;
      return d.href ? `<a href="${esc(d.href)}">${group}</a>` : `<g>${group}</g>`;
    })
    .join('');

  return `<div class="chart" data-end><svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(opts.caption ?? 'chart')}">
    <title>${esc(opts.caption ?? 'chart')}</title>${grid.join('')}
    <line x1="${left}" y1="${top + plotH}" x2="${W - right}" y2="${top + plotH}" class="baseline"/>
    ${bars}</svg></div>`;
}

export interface TimelineDatum {
  label: string;
  start: number;
  end: number;
  kind?: string;
  href?: string;
  title?: string;
}

export interface TimelineOptions {
  from: number;
  to: number;
  /** log timezone, so the axis reads like the clock in game */
  offsetMin?: number;
  width?: number;
  caption?: string;
}

const TICK_STEPS_MIN = [5, 10, 15, 20, 30, 60, 120, 180, 240, 360, 720];

/**
 * A session as it actually happened: one row per zone visit, positioned and sized by the clock.
 * This is the chart that answers "where did the evening go", and each bar links to that run.
 */
export function timelineChart(items: TimelineDatum[], opts: TimelineOptions): string {
  if (items.length === 0) return '<div class="empty">No activity recorded in this session.</div>';
  const W = opts.width ?? 960;
  const rowH = 24;
  const labelW = Math.min(210, Math.max(120, Math.round(W * 0.22)));
  const top = 22;
  const bottom = 6;
  const right = 8;
  const H = top + items.length * rowH + bottom;
  const plotW = W - labelW - right;
  const from = opts.from;
  const to = Math.max(opts.to, from + 1);
  const span = to - from;
  const pos = (ms: number): number => Math.min(Math.max(share(ms - from, span), 0), 1);

  // Ticks: the smallest step that keeps the axis under eight labels.
  const spanMin = span / 60_000;
  const stepMin = TICK_STEPS_MIN.find((s) => spanMin / s <= 7) ?? TICK_STEPS_MIN[TICK_STEPS_MIN.length - 1]!;
  const stepMs = stepMin * 60_000;
  const firstTick = Math.ceil(from / stepMs) * stepMs;
  const ticks: string[] = [];
  for (let t = firstTick; t <= to; t += stepMs) {
    const x = labelW + pos(t) * plotW;
    const d = new Date(t + (opts.offsetMin ?? 0) * 60_000);
    const hh = String(d.getUTCHours()).padStart(2, '0');
    const mm = String(d.getUTCMinutes()).padStart(2, '0');
    ticks.push(
      `<line x1="${x.toFixed(1)}" y1="${top - 4}" x2="${x.toFixed(1)}" y2="${H - bottom}" class="grid"/>
       <text x="${x.toFixed(1)}" y="${top - 8}" class="axis-label" text-anchor="middle">${hh}:${mm}</text>`,
    );
  }

  const rows = items
    .map((it, i) => {
      const y = top + i * rowH;
      const x0 = labelW + pos(it.start) * plotW;
      const x1 = labelW + pos(it.end) * plotW;
      const w = Math.max(x1 - x0, 2.5);
      const tip = it.title ?? `${it.label} · ${compact(Math.max(it.end - it.start, 0) / 1000)}s`;
      const bar = `<rect x="${x0.toFixed(1)}" y="${(y + 5).toFixed(1)}" width="${w.toFixed(1)}" height="${rowH - 10}"
        rx="2.5" fill="${colorFor(it.kind)}" opacity="0.9"><title>${esc(tip)}</title></rect>`;
      const label = `<text x="0" y="${(y + rowH / 2 + 3.5).toFixed(1)}" class="row-label">${esc(truncate(it.label, 26))}</text>`;
      const group = `${label}${bar}`;
      return it.href ? `<a href="${esc(it.href)}">${group}</a>` : `<g>${group}</g>`;
    })
    .join('');

  return `<div class="chart-scroll"><svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(
    opts.caption ?? 'session timeline',
  )}" style="min-width:${Math.min(W, 620)}px">
    <title>${esc(opts.caption ?? 'session timeline')}</title>${ticks.join('')}${rows}</svg></div>`;
}

/**
 * One value plotted against its own history: every other run of the same zone is a small dot, this
 * run is the highlighted one. Cheaper to read than a table of rates, and it shows the spread.
 */
export function distribution(
  values: { value: number; title?: string }[],
  opts: { current?: number; format?: (n: number) => string } = {},
): string {
  const finite = values.map((v) => v.value).filter((v) => Number.isFinite(v) && v > 0);
  if (finite.length === 0) return '';
  const max = Math.max(...finite) * 1.04;
  const fmt = opts.format ?? ((n: number) => compact(n));
  const dots = values
    .map((v, i) => {
      const isCurrent = i === (opts.current ?? -1);
      const left = Math.min(share(v.value, max) * 100, 100);
      const tip = v.title ?? fmt(v.value);
      return `<b class="dot${isCurrent ? ' you' : ''}" style="left:${left.toFixed(2)}%" title="${esc(tip)}"></b>`;
    })
    .join('');
  return `<div class="dist"><span class="dist-track"></span>${dots}</div>`;
}

/** Share-of-total bar for a table cell. */
export function meter(fraction: number, kind = 'damage'): string {
  const w = Math.min(Math.max(fraction, 0), 1) * 100;
  return `<span class="meter"><i style="width:${w.toFixed(1)}%;background:${colorFor(kind)}"></i></span>`;
}

export interface LineOptions {
  width?: number;
  height?: number;
  caption?: string;
  /** tooltip formatting, e.g. copper to gold */
  format?: (n: number) => string;
  /** axis label formatting; defaults to `format` but usually wants to be shorter */
  formatAxis?: (n: number) => string;
  /** log timezone for the x labels */
  offsetMin?: number;
  color?: string;
}

/**
 * A tracked property over time.
 *
 * One point per SavedVariables flush, so the line only moves when the game wrote the file. Zero
 * points is an empty state, one point is a value with no trend yet (drawn as a dot, not a flat
 * line that implies history it does not have).
 */
export function lineChart(points: { t: number; value: number }[], opts: LineOptions = {}): string {
  if (points.length === 0) return '<div class="empty">No samples yet. Log out or /reload in game to write the addon\'s SavedVariables.</div>';
  const W = opts.width ?? 960;
  const H = opts.height ?? 170;
  const tiny = W < 340;
  const small = W < 470;
  const top = 12;
  const right = tiny ? 8 : 14;
  const bottom = H < 110 ? 18 : 22;
  const left = tiny ? 44 : small ? 58 : 74;
  const plotW = W - left - right;
  const plotH = H - top - bottom;
  const fmt = opts.format ?? ((n: number) => compact(n));
  const axisFmt = opts.formatAxis ?? fmt;
  const color = opts.color ?? '#56d364';

  const values = points.map((p) => p.value);
  let min = Math.min(...values);
  let max = Math.max(...values);
  if (min === max) {
    const pad = Math.abs(min || 1) * 0.1;
    min -= pad;
    max += pad;
  }
  const span = max - min;
  const t0 = points[0]!.t;
  const t1 = points[points.length - 1]!.t;
  const spanT = Math.max(t1 - t0, 1);
  const x = (t: number): number => left + (points.length === 1 ? plotW / 2 : ((t - t0) / spanT) * plotW);
  const y = (v: number): number => top + plotH - ((v - min) / span) * plotH;

  const grid = (plotH < 60 ? [0, 1] : [0, 0.5, 1]).map((f) => {
    const v = min + span * f;
    const gy = y(v);
    return `<line x1="${left}" y1="${gy.toFixed(1)}" x2="${W - right}" y2="${gy.toFixed(1)}" class="grid"/>
      <text x="${left - 8}" y="${(gy + 3.5).toFixed(1)}" class="axis-label" text-anchor="end">${esc(axisFmt(v))}</text>`;
  });

  const line = points
    .map((p, i) => `${i === 0 ? 'M' : 'L'}${x(p.t).toFixed(1)},${y(p.value).toFixed(1)}`)
    .join(' ');
  const area = `${line} L${x(t1).toFixed(1)},${(top + plotH).toFixed(1)} L${x(t0).toFixed(1)},${(top + plotH).toFixed(1)} Z`;
  const dots = points
    .map(
      (p) =>
        `<circle cx="${x(p.t).toFixed(1)}" cy="${y(p.value).toFixed(1)}" r="${
          points.length > 60 ? 1.4 : tiny ? 2.2 : 2.6
        }"
          fill="${color}"><title>${esc(fmt(p.value))}</title></circle>`,
    )
    .join('');

  const dateLabel = (t: number): string => {
    const d = new Date(t + (opts.offsetMin ?? 0) * 60_000);
    return `${d.getUTCMonth() + 1}/${d.getUTCDate()} ${String(d.getUTCHours()).padStart(2, '0')}:${String(
      d.getUTCMinutes(),
    ).padStart(2, '0')}`;
  };
  const xLabels = `<text x="${left}" y="${H - 6}" class="axis-label">${esc(dateLabel(t0))}</text>
    ${points.length > 1 ? `<text x="${W - right}" y="${H - 6}" class="axis-label" text-anchor="end">${esc(dateLabel(t1))}</text>` : ''}`;

  return `<div class="chart" data-end><svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(opts.caption ?? 'tracked value over time')}">
    <title>${esc(opts.caption ?? 'tracked value over time')}</title>
    ${grid.join('')}
    <path d="${area}" fill="${color}" opacity="0.08"/>
    <path d="${line}" fill="none" stroke="${color}" stroke-width="1.8" stroke-linejoin="round"/>
    ${dots}${xLabels}</svg></div>`;
}

export interface PieDatum {
  label: string;
  value: number;
  /** 'damage', 'healing' or a zone kind: keeps a slice the same colour it has elsewhere */
  kind?: string;
  title?: string;
}

export interface PieOptions {
  caption?: string;
  width?: number;
  height?: number;
  /** tooltip and centre-label formatting */
  format?: (n: number) => string;
  /** slices beyond this collapse into one "N more" slice; a pie with 20 wedges says nothing */
  maxSlices?: number;
}

const PIE_COLORS = ['#6ea8fe', '#56d364', '#ffa657', '#bc8cff', '#ffd166', '#ff7b72', '#5b9aa9', '#c9d1d9'];

/**
 * Share of a whole, as a donut with its legend beside it.
 *
 * Zero and negative values are dropped rather than drawn: a negative slice cannot be a share, and
 * a zero-width wedge is just noise in the legend. What remains is sorted largest first, so the
 * reader's eye lands on what dominated before the tail.
 */
export function pieChart(data: PieDatum[], opts: PieOptions = {}): string {
  const positive = data
    .filter((d) => Number.isFinite(d.value) && d.value > 0)
    .sort((a, b) => b.value - a.value);
  if (positive.length === 0) return '<div class="empty">Nothing to chart yet.</div>';

  const W = opts.width ?? 640;
  const H = opts.height ?? 220;
  // Wide-but-short cards put the key beside the donut; narrow or tall cards put it below, in one
  // or two columns. A fixed side legend is what produced horizontal scrolling on a small card.
  const side = W >= 430 && W >= H * 1.25;
  const maxSlices = Math.max(2, opts.maxSlices ?? (side ? (W < 520 ? 5 : 7) : W >= 380 ? 6 : 4));
  let slices: PieDatum[];
  if (positive.length > maxSlices) {
    const head = positive.slice(0, maxSlices - 1);
    const tail = positive.slice(maxSlices - 1);
    slices = [
      ...head,
      {
        label: `${tail.length} more`,
        value: tail.reduce((sum, d) => sum + d.value, 0),
        title: tail.map((d) => d.label).join(', '),
      },
    ];
  } else {
    slices = positive;
  }

  const total = slices.reduce((sum, d) => sum + d.value, 0);
  const fmt = opts.format ?? ((n: number) => compact(n));
  const fs = W < 340 ? 9 : W < 520 ? 10 : 10.5;
  const fsStyle = ` style="font-size:${fs}px"`;
  const sliceColor = (d: PieDatum, i: number): string => (d.kind ? colorFor(d.kind) : PIE_COLORS[i % PIE_COLORS.length]!);

  let cx: number;
  let cy: number;
  let R: number;
  let innerR: number;
  let legend: string[];

  if (side) {
    const legendW = Math.min(Math.round(W * 0.5), 320);
    const plotW = W - legendW;
    R = Math.max(Math.min(plotW, H) / 2 - 8, 8);
    innerR = R * 0.58;
    cx = plotW / 2;
    cy = H / 2;
    const rowH = Math.min(26, (H - 12) / slices.length);
    const top = (H - rowH * slices.length) / 2;
    const labelChars = Math.max(6, Math.floor((legendW - 110) / (fs * 0.62)));
    legend = slices.map((d, i) => {
      const y = top + i * rowH + rowH / 2;
      const pct = `${((d.value / total) * 100).toFixed(1)}%`;
      return `<rect x="${plotW + 6}" y="${(y - 4).toFixed(1)}" width="8" height="8" rx="2" fill="${sliceColor(d, i)}"/>
        <text x="${plotW + 20}" y="${(y + fs * 0.35).toFixed(1)}" class="pie-label"${fsStyle}>${esc(truncate(d.label, labelChars))}</text>
        <text x="${W - 8}" y="${(y + fs * 0.35).toFixed(1)}" class="pie-value" text-anchor="end"${fsStyle}>${esc(fmt(d.value))} · ${pct}</text>`;
    });
  } else {
    const cols = W >= 380 && slices.length > 2 ? 2 : 1;
    const rows = Math.ceil(slices.length / cols);
    const rowH = Math.max(13, Math.min(18, (H * 0.42) / rows));
    const legendH = rowH * rows;
    const donutH = Math.max(H - legendH - 2, 24);
    R = Math.max(Math.min(W / 2 - 8, donutH / 2 - 2), 8);
    innerR = R * 0.58;
    cx = W / 2;
    cy = donutH / 2;
    const colW = W / cols;
    const labelChars = Math.max(4, Math.floor((colW - 58) / (fs * 0.6)));
    legend = slices.map((d, i) => {
      const col = i % cols;
      const row = Math.floor(i / cols);
      const x = col * colW + 2;
      const y = donutH + row * rowH + rowH / 2;
      const pct = `${((d.value / total) * 100).toFixed(0)}%`;
      return `<rect x="${x.toFixed(1)}" y="${(y - 3.5).toFixed(1)}" width="7" height="7" rx="2" fill="${sliceColor(d, i)}"/>
        <text x="${(x + 11).toFixed(1)}" y="${(y + fs * 0.33).toFixed(1)}" class="pie-label"${fsStyle}>${esc(truncate(d.label, labelChars))}</text>
        <text x="${(x + colW - 4).toFixed(1)}" y="${(y + fs * 0.33).toFixed(1)}" class="pie-value" text-anchor="end"${fsStyle}>${pct}</text>`;
    });
  }

  const wedges: string[] = [];
  let angle = -Math.PI / 2;
  slices.forEach((d, i) => {
    const share = d.value / total;
    const tip = d.title ?? `${d.label}: ${fmt(d.value)} (${(share * 100).toFixed(1)}%)`;
    const color = sliceColor(d, i);
    if (slices.length === 1) {
      // One value is 100% of itself: a ring, because an arc from a point back to itself is zero.
      wedges.push(
        `<circle class="slice" cx="${cx.toFixed(1)}" cy="${cy.toFixed(1)}" r="${((R + innerR) / 2).toFixed(1)}"
          fill="none" stroke="${color}" stroke-width="${(R - innerR).toFixed(1)}"><title>${esc(tip)}</title></circle>`,
      );
    } else {
      wedges.push(
        `<path class="slice" d="${donutPath(cx, cy, innerR, R, angle, angle + share * Math.PI * 2)}" fill="${color}"
          opacity="0.92"><title>${esc(tip)}</title></path>`,
      );
    }
    angle += share * Math.PI * 2;
  });

  // The hole only carries a label when it has room for one: a long copper string in a small
  // donut would spill over the ring.
  const centerText = fmt(total);
  const centerFits = R >= 26 && centerText.length * (fs + 4) * 0.55 < innerR * 1.6;
  const center = centerFits
    ? `<text x="${cx.toFixed(1)}" y="${(cy + fs * 0.2).toFixed(1)}" class="pie-total" text-anchor="middle" style="font-size:${(
        fs + 4
      ).toFixed(1)}px">${esc(centerText)}</text>
        <text x="${cx.toFixed(1)}" y="${(cy + fs + 5).toFixed(1)}" class="pie-caption" text-anchor="middle"${fsStyle}>total</text>`
    : '';

  return `<div class="chart pie"><svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(opts.caption ?? 'pie chart')}">
    <title>${esc(opts.caption ?? 'pie chart')}</title>
    ${wedges.join('')}${center}${legend.join('')}</svg></div>`;
}

/** A donut wedge: outer arc clockwise, inner arc back, so the hole stays empty. */
function donutPath(cx: number, cy: number, r0: number, r1: number, a0: number, a1: number): string {
  const large = a1 - a0 > Math.PI ? 1 : 0;
  const at = (r: number, a: number): [number, number] => [cx + r * Math.cos(a), cy + r * Math.sin(a)];
  const [x0, y0] = at(r1, a0);
  const [x1, y1] = at(r1, a1);
  const [x2, y2] = at(r0, a1);
  const [x3, y3] = at(r0, a0);
  return `M${x0.toFixed(2)},${y0.toFixed(2)} A${r1.toFixed(2)},${r1.toFixed(2)} 0 ${large} 1 ${x1.toFixed(2)},${y1.toFixed(2)} L${x2.toFixed(2)},${y2.toFixed(2)} A${r0.toFixed(2)},${r0.toFixed(2)} 0 ${large} 0 ${x3.toFixed(2)},${y3.toFixed(2)} Z`;
}

function truncate(s: string, n: number): string {
  return s.length > n ? `${s.slice(0, n - 1)}…` : s;
}

export interface MultiLine {
  label: string;
  color: string;
  points: { t: number; value: number }[];
  format: (n: number) => string;
  formatAxis: (n: number) => string;
  /** 0 = left axis, 1 = right axis (only when exactly two units differ) */
  axis: 0 | 1;
}

/**
 * Several series over one shared time axis. Series on axis 1 get their own scale on the right, so
 * gold and a level can share a card without one flattening the other. The legend carries each
 * series' latest value in its own unit.
 */
export function multiLineChart(lines: MultiLine[], opts: { width?: number; height?: number; caption?: string } = {}): string {
  const drawn = lines.filter((l) => l.points.length > 0);
  if (drawn.length === 0) return '<div class="empty">Nothing recorded for these series yet.</div>';
  const W = opts.width ?? 960;
  const H = opts.height ?? 170;
  const tiny = W < 340;
  const dual = drawn.some((l) => l.axis === 1);
  const top = 12;
  const bottom = H < 110 ? 18 : 22;
  const left = tiny ? 44 : 70;
  const right = dual ? (tiny ? 44 : 70) : 14;
  const plotW = W - left - right;
  const plotH = H - top - bottom;
  const all = drawn.flatMap((l) => l.points);
  const t0 = Math.min(...all.map((p) => p.t));
  const t1 = Math.max(...all.map((p) => p.t));
  const spanT = Math.max(t1 - t0, 1);
  const x = (t: number): number => left + (t1 === t0 ? plotW / 2 : ((t - t0) / spanT) * plotW);
  const scale = (axis: 0 | 1) => {
    const vals = drawn.filter((l) => l.axis === axis).flatMap((l) => l.points.map((p) => p.value));
    let min = Math.min(...vals);
    let max = Math.max(...vals);
    if (!Number.isFinite(min)) return null;
    if (min === max) {
      const pad = Math.abs(min || 1) * 0.1;
      min -= pad;
      max += pad;
    }
    return { min, max, y: (v: number) => top + plotH - ((v - min) / (max - min)) * plotH };
  };
  const scales = [scale(0), scale(1)] as const;
  const axisOf = (axis: 0 | 1) => drawn.find((l) => l.axis === axis);
  const grid = (plotH < 60 ? [0, 1] : [0, 0.5, 1])
    .map((f) => {
      const gy = top + plotH - plotH * f;
      const l0 = scales[0] && axisOf(0);
      const l1 = scales[1] && axisOf(1);
      return `<line x1="${left}" y1="${gy.toFixed(1)}" x2="${W - right}" y2="${gy.toFixed(1)}" class="grid"/>${
        l0 ? `<text x="${left - 8}" y="${(gy + 3.5).toFixed(1)}" class="axis-label" text-anchor="end">${esc(l0.formatAxis(scales[0]!.min + (scales[0]!.max - scales[0]!.min) * f))}</text>` : ''
      }${l1 ? `<text x="${W - right + 8}" y="${(gy + 3.5).toFixed(1)}" class="axis-label">${esc(l1.formatAxis(scales[1]!.min + (scales[1]!.max - scales[1]!.min) * f))}</text>` : ''}`;
    })
    .join('');
  const paths = drawn
    .map((l) => {
      const y = (scales[l.axis] ?? scales[0])!.y;
      const pts = [...l.points].sort((a, b) => a.t - b.t);
      const d = pts.map((p, i) => `${i === 0 ? 'M' : 'L'}${x(p.t).toFixed(1)},${y(p.value).toFixed(1)}`).join(' ');
      const dots = pts
        .map((p) => `<circle cx="${x(p.t).toFixed(1)}" cy="${y(p.value).toFixed(1)}" r="${pts.length > 60 ? 1.4 : 2.4}" fill="${l.color}"><title>${esc(`${l.label}: ${l.format(p.value)}`)}</title></circle>`)
        .join('');
      return `<path d="${d}" fill="none" stroke="${l.color}" stroke-width="1.8" stroke-linejoin="round"${l.axis === 1 ? ' stroke-dasharray="5 3"' : ''}/>${dots}`;
    })
    .join('');
  const dateLabel = (t: number): string => {
    const d = new Date(t);
    return `${d.getUTCMonth() + 1}/${d.getUTCDate()} ${String(d.getUTCHours()).padStart(2, '0')}:${String(d.getUTCMinutes()).padStart(2, '0')}`;
  };
  const xLabels = `<text x="${left}" y="${H - 6}" class="axis-label">${esc(dateLabel(t0))}</text>${
    t1 > t0 ? `<text x="${W - right}" y="${H - 6}" class="axis-label" text-anchor="end">${esc(dateLabel(t1))}</text>` : ''
  }`;
  return `<div class="chart" data-end><svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(opts.caption ?? 'series compared')}">
    <title>${esc(opts.caption ?? 'series compared')}</title>${grid}${paths}${xLabels}</svg></div>${seriesLegend(lines)}`;
}

/** The legend under a compare chart: colour, name, latest value in its own unit. */
export function seriesLegend(lines: { label: string; color: string; points: { t: number; value: number }[]; format: (n: number) => string; axis?: 0 | 1 }[]): string {
  return `<ul class="series-legend">${lines
    .map((l) => {
      const last = [...l.points].sort((a, b) => a.t - b.t).at(-1);
      return `<li><i style="background:${l.color}"></i><span class="n">${esc(l.label)}${l.axis === 1 ? ' <span class="sub">(right axis)</span>' : ''}</span><span class="v">${
        last ? esc(l.format(last.value)) : '—'
      }</span></li>`;
    })
    .join('')}</ul>`;
}

export interface GroupedBar {
  /** the group, usually a character */
  group: string;
  bars: { label: string; color: string; value: number; /** 0..1 height when units differ */ scaled?: number; title: string }[];
}

/**
 * Bars side by side per group (a character), one colour per series. When the series' units differ
 * each is drawn against its own maximum, and the tooltip carries the real value.
 */
export function groupedColumnChart(groups: GroupedBar[], opts: { width?: number; height?: number; caption?: string } = {}): string {
  if (groups.length === 0) return '<div class="empty">Nothing recorded for these series yet.</div>';
  const W = opts.width ?? 960;
  const H = opts.height ?? 190;
  const top = 14;
  const bottom = 22;
  const left = 10;
  const right = 6;
  const plotW = W - left - right;
  const plotH = H - top - bottom;
  const slot = plotW / groups.length;
  const per = Math.max(...groups.map((g) => g.bars.length), 1);
  const barW = Math.max(Math.min((slot * 0.8) / per, 36), 2);
  const max = Math.max(...groups.flatMap((g) => g.bars.map((b) => b.value)), 1);
  const out = groups
    .map((g, gi) => {
      const x0 = left + gi * slot + (slot - barW * g.bars.length) / 2;
      const bars = g.bars
        .map((b, bi) => {
          const f = b.scaled ?? b.value / max;
          const h = Math.max(f * plotH, b.value > 0 ? 2 : 0);
          const x = x0 + bi * barW;
          return `<rect x="${x.toFixed(1)}" y="${(top + plotH - h).toFixed(1)}" width="${(barW - 1).toFixed(1)}" height="${h.toFixed(1)}" rx="1.5" fill="${b.color}" opacity="0.92"><title>${esc(b.title)}</title></rect>`;
        })
        .join('');
      const label = `<text x="${(left + gi * slot + slot / 2).toFixed(1)}" y="${H - 6}" class="axis-label" text-anchor="middle">${esc(g.group.length > 16 ? `${g.group.slice(0, 15)}…` : g.group)}</text>`;
      return `<g>${bars}${label}</g>`;
    })
    .join('');
  return `<div class="chart" data-end><svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(opts.caption ?? 'series compared')}">
    <title>${esc(opts.caption ?? 'series compared')}</title>
    <line x1="${left}" y1="${top + plotH}" x2="${W - right}" y2="${top + plotH}" class="baseline"/>${out}</svg></div>`;
}
