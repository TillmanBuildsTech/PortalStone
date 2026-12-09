/**
 * Tracked properties: the values the user chose to keep.
 *
 * Two kinds share this page:
 *   - number  gold, level, counts — summed per flush, charted over time
 *   - set     equipment slots, attunements — the members as they were at each flush, diffed
 *
 * A series only gains a point when the addon writes its SavedVariables (logout, /reload, exit), so
 * the chart is honest about when it observed something: the x axis is flush time, and a flat line
 * means nothing moved between logins — not that the app stopped reading.
 */
import { lineChart } from '../charts';
import { cards, emptyState, metas, page, section, table } from '../shell';
import { ago, delta, esc, num, plural, quantity, quantityAxis, when } from '../format';
import { compareKeys, itemLabel, looksLikeEquipment, slotName } from '../gear';
import type { Ctx } from '../context';
import { listAddons, readAddon, type AddonFile } from '../../addons';
import { isTable } from '../../../../core/src/savedvars/lua';
import { collectValues, entityOptions, pinEntity } from '../../../../core/src/savedvars/shape';
import { diffMembers, parseMembers, parsePath, toNumber, type Member } from '../../tracking';
import { itemIdFromString } from '../../items';
import { metricOwners, subjectOf, type Subject } from '../owners';
import type { TrackedMetricRow, TrackedSampleRow } from '../../store';
import { encodePath } from './addon';
import { expressionFor } from '../../query/fromTracked';
import { latestText } from './addonQuery';
import { listSeries } from '../../series';
import { trackUnit, formatUnit, formatUnitAxis } from '../dashboardData';

/** `?who=` for the series that belong to no single character: sums, and account-wide values. */
const SHARED = '*';

interface Group {
  /** what `?who=` carries, and what hiding the character stores */
  key: string;
  name: string;
  metrics: TrackedMetricRow[];
  /** hidden from every page; listed under Hidden here so it can be brought back */
  hidden: boolean;
}

/**
 * Every character, each with the series about them. A character the logs have seen is listed even
 * with nothing tracked, so the one you play is never missing; one only an addon knows is listed
 * under the addon's name for them.
 */
function groupByCharacter(ctx: Ctx, metrics: TrackedMetricRow[]): Group[] {
  const hidden = ctx.store.hiddenKeys();
  const roster = ctx.store.characters({ includeHidden: true });
  const ownerOf = metricOwners(ctx.store, ctx.installs);
  const groups = new Map<string, Group>(
    roster.map((c) => [c.key, { key: c.key, name: c.name, metrics: [], hidden: hidden.has(c.key) }]),
  );
  const shared: Group = { key: SHARED, name: 'Shared and totals', metrics: [], hidden: false };

  for (const m of metrics) {
    const owner = ownerOf(m);
    if (!owner) {
      shared.metrics.push(m);
      continue;
    }
    const group = groups.get(owner.key) ?? { key: owner.key, name: owner.name, metrics: [], hidden: hidden.has(owner.key) };
    group.metrics.push(m);
    groups.set(owner.key, group);
  }

  // A character hidden with nothing tracked (or one only an addon knew, since untracked) still has
  // to be listed, or there would be no way to bring it back.
  for (const h of ctx.store.hiddenCharacters()) {
    if (!groups.has(h.key)) groups.set(h.key, { key: h.key, name: h.name, metrics: [], hidden: true });
  }

  // `unknown` is the logs' placeholder for sessions with no character, not someone to pick.
  return [...groups.values(), shared].filter(
    (g) => g.metrics.length > 0 || g.hidden || (g !== shared && g.key !== 'unknown'),
  );
}

/** The hide / unhide button for a character, posting back to the page it sits on. */
function hideForm(g: Group, back: string): string {
  return `<form method="post" action="${g.hidden ? '/tracked/unhide' : '/tracked/hide'}" style="display:inline">
    <input type="hidden" name="key" value="${esc(g.key)}">
    <input type="hidden" name="name" value="${esc(g.name)}">
    <input type="hidden" name="back" value="${esc(back)}">
    <button type="submit" class="linkbtn" title="${
      g.hidden
        ? 'Show this character on every page again.'
        : 'Leave this character out of every page, list, chart and total. Nothing is deleted.'
    }">${g.hidden ? 'Unhide' : 'Hide'}</button>
  </form>`;
}

