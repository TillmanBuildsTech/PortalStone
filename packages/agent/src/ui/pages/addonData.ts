/**
 * The advanced view of one addon: everything it saved, as a tree or as its Lua source.
 *
 * Reached from the simple addon page by one button, never a setting. Both views are read-only and
 * server-rendered: the tree is nested `<details>`, two levels open, deeper tables one link away.
 * `assets/addons.js` upgrades the links into in-place lazy loading and adds copy-the-path.
 *
 * Every node carries its query path (JSONata) so what you see here is what you write in Query.
 */
import { readFileSync } from 'node:fs';
import { listAddons, readAddon, type AddonFile, type AddonRead } from '../../addons';
import { isTable, type LuaValue } from '../../../../core/src/savedvars/lua';
import { isLuaArray, queryPath } from '../../../../core/src/savedvars/json';
import { previewScalar, resolvePath, segmentLabel } from '../../../../core/src/savedvars/shape';
import { emptyState, metas, page } from '../shell';
import { ago, esc, num, size } from '../format';
import type { Ctx } from '../context';
import { decodePath, encodePath } from './addon';

export type AdvancedView = 'data' | 'source' | 'query';

/** Rows rendered per table before "show more": a 4,000-quest table is a link, not a page. */
export const PAGE_ROWS = 200;
/** Total rows in the first render, so opening a huge file stays quick. */
const FIRST_RENDER_ROWS = 600;
const OPEN_DEPTH = 3;
const SOURCE_LINES = 500;

/** Every account's copy of this file, newest first (listAddons is newest first). */
export function copiesOf(installs: Ctx['installs'], file: AddonFile): AddonFile[] {
  return listAddons(installs).filter((f) => f.file.toLowerCase() === file.file.toLowerCase());
}

/** The file the request means: `f` picks the addon, `acct` (optional) one account's copy. */
export function resolveCopy(ctx: Ctx, url: URL): { file: AddonFile; copies: AddonFile[] } | null {
  const file = listAddons(ctx.installs).find((f) => f.id === url.searchParams.get('f'));
  if (!file) return null;
  const copies = copiesOf(ctx.installs, file);
  const acct = url.searchParams.get('acct');
  const chosen = (acct && copies.find((c) => c.account === acct)) || file;
  return { file: chosen, copies };
}

function href(file: AddonFile, view: AdvancedView, extra: Record<string, string> = {}): string {
  const q = new URLSearchParams({ f: file.id, view, ...extra });
  return `/addon?${q.toString()}`;
}

/** Title, tabs, the way back, and the account picker when the file exists more than once. */
export function advancedHead(file: AddonFile, copies: AddonFile[], read: AddonRead, view: AdvancedView): string {
  const name = read.summaries.map((s) => s.name).join(' • ') || read.globals.map((g) => g.name).join(' • ') || file.file;
  const tab = (v: AdvancedView, label: string): string =>
    `<a role="tab" aria-selected="${v === view}" class="${v === view ? 'on' : ''}" href="${esc(href(file, v, copies.length > 1 ? { acct: file.account } : {}))}">${label}</a>`;
  const accounts =
    copies.length > 1
      ? `<form method="get" action="/addon" class="acct">
          <input type="hidden" name="f" value="${esc(copies[0]!.id)}">
          <input type="hidden" name="view" value="${view}">
          <label>account <select name="acct" class="unit" onchange="this.form.submit()">
            ${copies.map((c) => `<option value="${esc(c.account)}"${c.account === file.account ? ' selected' : ''}>${esc(c.account)} · saved ${esc(ago(c.mtimeMs))}</option>`).join('')}
          </select></label>
          <noscript><button type="submit" class="linkbtn">show</button></noscript>
        </form>`
      : '';
  return `
    <div class="crumbs"><a href="/addons">Addons</a> <span>/</span> <a href="/addon?f=${file.id}">${esc(name)}</a> <span>/</span> <span>advanced</span></div>
    <h1>${esc(name)}</h1>
    ${metas([
      `<span class="mono">${esc(file.file)}</span>`,
      `${esc(file.flavor)} · account ${esc(file.account)}`,
      size(file.bytes),
      `saved ${ago(file.mtimeMs)}`,
      read.elapsedMs ? `read in ${num(read.elapsedMs)} ms` : null,
    ])}
    <div class="adv-tabs">
      <div role="tablist" class="tabs"><span class="adv-label">Advanced view</span>
        ${tab('data', 'Data')}${tab('source', 'Lua source')}${tab('query', 'Query')}</div>
      ${accounts}
      <a href="/addon?f=${file.id}" class="back">← Back to simple view</a>
    </div>`;
}

