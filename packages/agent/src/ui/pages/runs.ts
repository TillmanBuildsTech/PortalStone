/**
 * Every instanced run, newest first, across all sessions.
 *
 * A session is an evening; a run here is one dungeon, raid or battleground — content you choose to
 * enter and can read against your other runs of the same content. Open-world zones and cities are a
 * session's scenery, not runs, so they live on the session page, not here. Every row opens that
 * run's own performance page.
 */
import { kindPill, metas, nameWithTags, page, section, table, withCharacter } from '../shell';
import { dur, esc, num, when } from '../format';
import type { Ctx } from '../context';
import { throughputFrom } from './sessionStats';
import { RUN_KINDS } from '../../store';
import type { SegmentRow } from '../../store';

/** The run-kind filters, in the order they appear as buttons — the instanced kinds only. */
const KIND_FILTERS = RUN_KINDS;
type KindFilter = (typeof KIND_FILTERS)[number];

function isKindFilter(s: string | null | undefined): s is KindFilter {
  return s === 'dungeon' || s === 'raid' || s === 'battleground';
}

const FILTER_LABEL: Record<KindFilter, string> = {
  dungeon: 'dungeons',
  raid: 'raids',
  battleground: 'battlegrounds',
};

export function renderRuns(ctx: Ctx, opts: { kind?: string | null } = {}): string {
  const character = ctx.character;
  // Every instanced run ever, not a recent-N window: the limit counts instances, so no amount of
  // open-world wandering between dungeons can push an old dungeon off the list.
  const all = ctx.store.instancedRuns(2000, character);
  const roster = ctx.store.characters();
  const filter = isKindFilter(opts.kind) ? opts.kind : null;
  const runs = filter ? all.filter((r) => r.kind === filter) : all;
  // Two characters in one flat list needs a column saying which is which: a level-15 mage's Deadmines
  // run and a level-36 paladin's Scarlet Monastery run are not rows you can read against each other.
  const showCharacter = character === null && roster.length > 1;
  const byKind = countKinds(all);
  const maxRate = Math.max(...runs.map((r) => throughputFrom(r).rate), 1);

  // One tap per kind, so dungeons alone are one click away — and once there, every row opens that
  // run's own page, which is that dungeon on its own, nothing before or after.
  const filterBase = withCharacter('/runs', character);
  const filterPill = (value: KindFilter | null, label: string, count: number): string => {
    const href = value ? `${filterBase}${filterBase.includes('?') ? '&' : '?'}kind=${value}` : filterBase;
    const on = filter === value;
    return `<a class="pill${on ? ' sel' : ''}" href="${esc(href)}">${esc(label)}${
      count >= 0 ? ` <span class="sub">${num(count)}</span>` : ''
    }</a>`;
  };
  const filterRow = `<div class="chars"><span class="lbl">Show</span>
    ${filterPill(null, 'All', all.length)}
    ${filterPill('dungeon', 'Dungeons', byKind.dungeon)}
    ${filterPill('raid', 'Raids', byKind.raid)}
    ${filterPill('battleground', 'Battlegrounds', byKind.battleground)}</div>`;

  const rows = runs.map((r) => {
    const t = throughputFrom(r);
    const off = ctx.store.session(r.session_id)?.offset_min ?? 0;
    const who = showCharacter
      ? `<td class="l"><a href="${withCharacter('/runs', r.character_guid ?? r.character_name)}">${esc(r.character_name || '—')}</a></td>`
      : '';
    return `<tr>
      <td class="l">${nameWithTags(`<a href="/run?id=${r.id}">${esc(r.zone_name)}</a>`, kindPill(r.kind))}</td>${who}
      <td class="l">${when(r.start_ms, off)}</td>
      <td>${dur(r.duration_s)}</td>
      <td>${dur(r.engaged_s)}</td>
      <td>${num(t.rate)} <span class="sub">${t.kind === 'healing' ? 'hps' : 'dps'}</span>
        <span class="meter"><i style="width:${((t.rate / maxRate) * 100).toFixed(1)}%;background:${
          t.kind === 'healing' ? '#56d364' : '#6ea8fe'
        }"></i></span></td>
      <td>${num(r.damage_done)}</td>
      <td>${num(r.healing_done)}</td>
      <td>${num(r.damage_taken)}</td>
      <td>${num(r.kills)}</td>
      <td>${num(r.my_deaths)}</td>
      <td><a href="/session?id=${r.session_id}">Open</a></td>
    </tr>`;
  });

  const label = filter ? FILTER_LABEL[filter] : 'runs';
  const body = `
    <h1>Runs${character ? ` · ${esc(ctx.characterName ?? character)}` : ''}${
      filter ? ` · ${esc(FILTER_LABEL[filter])}` : ''
    }</h1>
    ${metas([
      `${num(runs.length)} ${filter ? esc(FILTER_LABEL[filter]) : `run${runs.length === 1 ? '' : 's'}`}${
        filter ? ` of ${num(all.length)}` : ''
      }`,
      !character && roster.length > 1 ? `${num(roster.length)} characters` : null,
      'dungeons, raids and battlegrounds',
      'newest first',
    ])}
    ${filterRow}
    ${
      runs.length === 0
        ? section(
            label,
            `<div class="empty">${
              filter
                ? `No ${esc(FILTER_LABEL[filter])} recorded${character ? ' for this character' : ''} yet. <a href="${esc(
                    filterBase,
                  )}">Show every run</a>.`
                : `No dungeon, raid or battleground runs recorded${
                    character ? ' for this character' : ''
                  } yet. Open-world time shows on each <a href="/">session</a>.`
            }</div>`,
          )
        : section(
            label,
            table(
              [
                'run',
                ...(showCharacter ? ['character'] : []),
                'when',
                'length',
                'in combat',
                'rate',
                'damage',
                'healing',
                'taken',
                'kills',
                'deaths',
                'session',
              ],
              rows,
              { dense: true },
            ),
            'each row opens that run',
          )
    }`;
  return page('Runs', body, { active: 'runs', refresh: 30, ctx, scope: true });
}

function countKinds(runs: SegmentRow[]): { dungeon: number; raid: number; battleground: number } {
  const out = { dungeon: 0, raid: 0, battleground: 0 };
  for (const r of runs) {
    if (r.kind === 'dungeon') out.dungeon++;
    else if (r.kind === 'raid') out.raid++;
    else if (r.kind === 'battleground') out.battleground++;
  }
  return out;
}