const groupHref = (g: Group): string => `/tracked?who=${encodeURIComponent(g.key)}`;

/** A label without the character's name on the end: the page it sits on already says whose it is. */
function shortLabel(m: TrackedMetricRow): string {
  const suffix = m.entity ? ` · ${m.entity}` : '';
  return suffix && m.label.endsWith(suffix) ? m.label.slice(0, -suffix.length) : m.label;
}

/**
 * Three levels, so no page has to carry every series at once: pick a character, then one of the
 * values tracked for them, then its chart and history. A stale or unknown link lands on the picker.
 */
export function renderTracked(ctx: Ctx, query: { who?: string | null; id?: string | null } = {}): string {
  const metrics = ctx.store.trackedMetrics();
  const surfaced = ctx.store.queries().filter((q) => (JSON.parse(q.surfaces) as string[]).includes('tracked'));

  if (metrics.length === 0 && surfaced.length === 0 && ctx.store.hiddenCharacters().length === 0) {
    return page(
      'Tracked',
      `<h1>Tracked values</h1>
       ${metas(['nothing tracked yet'])}
       ${emptyState(
         'No properties are being tracked.',
         `Open <a href="/addons">Addons</a>, pick the one that holds the value you care about — the PortalStone
          addon tracks gold on its own, and equipment lives in BagBrother — and press <b>track</b> on the property.`,
       )}
       <div class="notice" style="margin-top:22px">
         Numbers are summed and charted; lists (equipment slots) are stored as members and diffed at each
         flush. The app samples the property at every SavedVariables flush and keeps the series locally.
       </div>`,
      { active: 'tracked', refresh: 60, ctx },
    );
  }

  const groups = groupByCharacter(ctx, metrics);
  const metric = metrics.find((m) => String(m.id) === query.id);
  if (metric) return seriesPage(ctx, metric, groups.find((g) => g.metrics.includes(metric))!);
  const group = groups.find((g) => g.key === query.who);
  return group ? characterPage(ctx, group) : pickerPage(ctx, groups, metrics.length);
}

function pickerPage(ctx: Ctx, groups: Group[], total: number): string {
  const row = (g: Group): string => {
    const last = Math.max(0, ...g.metrics.map((m) => ctx.store.latestSample(m.id)?.ts_ms ?? 0));
    return `<tr>
      <td class="l"><a href="${esc(groupHref(g))}">${esc(g.name)}</a></td>
      <td>${num(g.metrics.length)}</td>
      <td>${last ? ago(last) : '—'}</td>
      <td>${g.key === SHARED ? '' : hideForm(g, '/tracked')}</td>
    </tr>`;
  };
  const shown = groups.filter((g) => !g.hidden);
  const hidden = groups.filter((g) => g.hidden);
  const headers = ['character', 'tracked', 'last flush', ''];
  return page(
    'Tracked',
    `<h1>Tracked values</h1>
     ${metas([
       plural(total, 'property', 'properties'),
       hidden.length ? `${num(hidden.length)} hidden` : null,
       `<a href="/addons">add another</a>`,
     ])}
     ${section(
       'pick a character',
       shown.length
         ? table(headers, shown.map(row), { dense: true })
         : emptyState('Every character is hidden.', 'Unhide one below to see it again.'),
       'hide one to leave it out of every page',
     )}
     ${queriesSection(ctx)}
     ${
       hidden.length
         ? section(
             'hidden',
             table(headers, hidden.map(row), { dense: true }),
             'left out of sessions, runs, PvP, people, dashboards and totals · nothing is deleted',
           )
         : ''
     }`,
    { active: 'tracked', refresh: 60, ctx },
  );
}

