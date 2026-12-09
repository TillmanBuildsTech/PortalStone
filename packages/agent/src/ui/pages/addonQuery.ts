/**
 * The Query tab of the advanced view: write a JSONata expression against one addon's data, see the
 * result and how it would look, and save it so it is recorded at every flush like a tracked value.
 *
 * Works without JavaScript (the form posts to /addon/query/run and the page comes back with the
 * result). `assets/addons.js` upgrades it: highlighting, run-as-you-type through /api/query/run,
 * and inserting fields from the side list.
 */
import { readAddon, type AddonFile } from '../../addons';
import { isTable } from '../../../../core/src/savedvars/lua';
import { jsonataField, queryPath } from '../../../../core/src/savedvars/json';
import type { EvalResponse } from '../../query/engine';
import { HELPER_DOCS } from '../../query/helpers';
import type { QueryKind } from '../../query/kind';
import type { AddonQueryRow, Store } from '../../store';
import { page } from '../shell';
import { esc, num, plural, when } from '../format';
import type { Ctx } from '../context';
import {
  TRACK_UNITS,
  VIEWS,
  cardData,
  columnsOf,
  labelledPair,
  queryShape,
  splitPoints,
  trackUnit,
  type CardView,
  type MetricDef,
} from '../dashboardData';
import { cardBody } from './dashboard';
import { advancedHead, resolveCopy } from './addonData';

const UNIT_LABELS: Record<string, string> = { plain: 'plain number', copper: 'money (copper)', seconds: 'time (seconds)', percent: 'percent' };
const JSON_PREVIEW_CHARS = 20_000;

export interface QueryFormValues {
  q: number | null;
  expression: string;
  accounts: 'combine' | 'newest';
  unit: string;
  display: string;
  name: string;
  record: boolean;
  surfaces: string[];
  dashboards: string[];
}

type Params = { get(name: string): string | null; getAll(name: string): string[] };

export function queryValuesFrom(p: Params): QueryFormValues {
  const q = Number(p.get('q') ?? p.get('id'));
  return {
    q: Number.isInteger(q) && q > 0 ? q : null,
    expression: (p.get('expression') ?? '').slice(0, 16 * 1024),
    accounts: p.get('accounts') === 'newest' ? 'newest' : 'combine',
    unit: trackUnit(p.get('unit')),
    display: (p.get('display') ?? '').trim(),
    name: (p.get('name') ?? '').trim().slice(0, 80),
    // the form sends a hidden 0 before the checkbox's 1, so a cleared box still says so
    record: p.getAll('record').length ? p.getAll('record').includes('1') : true,
    surfaces: p.getAll('surfaces').filter((s) => s === 'addon' || s === 'tracked'),
    dashboards: p.getAll('dashboard'),
  };
}

/** A JSON body as Params, for the run endpoint. */
export function paramsFromJson(body: Record<string, unknown>): Params {
  return {
    get: (k) => (body[k] === undefined || body[k] === null ? null : String(body[k])),
    getAll: (k) => (Array.isArray(body[k]) ? (body[k] as unknown[]).map(String) : body[k] === undefined ? [] : [String(body[k])]),
  };
}

/** The displays a result can honestly take. */
export function viewsForKind(kind: QueryKind, result: unknown): CardView[] {
  if (kind === 'number') return ['stat', 'line', 'bar', 'table'];
  if (kind === 'breakdown') return ['bar', 'pie', 'table', 'stat'];
  if (kind === 'text') return ['text'];
  return Array.isArray(result) && labelledPair(result as Record<string, unknown>[]) ? ['table', 'bar', 'pie'] : ['table'];
}

export function pickView(kind: QueryKind, result: unknown, wanted: string): CardView {
  const views = viewsForKind(kind, result);
  return (views as string[]).includes(wanted) ? (wanted as CardView) : views[0]!;
}

export function statusHtml(res: EvalResponse): string {
  if (!res.ok) return '<span class="pill warn">error</span> see below';
  const parts = [
    `<span class="pill">${esc(res.kind)}</span>`,
    `${num(res.elapsedMs)} ms`,
    res.accounts.length > 1 ? `${plural(res.accounts.length, 'account')} combined` : res.accounts[0] ? `account ${esc(res.accounts[0])}` : '',
    res.truncated ? '<span class="pill warn">result cut short</span>' : '',
  ];
  return parts.filter(Boolean).join(' · ');
}