function typeOf(v: LuaValue): string {
  if (!isTable(v)) return typeof v;
  return isLuaArray(v) ? 'list' : 'table';
}

function countLabel(v: LuaValue): string {
  if (!isTable(v)) return '';
  const n = v.entries.length;
  return isLuaArray(v) ? `[ ${num(n)} item${n === 1 ? '' : 's'} ]` : `{ ${num(n)} key${n === 1 ? '' : 's'} }`;
}

interface TreeCtx {
  file: AddonFile;
  globalName: string;
  root: LuaValue;
  budget: { rows: number };
  acct: Record<string, string>;
}

/** One node's row. `path` is the Lua path below the global. */
function rowHtml(t: TreeCtx, key: string, value: LuaValue, path: string[]): string {
  const q = queryPath(t.globalName, t.root, path);
  const label = path.length === 0 ? key : segmentLabel(key);
  const qlink = `<a class="qlink" href="${esc(href(t.file, 'query', { ...t.acct, insert: q }))}" title="use ${esc(q)} in a query">query</a>`;
  const copy = `<button type="button" class="qcopy linkbtn" data-q="${esc(q)}" hidden>copy path</button>`;
  const meta = `<span class="ty">${typeOf(value)}</span>`;
  if (!isTable(value)) {
    return `<div class="node leaf" data-q="${esc(q)}"><span class="k">${esc(label)}</span>${meta}<span class="v">${esc(previewScalar(value))}</span>${copy}${qlink}</div>`;
  }
  return `<span class="k">${esc(label)}</span>${meta}<span class="v dim">${countLabel(value)}</span>${copy}${qlink}`;
}

/** A table's children, as a list of rows; tables nest as `<details>`. */
export function childrenHtml(t: TreeCtx, value: LuaValue, path: string[], depth: number, offset = 0): string {
  if (!isTable(value)) return '';
  const entries = value.entries.slice(offset, offset + PAGE_ROWS);
  const items: string[] = [];
  for (const [k, child] of entries) {
    const childPath = [...path, String(k)];
    t.budget.rows--;
    if (!isTable(child)) {
      items.push(`<li>${rowHtml(t, String(k), child, childPath)}</li>`);
      continue;
    }
    const open = depth < OPEN_DEPTH && t.budget.rows > 0 && child.entries.length > 0;
    const enc = encodePath([t.globalName, ...childPath]);
    const nodeHref = href(t.file, 'data', { ...t.acct, path: enc });
    const fragment = `/addon/data/node?${new URLSearchParams({ f: t.file.id, ...t.acct, path: enc }).toString()}`;
    const inner = open
      ? childrenHtml(t, child, childPath, depth + 1)
      : child.entries.length > 0
        ? `<a class="lazy" href="${esc(nodeHref)}" data-src="${esc(fragment)}">open ${esc(countLabel(child))} →</a>`
        : '<span class="sub">empty</span>';
    items.push(
      `<li><details${open ? ' open' : ''}><summary class="node" data-q="${esc(queryPath(t.globalName, t.root, childPath))}">${rowHtml(t, String(k), child, childPath)}</summary>${inner}</details></li>`,
    );
  }
  const total = value.entries.length;
  const shown = offset + entries.length;
  const more =
    shown < total
      ? `<li class="more"><a href="${esc(href(t.file, 'data', { ...t.acct, path: encodePath([t.globalName, ...path]), offset: String(shown) }))}">showing ${num(offset + 1)}–${num(shown)} of ${num(total)} · next ${num(Math.min(PAGE_ROWS, total - shown))} →</a></li>`
      : '';
  return `<ul class="tree">${items.join('')}${more}</ul>`;
}