function characterPage(ctx: Ctx, group: Group): string {
  const rows = group.metrics.map((m) => {
    const [previous, latest] = lastTwo(ctx.store.samples(m.id, 2));
    let current = '—';
    let change = '—';
    if (latest && m.kind === 'set') {
      const members = parseMembers(latest.members);
      current = plural(members.length, 'member');
      if (previous) {
        const d = diffMembers(parseMembers(previous.members), members);
        change = num(d.added.length + d.removed.length + d.changed.length);
      }
    } else if (latest) {
      current = quantity(latest.value, m.unit);
      if (previous) change = delta(latest.value - previous.value, m.unit);
    }
    return `<tr>
      <td class="l"><a href="/tracked?id=${m.id}">${esc(shortLabel(m))}</a></td>
      <td>${current}</td>
      <td>${change}</td>
      <td>${latest ? ago(latest.ts_ms) : '—'}</td>
    </tr>`;
  });
  const body = rows.length
    ? table(['value', 'current', 'last change', 'last flush'], rows, { dense: true })
    : emptyState(
        `Nothing is tracked for ${esc(group.name)} yet.`,
        `Track a value from <a href="/addons">Addons</a>, or open another character's and add the same one for ${esc(group.name)}.`,
      );
  return page(
    `Tracked · ${group.name}`,
    `<div class="crumbs"><a href="/tracked">Tracked</a><span>/</span><span>${esc(group.name)}</span></div>
     <h1>${esc(group.name)}${group.hidden ? ' <span class="pill">hidden</span>' : ''}</h1>
     ${metas([
       plural(group.metrics.length, 'property', 'properties'),
       `<a href="/addons">add another</a>`,
       group.key === SHARED ? null : hideForm(group, groupHref(group)),
     ])}
     ${
       group.hidden
         ? `<div class="notice">${esc(group.name)} is hidden: left out of every other page, list, chart and total.
            Nothing is deleted, and <b>Unhide</b> brings it all back.</div>`
         : ''
     }
     ${section('tracked', body, rows.length ? 'pick one for its chart and history' : undefined)}`,
    { active: 'tracked', refresh: 60, ctx },
  );
}

function lastTwo(samples: TrackedSampleRow[]): [TrackedSampleRow | undefined, TrackedSampleRow | undefined] {
  return [samples[samples.length - 2], samples[samples.length - 1]];
}

function seriesPage(ctx: Ctx, m: TrackedMetricRow, group: Group): string {
  const store = ctx.store;
  const files = listAddons(ctx.installs);
  const samples = store.samples(m.id, 400);
  const latest = samples[samples.length - 1];
  const file = files.find((f) => f.file === m.addon_file);
  const segments = parsePath(m.path);
  const source = file
    ? `<a href="/addon?f=${file.id}&path=${encodePath(segments)}">${esc(m.label)}</a>`
    : `<span class="pill bad">${esc(m.addon_file)} not installed</span>`;

  // A series about one character says whose it is; an unpinned one says it is a sum, because the
  // sum of two characters' money is a number neither of them can spend.
  const subject = subjectOf(m, segments, store.characters({ includeHidden: true }).map((c) => c.name));
  const who = subject
    ? `<span class="pill sel">${esc(subject.name)}</span>`
    : segments.includes('*')
      ? '<span class="pill">all entities</span>'
      : '';

  const meta = metas([
    `from ${source} in <span class="mono">${esc(m.addon_file)}</span>`,
    m.kind === 'set' ? 'set · members per flush' : m.unit === 'copper' ? 'copper · shown as gold' : m.unit,
    plural(samples.length, 'sample'),
    latest ? `last flush ${when(latest.ts_ms)} (${ago(latest.ts_ms)})` : null,
    m.kind === 'set' || !latest || latest.instances <= 1 ? null : `sum of ${num(latest.instances)} values`,
    file ? `<a href="/addon?f=${file.id}&view=query&insert=${encodeURIComponent(expressionFor(m))}" title="Start a query from this value and change it">open as query</a>` : null,
    `<form method="post" action="/untrack" style="display:inline">
       <input type="hidden" name="id" value="${m.id}">
       <input type="hidden" name="who" value="${esc(group.key)}">
       <button type="submit" class="linkbtn" title="Stop tracking this property. Its history is kept.">Stop</button>
     </form>`,
  ]);

  const copies = files.filter((f) => f.file.toLowerCase() === m.addon_file.toLowerCase());
  const picker = subject ? characterPicker(m, copies, subject) : '';
  let body: string;
  if (m.kind === 'set') {
    const ids = samples
      .flatMap((s) => parseMembers(s.members).map((x) => itemIdFromString(x.v)))
      .filter((id): id is number => id !== null);
    const details = store.itemNameDetails(ids);
    body = setBody(m, samples, new Map([...details].map(([id, d]) => [id, d.name])), details);
  } else {
    body = numberBody(m, samples);
  }

  return page(
    `Tracked · ${m.label}`,
    `<div class="crumbs"><a href="/tracked">Tracked</a><span>/</span>
       <a href="${esc(groupHref(group))}">${esc(group.name)}</a><span>/</span><span>${esc(shortLabel(m))}</span></div>
     <h1>${esc(shortLabel(m))} ${who}</h1>
     ${meta}${picker}${instanceChoices(m, copies, segments)}${body}
     <div class="notice" style="margin-top:30px">
       Samples are keyed by the moment the game wrote the file, so re-scanning cannot duplicate a point.
       To get a new point mid-session, <span class="mono">/reload</span> in game; otherwise each login and
       logout adds one. Equipment is a set of slot → item, so the page shows what changed per slot, not a
       single number. <b>Stop</b> keeps a series' history: track the same property again to resume it.
     </div>`,
    { active: 'tracked', refresh: 60, ctx },
  );
}

