/**
 * The track dialog: one page that answers every question tracking a property raises.
 *
 * The one-click Track button on the addon page stays. This is its "options" companion: it shows what
 * the property holds right now for every character, lets the user choose whether the series is the
 * sum, one character, or each character separately, names it, picks the unit, and puts it on a
 * dashboard in the same step. It is a plain form that posts to `/track`; nothing here needs script.
 */
import { listAddons, readAddon, type AddonFile } from '../../addons';
import { isTable } from '../../../../core/src/savedvars/lua';
import { collectValues, entityOptions, formatPath, pinEntity } from '../../../../core/src/savedvars/shape';
import { toNumber } from '../../tracking';
import { page } from '../shell';
import { esc, quantity } from '../format';
import type { Ctx } from '../context';
import { decodePath, encodePath, guessUnit } from './addon';

/** What one property holds now: per entity when the path crosses a wildcard, else one total. */
export interface TrackChoice {
  entity: string;
  account: string;
  value: number | null;
}

export interface TrackPreview {
  /** one row per entity (character) the wildcard stands for; empty for a literal path */
  entities: TrackChoice[];
  /** the sum over every account and entity, as a summed series would record it */
  total: number | null;
}

/**
 * Read every account's copy of the file, the way sampling does, so the numbers shown here are the
 * numbers the first sample will record.
 */
export function trackPreview(files: AddonFile[], file: AddonFile, path: string[]): TrackPreview {
  const rel = path.slice(1);
  const entities: TrackChoice[] = [];
  const seen = new Set<string>();
  let total: number | null = null;
  for (const copy of files.filter((f) => f.file.toLowerCase() === file.file.toLowerCase())) {
    const global = readAddon(copy).globals.find((g) => g.name === path[0]);
    if (!global || !isTable(global.value)) continue;
    const value = global.value;
    for (const n of collectValues(value, rel).map(toNumber)) if (n !== null) total = (total ?? 0) + n;
    for (const key of entityOptions(value, rel)) {
      if (seen.has(key)) continue;
      const nums = collectValues(value, pinEntity(rel, key))
        .map(toNumber)
        .filter((n): n is number => n !== null);
      if (nums.length === 0) continue;
      seen.add(key);
      entities.push({ entity: key, account: copy.account, value: nums.reduce((a, b) => a + b, 0) });
    }
  }
  entities.sort((a, b) => (b.value ?? 0) - (a.value ?? 0) || a.entity.localeCompare(b.entity));
  return { entities, total };
}

const UNIT_LABEL: Record<string, string> = {
  plain: 'a plain number',
  copper: 'gold (stored as copper)',
  seconds: 'time (stored as seconds)',
  percent: 'a percentage',
};

export function renderTrackDialog(ctx: Ctx, url: URL): string | null {
  const files = listAddons(ctx.installs);
  const file = files.find((f) => f.id === url.searchParams.get('f'));
  const path = decodePath(url.searchParams.get('path')).slice(0, 24);
  if (!file || path.length === 0) return null;
  const label = path.filter((s) => s !== '*').at(-1) ?? 'value';
  const unit = guessUnit(path, label);
  const preview = trackPreview(files, file, path);
  const many = preview.entities.length > 0;
  const dashboards = ctx.store.dashboards();
  const option = (v: string): string =>
    `<option value="${v}"${v === unit ? ' selected' : ''}>${UNIT_LABEL[v]}</option>`;
  const shown = (n: number | null): string => (n === null ? '—' : esc(quantity(n, unit)));

  const values = many
    ? `<table style="max-width:520px">
        <thead><tr><th class="l">character</th><th>now</th></tr></thead>
        <tbody>
          ${preview.entities
            .map((e) => `<tr><td class="l">${esc(e.entity)}<div class="sub">${esc(e.account)}</div></td><td>${shown(e.value)}</td></tr>`)
            .join('')}
          <tr><td class="l"><b>All, summed</b></td><td><b>${shown(preview.total)}</b></td></tr>
        </tbody>
      </table>`
    : `<p>Now: <b>${shown(preview.total)}</b></p>`;

  const mode = many
    ? `<fieldset class="track-mode">
        <legend>Track</legend>
        <label><input type="radio" name="mode" value="sum" checked> the sum of all ${preview.entities.length}</label>
        <label><input type="radio" name="mode" value="one"> one character:
          <select name="entity" class="unit" aria-label="which character">
            ${preview.entities.map((e) => `<option value="${esc(e.entity)}">${esc(e.entity)}</option>`).join('')}
          </select></label>
        <label><input type="radio" name="mode" value="each"> each character separately
          <span class="sub">(${preview.entities.length} series, one per character)</span></label>
      </fieldset>`
    : '<input type="hidden" name="mode" value="sum">';

  const boards = dashboards.length
    ? `<fieldset class="track-mode">
        <legend>Also show on</legend>
        ${dashboards
          .map((d) => `<label><input type="checkbox" name="dashboard" value="${d.id}"> dashboard <b>${esc(d.name)}</b></label>`)
          .join('')}
        <div class="sub">The Tracked page always lists it.</div>
      </fieldset>`
    : '<p class="sub">It will be listed on the Tracked page. Make a dashboard to chart it there too.</p>';

  const body = `
    <div class="crumbs"><a href="/addons">Addons</a> <span>/</span>
      <a href="/addon?f=${file.id}">${esc(path[0] ?? file.file)}</a> <span>/</span> <span>track</span></div>
    <h1>Track ${esc(label)}</h1>
    <div class="sub mono" style="margin-bottom:16px">${esc(formatPath(path))} · ${esc(file.file)}</div>
    ${values}
    <form method="post" action="/track" class="track-dialog">
      <input type="hidden" name="f" value="${esc(file.id)}">
      <input type="hidden" name="path" value="${esc(encodePath(path))}">
      ${mode}
      <label class="field">Name <input name="label" value="${esc(label)}" maxlength="80" required></label>
      <label class="field">Show it as
        <select name="unit" class="unit">${['plain', 'copper', 'seconds', 'percent'].map(option).join('')}</select></label>
      ${boards}
      <div style="display:flex;gap:12px;align-items:center;flex-wrap:wrap;margin-top:8px">
        <button type="submit" class="primary">Start tracking</button>
        <a href="/addon?f=${file.id}">Cancel</a>
      </div>
      <div class="sub" style="margin-top:10px">History starts now and grows every time the game saves (logout, <span class="mono">/reload</span> or exit).</div>
    </form>`;
  return page(`Track ${label}`, body, { active: 'addons', ctx });
}