/** `/addon/data/node`: one table's children, for lazy loading. Null when the path is gone. */
export function renderDataNode(ctx: Ctx, url: URL): string | null {
  const hit = resolveCopy(ctx, url);
  if (!hit) return null;
  const read = readAddon(hit.file);
  const full = decodePath(url.searchParams.get('path'));
  const global = read.globals.find((g) => g.name === full[0]);
  if (!global) return null;
  const rel = full.slice(1);
  const value = rel.length ? resolvePath(global.value, rel) : global.value;
  if (value === undefined) return null;
  const acct: Record<string, string> = url.searchParams.get('acct') ? { acct: hit.file.account } : {};
  const offset = Math.max(0, Number(url.searchParams.get('offset')) || 0);
  return childrenHtml({ file: hit.file, globalName: global.name, root: global.value, budget: { rows: PAGE_ROWS }, acct }, value, rel, OPEN_DEPTH, offset);
}

export function renderData(ctx: Ctx, url: URL): string | null {
  const hit = resolveCopy(ctx, url);
  if (!hit) return null;
  const { file, copies } = hit;
  const read = readAddon(file);
  const head = advancedHead(file, copies, read, 'data');
  const opts = { active: 'addons' as const, ctx, scripts: ['/assets/addons.js'], styles: ['/assets/addons.css'] };
  if (read.state !== 'ok') {
    return page(file.file, `${head}<div class="notice warn"><b>${esc(read.state)}</b> — ${esc(read.reason ?? 'this file could not be read')}</div>`, opts);
  }
  const acct: Record<string, string> = url.searchParams.get('acct') ? { acct: file.account } : {};
  const full = decodePath(url.searchParams.get('path'));
  const offset = Math.max(0, Number(url.searchParams.get('offset')) || 0);
  const budget = { rows: FIRST_RENDER_ROWS };

  let tree: string;
  let focus = '';
  if (full.length === 0) {
    // The top: every global, each a table opened two levels deep.
    tree = `<ul class="tree">${read.globals
      .map((g) => {
        const t: TreeCtx = { file, globalName: g.name, root: g.value, budget, acct };
        if (!isTable(g.value)) return `<li>${rowHtml(t, g.name, g.value, [])}</li>`;
        return `<li><details open><summary class="node" data-q="${esc(queryPath(g.name, g.value, []))}">${rowHtml(t, g.name, g.value, [])}
          <a class="src" href="${esc(href(file, 'source', { ...acct, from: String(g.line) }))}">line ${num(g.line)}</a></summary>${childrenHtml(t, g.value, [], 1)}</details></li>`;
      })
      .join('')}</ul>`;
  } else {
    const global = read.globals.find((g) => g.name === full[0]);
    const rel = full.slice(1);
    const value = global ? (rel.length ? resolvePath(global.value, rel) : global.value) : undefined;
    if (!global || value === undefined) {
      return page(file.file, `${head}${emptyState('That path is not in the file any more.', `<a href="${esc(href(file, 'data', acct))}">Back to the top</a>`)}`, opts);
    }
    const t: TreeCtx = { file, globalName: global.name, root: global.value, budget, acct };
    const q = queryPath(global.name, global.value, rel);
    const crumbs = full
      .map((seg, i) => {
        const label = i === 0 ? seg : segmentLabel(seg);
        return i === full.length - 1
          ? `<span>${esc(label)}</span>`
          : `<a href="${esc(href(file, 'data', { ...acct, path: encodePath(full.slice(0, i + 1)) }))}">${esc(label)}</a>`;
      })
      .join(' <span>/</span> ');
    focus = `<div class="focus">
        <div class="crumbs"><a href="${esc(href(file, 'data', acct))}">top</a> <span>/</span> ${crumbs}</div>
        <div class="qbar"><span class="sub">query path</span> <code class="mono">${esc(q)}</code>
          <button type="button" class="qcopy linkbtn" data-q="${esc(q)}" hidden>copy</button>
          <a class="button" href="${esc(href(file, 'query', { ...acct, insert: q }))}">Use in query</a></div>
      </div>`;
    tree = isTable(value)
      ? childrenHtml(t, value, rel, 1, offset)
      : `<div class="tree"><div class="node leaf"><span class="k">${esc(segmentLabel(full.at(-1)!))}</span><span class="ty">${typeof value}</span><span class="v">${esc(previewScalar(value))}</span></div></div>`;
  }

  const body = `${head}
    ${focus}
    <div class="explorer" role="tree" aria-label="${esc(file.file)}">${tree}</div>
    <div class="sub" style="margin-top:10px">Read-only. Lists of 1..n become arrays in queries, so Lua's <span class="mono">equip[1]</span> is
      <span class="mono">equip[0]</span> there. Click <b>query</b> on any row to start a query from it.</div>`;
  return page(`${file.file} · data`, body, opts);
}