/**
 * Switch to the same value for another character, and say so when this one has stopped updating:
 * a series reads one character from one account's file, and neither follows you when you change.
 */
function characterPicker(m: TrackedMetricRow, copies: AddonFile[], subject: Subject): string {
  const at = subject.path.indexOf('*');
  const found = new Map<string, { path: string[]; key: string; file: AddonFile; own: number | null }>();
  // Newest first, so a name held by two accounts is read from the one written last.
  for (const file of [...copies].sort((a, b) => b.mtimeMs - a.mtimeMs)) {
    const global = readAddon(file).globals.find((g) => g.name === m.global_name);
    if (!global || !isTable(global.value)) continue;
    // The step above the character is the realm, in addons that group by one, and another account's
    // characters may be filed under a different realm.
    const realms = at > 0 ? entityOptions(global.value, [...subject.path.slice(0, at - 1), '*']) : [];
    const paths = at > 0 ? realms.map((r) => subject.path.map((step, i) => (i === at - 1 ? r : step))) : [subject.path];
    for (const path of paths) {
      for (const key of entityOptions(global.value, path)) {
        const id = JSON.stringify([path, key]);
        const values = collectValues(global.value, pinEntity(path, key));
        if (found.has(id) || values.length === 0) continue;
        found.set(id, { path, key, file, own: m.kind === 'set' ? null : toNumber(values[0]!) });
      }
    }
  }

  const current = JSON.stringify([subject.path, subject.name]);
  const mine = found.get(current);
  const newest = copies.reduce((a, f) => Math.max(a, f.mtimeMs), 0);
  const stale = !mine
    ? `<b>Not updating.</b> ${esc(subject.name)} is no longer in ${esc(m.addon_file)}.`
    : newest - mine.file.mtimeMs > 86_400_000
      ? `<b>Not updating.</b> ${esc(subject.name)} is saved under account
         <span class="mono">${esc(mine.file.account)}</span>, last written ${ago(mine.file.mtimeMs)}. Your newer
         ${esc(m.addon_file)} is under a different account.`
      : '';
  const notice = stale ? `<div class="notice" style="margin:10px 0 0">${stale}</div>` : '';

  const others = [...found].filter(([id]) => id !== current).map(([, other]) => other);
  if (others.length === 0) return notice;
  const options = others
    .map(({ path, key, own }) => {
      const value = JSON.stringify([encodePath([m.global_name, ...path]), key]);
      return `<option value="${esc(value)}">${esc(key)}${own === null ? '' : ` — ${quantity(own, m.unit)}`}</option>`;
    })
    .join('');
  return `${notice}<form method="post" action="/track" class="sub" style="margin:10px 0 0">
      <input type="hidden" name="f" value="${esc(others[0]!.file.id)}">
      <input type="hidden" name="labelBase" value="${esc(m.label.split(' · ')[0]!)}">
      <input type="hidden" name="unit" value="${esc(m.unit)}">
      <input type="hidden" name="kind" value="${esc(m.kind)}">
      another character <select name="pick" class="unit">${options}</select>
      <button type="submit" class="linkbtn" title="Adds a series for them; this one keeps its history">Track</button>
    </form>`;
}