export function resultHtml(res: EvalResponse): string {
  if (!res.ok) {
    const where = res.error.line ? ` (line ${res.error.line}, column ${res.error.column})` : '';
    return `<div class="notice warn">${esc(res.error.message)}${res.error.position !== undefined && !res.error.message.startsWith('Line') ? esc(where) : ''}</div>`;
  }
  let json = JSON.stringify(res.result, null, 2) ?? '';
  const cut = json.length > JSON_PREVIEW_CHARS;
  if (cut) json = json.slice(0, JSON_PREVIEW_CHARS);
  return `<pre class="json">${esc(json)}${cut ? '\n…' : ''}</pre>${cut ? '<div class="sub">showing the first 20,000 characters</div>' : ''}`;
}

export function viewsHtml(res: EvalResponse | null, display: string): string {
  if (!res || !res.ok) return '<span class="sub">Run the query to see how it can be shown.</span>';
  const chosen = pickView(res.kind, res.result, display);
  return viewsForKind(res.kind, res.result)
    .map((v) => {
      const label = VIEWS.find((x) => x.id === v)?.label ?? v;
      return `<label class="chip"><input type="radio" name="display" value="${v}"${v === chosen ? ' checked' : ''}> ${esc(label)}</label>`;
    })
    .join('');
}

/** How the result would look as a dashboard card. A saved number query shows its history too. */
export function previewHtml(store: Store, res: EvalResponse | null, v: QueryFormValues): string {
  if (!res || !res.ok) return '<div class="empty">The preview appears when the query runs.</div>';
  const unit = trackUnit(v.unit);
  const view = pickView(res.kind, res.result, v.display);
  const now = Date.now();
  const shape = queryShape(res.kind, res.result);
  const def: MetricDef = {
    id: 'preview',
    label: v.name || 'query',
    group: 'queries',
    shape,
    unit,
    stat: shape === 'split' ? 'total' : 'latest',
    description: '',
    points: (s) => {
      if (shape === 'time') {
        const history = v.q ? s.querySamples(v.q, null, 400).filter((x) => x.value !== null) : [];
        return [
          ...history.map((x) => ({ label: when(x.ts_ms), value: x.value!, ts: x.ts_ms })),
          { label: 'now', value: res.result as number, ts: now },
        ];
      }
      return shape === 'split' ? splitPoints(s, res.kind, res.result, unit, null) : [];
    },
  };
  if (shape === 'text') def.text = () => ({ value: res.result as string, ts: now });
  if (shape === 'rows') {
    def.rows = () => {
      const rows = res.result as Record<string, unknown>[];
      return { columns: columnsOf(rows), rows, ts: now };
    };
  }
  const data = cardData(store, def, 0, now, null);
  return `<section class="dash-card preview-card size-md">
    <div class="dash-hd"><span class="t">${esc(def.label)}</span><span class="pill view-pill">${esc(view)}</span></div>
    <div class="dash-body">${cardBody(data, view, 8, 3)}</div>
  </section>`;
}

/** Saved queries over this addon's file, any account. */
export function queriesFor(store: Store, file: AddonFile): AddonQueryRow[] {
  return store.queries().filter((q) => q.source_file.toLowerCase() === file.file.toLowerCase());
}