/** Lines of the original file, a page at a time, numbered. Read-only, everything escaped. */
export function renderSource(ctx: Ctx, url: URL): string | null {
  const hit = resolveCopy(ctx, url);
  if (!hit) return null;
  const { file, copies } = hit;
  const read = readAddon(file);
  const head = advancedHead(file, copies, read, 'source');
  const opts = { active: 'addons' as const, ctx, scripts: ['/assets/addons.js'], styles: ['/assets/addons.css'] };
  let text: string;
  try {
    if (file.bytes > 64 * 1024 * 1024) throw new Error('the file is too large to show');
    text = readFileSync(file.path, 'utf8');
  } catch (err) {
    return page(file.file, `${head}<div class="notice warn">${esc((err as Error).message)}</div>`, opts);
  }
  const lines = text.split(/\r?\n/);
  const total = lines.length;
  const wanted = Math.max(1, Math.floor(Number(url.searchParams.get('from')) || 1));
  // Pages start on a multiple of the page size, so a link to line 1,204 lands on 1,001–1,500.
  const from = Math.min(Math.floor((wanted - 1) / SOURCE_LINES) * SOURCE_LINES + 1, Math.max(1, total));
  const to = Math.min(total, from + SOURCE_LINES - 1);
  const acct: Record<string, string> = url.searchParams.get('acct') ? { acct: file.account } : {};
  const rows = lines
    .slice(from - 1, to)
    .map((l, i) => `<tr${from + i === wanted ? ' class="hit" id="hit"' : ''}><td class="ln">${from + i}</td><td class="code">${esc(l) || ' '}</td></tr>`)
    .join('');
  const nav = `<div class="pager">
      ${from > 1 ? `<a href="${esc(href(file, 'source', { ...acct, from: String(from - SOURCE_LINES) }))}">← lines ${num(Math.max(1, from - SOURCE_LINES))}–${num(from - 1)}</a>` : '<span></span>'}
      <span class="sub">lines ${num(from)}–${num(to)} of ${num(total)}</span>
      ${to < total ? `<a href="${esc(href(file, 'source', { ...acct, from: String(to + 1) }))}">lines ${num(to + 1)}–${num(Math.min(total, to + SOURCE_LINES))} →</a>` : '<span></span>'}
    </div>`;
  const body = `${head}${nav}<div class="source"><table>${rows}</table></div>${nav}`;
  return page(`${file.file} · source`, body, opts);
}