/**
 * For an unpinned sum, what each entity contributed at the last flush, with a one-click way to
 * track one of them on its own.
 *
 * This is the answer to "gold says 17g but my character has 74s": the number is two wallets, and
 * here they are, named. Tracking one creates a separate series — the existing sum keeps its
 * history, because a series that changes meaning mid-chart is worse than no chart.
 */
function instanceChoices(m: TrackedMetricRow, copies: AddonFile[], segments: string[]): string {
  if (m.entity || m.kind === 'set' || !segments.includes('*')) return '';
  const rel = segments[0] === m.global_name ? segments.slice(1) : segments;
  // The sum covers every account's copy of the file, so the breakdown has to as well.
  const rows = copies.flatMap((file) => {
    const global = readAddon(file).globals.find((g) => g.name === m.global_name);
    if (!global || !isTable(global.value)) return [];
    const value = global.value;
    // Only entities this path really resolves to a number: a guild roster folded in beside the
    // characters has nothing at `…["Origins*"].money`, and listing it would be a dead link.
    return entityOptions(value, rel).flatMap((key) => {
      const own = collectValues(value, pinEntity(rel, key))
        .map(toNumber)
        .find((v): v is number => v !== null);
      return own === undefined ? [] : [{ file, key, own }];
    });
  });
  if (rows.length === 0) return '';
  const items = rows
    .map(
      ({ file, key, own }) => `<li><span>${esc(key)}</span><b>${quantity(own, m.unit)}</b>
        <form method="post" action="/track" style="display:inline">
          <input type="hidden" name="f" value="${esc(file.id)}">
          <input type="hidden" name="path" value="${esc(encodePath([m.global_name, ...rel]))}">
          <input type="hidden" name="label" value="${esc(`${m.label} · ${key}`)}">
          <input type="hidden" name="unit" value="${esc(m.unit)}">
          <input type="hidden" name="kind" value="${esc(m.kind)}">
          <input type="hidden" name="entity" value="${esc(key)}">
          <button type="submit" class="linkbtn" title="Track this one on its own">Track</button>
        </form></li>`,
    )
    .join('');
  return `<div class="sub" style="margin:10px 0 0">
      <b>this sum is ${rows.length} entities.</b> At the last flush, each was worth:
      <ul class="kv">${items}</ul>
      Each becomes its own series; this one keeps its history as the total.
    </div>`;
}

function numberBody(m: TrackedMetricRow, samples: TrackedSampleRow[]): string {
  const latest = samples[samples.length - 1];
  const previous = samples[samples.length - 2];
  const first = samples[0];
  const change = latest && previous ? latest.value - previous.value : 0;
  const overall = latest && first ? latest.value - first.value : 0;

  const chart = lineChart(
    samples.map((s) => ({ t: s.ts_ms, value: s.value })),
    {
      caption: `${m.label} over time`,
      format: (n) => quantity(n, m.unit),
      formatAxis: (n) => quantityAxis(n, m.unit),
      color: m.unit === 'copper' ? '#ffd166' : '#56d364',
    },
  );

  const recent = [...samples].reverse().slice(0, 12).map((s, i, arr) => {
    const prev = arr[i + 1];
    const diff = prev ? s.value - prev.value : null;
    return `<tr>
      <td class="l">${when(s.ts_ms)}</td>
      <td>${quantity(s.value, m.unit)}</td>
      <td>${diff === null ? '—' : `<span class="${diff > 0 ? 'up' : diff < 0 ? 'down' : 'sub'}">${delta(diff, m.unit)}</span>`}</td>
      <td>${num(s.instances)}</td>
    </tr>`;
  });

  return `
    ${cards([
      { k: 'current', v: latest ? quantity(latest.value, m.unit) : '—', lead: true },
      { k: 'since previous flush', v: previous ? delta(change, m.unit) : '—' },
      { k: 'since tracking began', v: first ? delta(overall, m.unit) : '—' },
      { k: 'samples', v: num(samples.length) },
    ])}
    ${section('series', chart, 'one point per SavedVariables flush')}
    ${section(
      'recent flushes',
      table(['when', 'value', 'change', 'values'], recent, { left: [0] }),
      'one row per SavedVariables flush · values is how many instances were summed',
    )}`;
}