function fieldsHtml(file: AddonFile, base: string): string {
  const read = readAddon(file);
  const items: string[] = [];
  for (const g of read.globals.slice(0, 12)) {
    const top = jsonataField(g.name);
    items.push(`<li><a class="ins g" href="${esc(`${base}&insert=${encodeURIComponent(top)}`)}" data-insert="${esc(top)}">${esc(g.name)}</a></li>`);
    if (!isTable(g.value)) continue;
    // Two levels under each global (characters under `forever`, say), capped so a huge file stays short.
    for (const [k, child] of g.value.entries.slice(0, 30)) {
      const q = queryPath(g.name, g.value, [String(k)]);
      items.push(`<li class="sub-field"><a class="ins" href="${esc(`${base}&insert=${encodeURIComponent(q)}`)}" data-insert="${esc(q)}">${esc(q)}</a></li>`);
      if (!isTable(child) || child.entries.length > 40 || items.length > 120) continue;
      for (const [k2] of child.entries.slice(0, 40)) {
        const q2 = queryPath(g.name, g.value, [String(k), String(k2)]);
        items.push(`<li class="sub-field deep"><a class="ins" href="${esc(`${base}&insert=${encodeURIComponent(q2)}`)}" data-insert="${esc(q2)}">${esc(q2)}</a></li>`);
      }
    }
  }
  return items.length ? `<ul class="fields">${items.join('')}</ul>` : '<p class="sub">This file has no data yet.</p>';
}

export interface QueryPageOptions {
  values?: QueryFormValues;
  res?: EvalResponse | null;
  error?: string;
  saved?: boolean;
}