function setBody(
  m: TrackedMetricRow,
  samples: TrackedSampleRow[],
  names: Map<number, string>,
  details: Map<number, { name: string; source: string }>,
): string {
  const latest = samples[samples.length - 1];
  const previous = samples[samples.length - 2];
  const current = parseMembers(latest?.members);
  const before = parseMembers(previous?.members);
  const diff = diffMembers(before, current);
  const equipment = looksLikeEquipment([...current, ...before].map((x) => x.k));
  const changedCount = diff.added.length + diff.removed.length + diff.changed.length;

  // The table lists the current set, plus anything that left since the previous flush — a piece of
  // gear that was replaced is the interesting event, and it would otherwise vanish from the page.
  const changedMap = new Map(diff.changed.map((c) => [c.k, c.from]));
  const addedKeys = new Set(diff.added.map((a) => a.k));
  const rows = [...current]
    .sort((a, b) => compareKeys(a.k, b.k))
    .map((member) => {
      const was = changedMap.get(member.k);
      // With a single sample nothing has a state yet: "new" would claim a change that did not happen.
      if (!previous) return memberRow(member, equipment, '<span class="sub">—</span>', names, details);
      const state = addedKeys.has(member.k)
        ? '<span class="pill ok">new</span>'
        : was
          ? `<span class="pill warn">was ${esc(equipment ? itemLabel(was, names) : was)}</span>`
          : '<span class="sub">same</span>';
      return memberRow(member, equipment, state, names, details);
    })
    .concat(diff.removed.map((member) => memberRow(member, equipment, '<span class="pill bad">removed</span>', names, details)));

  const recent = [...samples].reverse().slice(0, 12).map((s, i, arr) => {
    const prev = arr[i + 1];
    const d = prev ? diffMembers(parseMembers(prev.members), parseMembers(s.members)) : null;
    const summary = d
      ? [
          d.added.length ? `<span class="up">+${d.added.length}</span>` : '',
          d.changed.length ? `<span class="pill warn">~${d.changed.length}</span>` : '',
          d.removed.length ? `<span class="down">−${d.removed.length}</span>` : '',
        ]
          .filter(Boolean)
          .join(' ') || '<span class="sub">no change</span>'
      : '—';
    return `<tr>
      <td class="l">${when(s.ts_ms)}</td>
      <td>${num(parseMembers(s.members).length)}</td>
      <td class="l">${summary}</td>
    </tr>`;
  });

  return `
    ${cards([
      { k: equipment ? 'equipped' : 'members', v: latest ? num(current.length) : '—', lead: true },
      {
        k: 'changed at last flush',
        v: previous ? num(changedCount) : '—',
        hint: previous
          ? `${diff.added.length} new · ${diff.changed.length} swapped · ${diff.removed.length} gone`
          : undefined,
      },
      { k: 'samples', v: num(samples.length) },
      { k: 'last flush', v: latest ? ago(latest.ts_ms) : '—' },
    ])}
    ${section(
      equipment ? 'what is equipped' : 'current members',
      table(equipment ? ['slot', 'item', 'state'] : ['member', 'value', 'state'], rows, {
        left: [0, 1, 2],
        empty: 'Nothing in this set at the last flush.',
      }),
      previous ? 'state is compared with the previous flush' : 'no previous flush to compare with yet',
    )}
    ${section(
      'recent flushes',
      table(['when', 'members', 'change'], recent, { left: [0, 2] }),
      'one row per SavedVariables flush · + new · ~ swapped · − removed',
    )}
    ${
      equipment
        ? `<div class="sub" style="margin-top:10px">${nameCoverage(current, names)} Slot numbers are the
             client's inventory slots, so a swap is reported against the slot it happened in.</div>`
        : ''
    }`;
}

/** How many of the equipped items have a name, and what would fill the rest in. */
function nameCoverage(members: Member[], names: Map<number, string>): string {
  const ids = members.map((m) => itemIdFromString(m.v)).filter((id): id is number => id !== null);
  const named = ids.filter((id) => names.has(id)).length;
  if (ids.length === 0) return '';
  if (named === ids.length) return `All ${num(ids.length)} items named.`;
  const missing = ids.length - named;
  return `${num(named)} of ${num(ids.length)} items named (${num(missing)} unknown) — names are fetched once and
    cached. Fill the rest with <span class="mono">PORTALSTONE_ITEM_API</span> (any endpoint returning
    <span class="mono">{"name": "…"}</span> for <span class="mono">/{id}</span>) or with your own Blizzard
    client credentials: <span class="mono">PORTALSTONE_BNET_ID</span> and
    <span class="mono">PORTALSTONE_BNET_SECRET</span>.`;
}

function memberRow(
  member: Member,
  equipment: boolean,
  state: string,
  names: Map<number, string>,
  details: Map<number, { name: string; source: string }>,
): string {
  const key = equipment ? `${slotName(member.k)} <span class="sub">[${esc(member.k)}]</span>` : esc(member.k);
  const value = equipment ? itemLabel(member.v, names) : member.v;
  const id = equipment ? itemIdFromString(member.v) : null;
  const from = id === null ? undefined : details.get(id)?.source;
  const title = from ? ` title="name from ${esc(from)}"` : '';
  return `<tr><td class="l">${key}</td><td class="l mono"${title}>${esc(value)}</td><td class="l">${state}</td></tr>`;
}

/**
 * Saved queries shown here (the "Show on the Tracked page" option): latest value and a small line.
 * A breakdown lists its keys, minus hidden characters (the series catalog leaves those out).
 */
function queriesSection(ctx: Ctx): string {
  const queries = ctx.store.queries().filter((q) => (JSON.parse(q.surfaces) as string[]).includes('tracked'));
  if (queries.length === 0) return '';
  const series = listSeries(ctx.store, ctx.installs);
  const rows = queries.map((q) => {
    const unit = trackUnit(q.unit);
    const points = ctx.store
      .querySamples(q.id, null, 120)
      .filter((x) => x.value !== null)
      .map((x) => ({ t: x.ts_ms, value: x.value! }));
    const spark =
      (q.kind === 'number' || q.kind === 'breakdown') && points.length > 1
        ? lineChart(points, { width: 260, height: 64, format: (n) => formatUnit(n, unit), formatAxis: (n) => formatUnitAxis(n, unit), color: '#ffd166' })
        : '';
    const keys =
      q.kind === 'breakdown'
        ? series
            .filter((x) => x.id.startsWith(`query:${q.id}/`))
            .slice(0, 8)
            .map((x) => esc(x.characterName ?? x.label))
            .join(', ')
        : '';
    return `<tr>
      <td class="l"><a href="/query?id=${q.id}">${esc(q.name)}</a> <span class="pill">${esc(q.kind)}</span>
        <div class="sub mono">${esc(q.source_file)}</div>${keys ? `<div class="sub">${keys}</div>` : ''}</td>
      <td>${esc(latestText(ctx.store, q))}</td>
      <td class="spark">${spark}</td>
    </tr>`;
  });
  return section('queries', table(['query', 'latest', 'history'], rows, { left: [0] }), 'your own logic, recorded at every flush');
}