export function renderQuery(ctx: Ctx, url: URL, opts: QueryPageOptions = {}): string | null {
  const hit = resolveCopy(ctx, url);
  if (!hit) return null;
  const { file, copies } = hit;
  const read = readAddon(file);
  const qid = Number(url.searchParams.get('q'));
  const savedQuery = Number.isInteger(qid) && qid > 0 ? ctx.store.query(qid) : undefined;
  const insert = url.searchParams.get('insert');
  const v: QueryFormValues = opts.values ?? {
    q: savedQuery?.id ?? null,
    expression: savedQuery?.expression ?? insert ?? '',
    accounts: savedQuery?.accounts ?? 'combine',
    unit: savedQuery?.unit ?? 'plain',
    display: savedQuery?.display ?? '',
    name: savedQuery?.name ?? '',
    record: savedQuery ? savedQuery.record === 1 : true,
    surfaces: savedQuery ? (JSON.parse(savedQuery.surfaces) as string[]) : [],
    dashboards: [],
  };
  const res = opts.res ?? null;
  const acct = copies.length > 1 ? `&acct=${encodeURIComponent(file.account)}` : '';
  const base = `/addon?f=${file.id}&view=query${acct}`;
  const current = v.q ? ctx.store.query(v.q) : undefined;
  const mine = queriesFor(ctx.store, file);
  const dashboards = ctx.store.dashboards();

  const saved = mine.length
    ? `<ul class="saved-queries">${mine
        .map(
          (q) => `<li${q.id === v.q ? ' class="on"' : ''}><a href="${esc(`${base}&q=${q.id}`)}">${esc(q.name)}</a>
            <span class="pill">${esc(q.kind)}</span>${q.last_error ? ' <span class="pill warn" title="' + esc(q.last_error) + '">failing</span>' : ''}</li>`,
        )
        .join('')}</ul>`
    : '<p class="sub">None yet. Save a query and it is recorded every time the game saves this file.</p>';

  const helpers = `<ul class="fields">${HELPER_DOCS.map(
    (h) => `<li><a class="ins f" href="#" data-insert="${esc(h.name)}(" title="${esc(`${h.example} — ${h.what}`)}">${esc(h.signature)}</a></li>`,
  ).join('')}</ul>`;

  const body = `
    ${advancedHead(file, copies, read, 'query')}
    ${opts.saved ? '<div class="notice ok">Saved. It runs every time the game saves this file.</div>' : ''}
    ${opts.error ? `<div class="notice warn">${esc(opts.error)}</div>` : ''}
    ${current?.last_error && !res ? `<div class="notice warn">The last background run failed: ${esc(current.last_error)}</div>` : ''}
    <div class="query-layout">
      <aside class="qside">
        <h3>Saved queries</h3>
        ${saved}
        ${v.q ? `<p><a href="${esc(base)}">+ New query</a></p>` : ''}
        <h3>Fields</h3>
        <p class="sub">Click to insert at the cursor. The <a href="${esc(`/addon?f=${file.id}&view=data${acct}`)}">Data</a> tab shows everything, with a query link on every row.</p>
        ${fieldsHtml(file, base)}
        <h3>PortalStone functions</h3>
        ${helpers}
        <p class="sub">Plus all of <a href="https://docs.jsonata.org/overview.html" target="_blank" rel="noopener">JSONata</a>: $sum, $count, $max, $filter, $sort, $map…</p>
      </aside>
      <div class="qmain">
        <form class="query-form" method="post" action="/addon/query/run">
          <input type="hidden" name="f" value="${esc(file.id)}">
          ${copies.length > 1 ? `<input type="hidden" name="acct" value="${esc(file.account)}">` : ''}
          ${v.q ? `<input type="hidden" name="q" value="${v.q}">` : ''}
          <label class="field" for="expression">Query <span class="sub">(JSONata · Ctrl+Enter runs)</span></label>
          <div class="editor">
            <pre class="hl" aria-hidden="true"></pre>
            <textarea id="expression" name="expression" spellcheck="false" autocapitalize="off" autocomplete="off" rows="7"
              placeholder="${esc(`for example: $sum(${read.globals[0]?.name ?? 'MyAddonDB'}.*.money)`)}">${esc(v.expression)}</textarea>
          </div>
          <div class="qbar">
            <button type="submit" class="primary">Run</button>
            <label>accounts <select name="accounts" class="unit">
              <option value="combine"${v.accounts === 'combine' ? ' selected' : ''}>combine every account</option>
              <option value="newest"${v.accounts === 'newest' ? ' selected' : ''}>newest account only</option>
            </select></label>
            <span data-query-status class="qstatus${res ? (res.ok ? ' ok' : ' bad') : ''}">${res ? statusHtml(res) : ''}</span>
          </div>
          <div class="qresult" data-query-result>${res ? resultHtml(res) : '<div class="sub">Run the query to see its result.</div>'}</div>

          <h3>Show it as</h3>
          <div class="views" data-views>${viewsHtml(res, v.display)}</div>
          <div class="qpreview" data-query-preview>${previewHtml(ctx.store, res, v)}</div>

          <fieldset class="qsave">
            <legend>Save</legend>
            <label class="field">Name <input type="text" name="name" maxlength="80" value="${esc(v.name)}" placeholder="Gold by character"></label>
            <label class="field">Unit <select name="unit" class="unit">${TRACK_UNITS.map(
              (u) => `<option value="${u}"${u === v.unit ? ' selected' : ''}>${esc(UNIT_LABELS[u] ?? u)}</option>`,
            ).join('')}</select></label>
            <input type="hidden" name="record" value="0">
            <label class="check"><input type="checkbox" name="record" value="1"${v.record ? ' checked' : ''}> Keep history: a point every time the game saves</label>
            <label class="check"><input type="checkbox" name="surfaces" value="addon"${v.surfaces.includes('addon') ? ' checked' : ''}> Pin to this addon's page</label>
            <label class="check"><input type="checkbox" name="surfaces" value="tracked"${v.surfaces.includes('tracked') ? ' checked' : ''}> Show on the Tracked page</label>
            ${
              dashboards.length
                ? `<div class="field">Add a card to ${dashboards
                    .map((d) => `<label class="check"><input type="checkbox" name="dashboard" value="${d.id}"${v.dashboards.includes(String(d.id)) ? ' checked' : ''}> ${esc(d.name)}</label>`)
                    .join('')}</div>`
                : ''
            }
            <div class="qbar">
              <button type="submit" formaction="/query/save" class="primary">${v.q ? 'Save changes' : 'Save query'}</button>
              ${v.q ? '<button type="submit" formaction="/query/save" name="asNew" value="1" class="linkbtn">Save as a new query</button>' : ''}
            </div>
          </fieldset>
        </form>
        ${
          v.q
            ? `<form method="post" action="/query/delete" class="qdelete" onsubmit="return confirm('Delete this query and its history? Dashboard cards that use it will say it no longer exists.')">
                <input type="hidden" name="id" value="${v.q}"><input type="hidden" name="f" value="${esc(file.id)}">
                <button type="submit" class="linkbtn danger">Delete this query</button>
              </form>`
            : ''
        }
      </div>
    </div>`;

  return page(`${file.file} · query`, body, {
    active: 'addons',
    ctx,
    styles: ['/assets/addons.css', '/assets/dashboard.css'],
    scripts: ['/assets/addons.js'],
  });
}
