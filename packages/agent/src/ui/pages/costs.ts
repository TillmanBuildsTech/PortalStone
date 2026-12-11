/**
 * Instance costs: what each raid, dungeon or battleground run cost in consumables.
 *
 * The list page shows every run with a cost, a bar per recent run split by consumable group, and
 * the totals. One run's page itemizes it: each item used, what it cost, which boss pull it went
 * into, and which purchases paid for it. Two bases: what the character paid (the oldest purchase
 * of each item that still had stock, falling back to the market price) and the market price now
 * (what replacing it would cost). Data sources are listed at the bottom, because the numbers are
 * only as good as what was recorded.
 */
import { buildCosts, type CharacterCosts, type CostsData } from '../../costs/data';
import {
  CATEGORIES,
  categoryOf,
  pullOf,
  runTotal,
  useCost,
  type Basis,
  type CategoryKey,
  type CostRun,
  type PricedUse,
} from '../../costs/model';
import type { Ctx } from '../context';
import { esc, num, quantity, when as whenAt, plural } from '../format';

/** Times in the PC's own zone: the agent runs on the player's machine. */
const when = (ms: number): string => whenAt(ms, -new Date(ms).getTimezoneOffset());
import { cards, emptyState, kindPill, metas, nameWithTags, page, section, table, withCharacter } from '../shell';

const STYLES = ['/assets/costs.css'];
const KIND_LABEL: Record<string, string> = { raid: 'Raids', dungeon: 'Dungeons', battleground: 'Battlegrounds' };
const CHART_RUNS = 12;

export interface CostsOptions {
  kind?: string | null;
  basis?: string | null;
}

function basisOf(v: string | null | undefined): Basis {
  return v === 'market' ? 'market' : 'paid';
}

const gold = (copper: number | null): string => (copper === null ? '—' : esc(quantity(copper, 'copper')));

interface Row {
  who: CharacterCosts;
  run: CostRun;
}

function scopeOf(ctx: Ctx): { name: string | null; guid: string | null } | null {
  return ctx.character ? { name: ctx.characterName, guid: ctx.characterGuid } : null;
}

export function renderCosts(ctx: Ctx, opts: CostsOptions = {}): string {
  const data = buildCosts(ctx.store, ctx.installs, scopeOf(ctx));
  const basis = basisOf(opts.basis);
  const kind = opts.kind && opts.kind in KIND_LABEL ? opts.kind : null;
  const all: Row[] = data.chars.flatMap((who) => who.runs.map((run) => ({ who, run })));
  all.sort((a, b) => b.run.startMs - a.run.startMs);
  const rows = kind ? all.filter((r) => r.run.kind === kind) : all;
  const showWho = data.chars.length > 1;

  const base = withCharacter('/costs', ctx.character);
  const href = (k: string | null, b: Basis): string => {
    const q = [k ? `kind=${k}` : '', b === 'market' ? 'basis=market' : ''].filter(Boolean).join('&');
    return q ? `${base}${base.includes('?') ? '&' : '?'}${q}` : base;
  };
  const pill = (on: boolean, link: string, label: string, count?: number): string =>
    `<a class="pill${on ? ' sel' : ''}" href="${esc(link)}"${on ? ' aria-current="true"' : ''}>${esc(label)}${
      count !== undefined ? ` <span class="sub">${num(count)}</span>` : ''
    }</a>`;
  const filters = `<div class="chars"><span class="lbl">Show</span>
      ${pill(kind === null, href(null, basis), 'All', all.length)}
      ${pill(kind === 'raid', href('raid', basis), 'Raids', all.filter((r) => r.run.kind === 'raid').length)}
      ${pill(kind === 'dungeon', href('dungeon', basis), 'Dungeons', all.filter((r) => r.run.kind === 'dungeon').length)}
      ${pill(kind === 'battleground', href('battleground', basis), 'Battlegrounds', all.filter((r) => r.run.kind === 'battleground').length)}
    </div>
    <div class="chars"><span class="lbl">Price by</span>
      ${pill(basis === 'paid', href(kind, 'paid'), 'What I paid')}
      ${pill(basis === 'market', href(kind, 'market'), 'Market now')}
    </div>`;

  const title = `<h1>Instance costs${ctx.character ? ` · ${esc(ctx.characterName ?? ctx.character)}` : ''}</h1>`;
  if (all.length === 0) {
    return page(
      'Instance costs',
      `${title}${metas(['consumables used in raids, dungeons and battlegrounds, priced from your purchases and the auction house'])}
      ${emptyState(emptyReason(data, ctx), 'The Sensor addon (1.1 or newer) logs both. Nothing else is required.')}
      ${sources(data)}`,
      { active: 'costs', ctx, scope: true, styles: STYLES },
    );
  }

  const totals = rows.map((r) => ({ ...r, t: runTotal(r.run, basis) }));
  const sum = totals.reduce((n, r) => n + r.t.copper, 0);
  const kills = totals.reduce((n, r) => n + r.t.kills, 0);
  const last = totals[0];
  const saved = rows.reduce((n, r) => n + savings(r.run), 0);

  const lead = last
    ? [
        {
          k: `Last run · ${last.run.zone}`,
          v: gold(last.t.copper),
          hint: last.t.kills ? `${plural(last.t.kills, 'boss', 'bosses')}` : undefined,
          lead: true,
        },
        // Battlegrounds (and runs with no log) have no boss kills: the average run says more there.
        kills
          ? { k: 'Per boss kill', v: gold(Math.round(sum / kills)), hint: `${num(kills)} kills` }
          : { k: 'Per run', v: gold(Math.round(sum / totals.length)), hint: 'no boss kills logged' },
        { k: `Total · ${plural(totals.length, 'run')}`, v: gold(sum), hint: `avg ${quantity(Math.round(sum / totals.length), 'copper')}` },
        ...(basis === 'paid' && saved > 0 ? [{ k: 'Paid under market', v: gold(saved), hint: 'vs buying it today' }] : []),
      ]
    : [];

  const chart = costChart(totals.slice(0, CHART_RUNS).reverse(), basis, data);
  const table_ = table(
    ['run', ...(showWho ? ['character'] : []), 'when', 'bosses killed', 'items used', 'cost', 'per boss', 'priced from'],
    totals.map(({ who, run, t }) => {
      const link = runHref(ctx, who, run, basis);
      const paidShare = t.units ? Math.round((t.paidUnits / t.units) * 100) : 0;
      const from =
        basis === 'market'
          ? 'market now'
          : paidShare === 100
            ? 'paid'
            : `paid ${paidShare}% · market ${100 - paidShare}%`;
      return `<tr>
        <td class="l">${nameWithTags(`<a href="${esc(link)}">${esc(run.zone)}</a>`, kindPill(run.kind))}</td>
        ${showWho ? `<td class="l">${esc(who.char.meta.name)}</td>` : ''}
        <td class="l">${when(run.startMs)}</td>
        <td>${run.bosses.length ? num(t.kills) : '—'}${
          run.bosses.length > t.kills ? `<div class="sub">${plural(run.bosses.length - t.kills, 'wipe')}</div>` : ''
        }</td>
        <td>${num(t.units)}</td>
        <td class="gold">${gold(t.copper)}${t.unpriced ? ` <span class="pill warn" title="items with no price">${num(t.unpriced)} unpriced</span>` : ''}</td>
        <td>${t.kills ? gold(Math.round(t.copper / t.kills)) : '—'}</td>
        <td class="l sub">${esc(from)}</td>
      </tr>`;
    }),
    { dense: true },
  );

  const body = `${title}
    ${metas([
      `${plural(rows.length, 'run')}`,
      showWho ? `${num(data.chars.length)} characters` : null,
      basis === 'paid' ? 'priced at what you paid, oldest purchase first' : 'priced at the auction house now',
    ])}
    ${filters}
    ${cards(lead)}
    ${section('Cost per run', chart, 'newest on the right')}
    ${section(kind ? KIND_LABEL[kind]! : 'Runs', table_)}
    ${sources(data)}`;
  return page('Instance costs', body, { active: 'costs', ctx, scope: true, styles: STYLES });
}

function emptyReason(data: CostsData, ctx: Ctx): string {
  if (data.sensorState === 'missing') return 'The PortalStone Sensor addon is not installed, so there is no purchase or use log yet.';
  if (data.ledgerChars === 0)
    return 'No consumables logged yet. Update the Sensor addon, then drink a potion or eat in a dungeon, raid or battleground and log out (or /reload).';
  if (ctx.character) return 'Nothing logged in a dungeon, raid or battleground for this character yet.';
  return 'Consumables are logged, but none were used in a dungeon, raid or battleground yet.';
}

/** How much less this run cost at what was paid than at today's market, where both are known. */
function savings(run: CostRun): number {
  let n = 0;
  for (const p of run.uses) {
    if (p.marketEach === null || p.paidUnits === 0) continue;
    n += p.marketEach * p.paidUnits - p.paidCopper;
  }
  return Math.max(0, Math.round(n));
}

function runHref(ctx: Ctx, who: CharacterCosts, run: CostRun, basis: Basis): string {
  const q = `run=${encodeURIComponent(run.key)}&who=${encodeURIComponent(who.char.key)}${basis === 'market' ? '&basis=market' : ''}`;
  return `/costs/run?${q}${ctx.charQuery ? `&${ctx.charQuery.replace(/^[?&]/, '')}` : ''}`;
}

function itemName(data: CostsData, id: number): string {
  return data.items.get(id)?.name ?? `Item ${id}`;
}

function byCategory(run: CostRun, basis: Basis, data: CostsData): Record<CategoryKey, number> {
  const out = { flask: 0, potion: 0, elixir: 0, enhance: 0 } as Record<CategoryKey, number>;
  for (const p of run.uses) out[categoryOf(data.items.get(p.use.itemId)?.subclass)] += useCost(p, basis) ?? 0;
  return out;
}

function costChart(runs: (Row & { t: ReturnType<typeof runTotal> })[], basis: Basis, data: CostsData): string {
  const max = Math.max(1, ...runs.map((r) => r.t.copper));
  const bars = runs
    .map(({ run, t }) => {
      const parts = byCategory(run, basis, data);
      const segs = CATEGORIES.map((c) => {
        const h = (parts[c.key] / max) * 100;
        return h > 0 ? `<i style="height:${h.toFixed(2)}%;background:${c.color}" title="${esc(c.label)}: ${esc(quantity(Math.round(parts[c.key]), 'copper'))}"></i>` : '';
      }).join('');
      return `<div class="cost-bar"><span class="cost-v">${gold(t.copper)}</span><div class="cost-stack">${segs}</div>
        <span class="cost-x">${esc(shortDate(run.startMs))}<br>${esc(short(run.zone))}</span></div>`;
    })
    .join('');
  const legend = CATEGORIES.map((c) => `<span><i style="background:${c.color}"></i>${esc(c.label)}</span>`).join('');
  return `<div class="cost-chart" role="img" aria-label="Cost per run, split by consumable group">${bars}</div><div class="cost-legend">${legend}</div>`;
}

function shortDate(ms: number): string {
  return new Date(ms).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
}

/** The narrow chart labels: "Blackwing Lair" reads as "Blackwing"; short names stay whole. */
function short(zone: string): string {
  if (zone.length <= 12) return zone;
  return zone.split(/\s+/).find((w) => !/^(the|of)$/i.test(w)) ?? zone;
}

function sources(data: CostsData): string {
  const book = data.book;
  const house = data.chars.find((c) => c.house)?.house ?? book.houses[0] ?? null;
  const buys = data.chars.reduce((n, c) => n + c.char.buys.length, 0);
  const uses = data.chars.reduce((n, c) => n + c.char.uses.length, 0);
  const auc =
    book.state === 'ok' && house
      ? `<b>Auctionator</b>: ${num(house.items.size)} items priced for ${esc(house.key)}${
          house.lastScanMs ? `, last scan ${esc(shortDate(house.lastScanMs))}` : ''
        }. Items it has not seen use the last price you paid.`
      : book.state === 'missing'
        ? '<b>Auctionator</b>: not installed. Market prices fall back to the last price you paid. Any Auctionator scan adds prices.'
        : `<b>Auctionator</b>: could not read its file (${esc(book.reason ?? 'unknown')}).`;
  return section(
    'Where the numbers come from',
    `<ul class="cost-sources">
      <li><b>Purchase log</b> (Sensor addon): ${plural(buys, 'purchase')} from vendors and the auction house, with what you paid.</li>
      <li><b>Use log</b> (Sensor addon): ${plural(uses, 'consumable')} used, each with the time and instance.</li>
      <li>${auc}</li>
      <li><b>Combat log</b>: places each use on a boss pull when the run was logged.</li>
    </ul>`,
  );
}

// ------------------------------------------------------------------- one run ---

export function renderCostRun(ctx: Ctx, key: string, who: string, basisParam: string | null): string | null {
  const data = buildCosts(ctx.store, ctx.installs, null);
  const owner = data.chars.find((c) => c.char.key === who);
  const run = owner?.runs.find((r) => r.key === key);
  if (!owner || !run) return null;
  const basis = basisOf(basisParam);
  const t = runTotal(run, basis);
  const other = basis === 'paid' ? 'market' : 'paid';
  const otherTotal = runTotal(run, other);

  // Items: one row per item, in cost order.
  const perItem = new Map<number, PricedUse[]>();
  for (const p of run.uses) perItem.set(p.use.itemId, [...(perItem.get(p.use.itemId) ?? []), p]);
  const items = [...perItem.entries()]
    .map(([id, list]) => {
      const units = list.reduce((n, p) => n + p.use.count, 0);
      const paidUnits = list.reduce((n, p) => n + p.paidUnits, 0);
      const paidCopper = list.reduce((n, p) => n + p.paidCopper, 0);
      const costs = list.map((p) => useCost(p, basis));
      const cost = costs.every((c) => c === null) ? null : costs.reduce<number>((n, c) => n + (c ?? 0), 0);
      return { id, units, paidUnits, paidEach: paidUnits ? paidCopper / paidUnits : null, market: list[0]!.marketEach, last: list[0]!.lastPaidEach, cost };
    })
    .sort((a, b) => (b.cost ?? -1) - (a.cost ?? -1));
  const itemRows = items.map((i) => {
    const cat = CATEGORIES.find((c) => c.key === categoryOf(data.items.get(i.id)?.subclass))!;
    const unpaid = i.units - i.paidUnits;
    return `<tr>
      <td class="l"><span class="cost-dot" style="background:${cat.color}" title="${esc(cat.label)}"></span>${esc(itemName(data, i.id))}</td>
      <td>${num(i.units)}</td>
      <td>${i.paidEach !== null ? gold(Math.round(i.paidEach)) : '—'}${
        unpaid > 0 ? `<div class="sub">${plural(unpaid, 'had', 'had')} no purchase</div>` : ''
      }</td>
      <td>${i.market !== null ? gold(i.market) : i.last !== null ? `${gold(i.last)} <span class="sub">last paid</span>` : '—'}</td>
      <td class="gold">${gold(i.cost === null ? null : Math.round(i.cost))}</td>
    </tr>`;
  });
  const itemTable = table(['item', 'used', 'paid each', 'market now', 'cost'], itemRows, { dense: true });

  // Boss pulls: potions and runes go to the pull they were used in; the rest is the whole run.
  let byBoss = '';
  if (run.bosses.length) {
    const pulls = run.bosses.map((b) => ({ b, copper: 0 }));
    let between = 0;
    for (const p of run.uses) {
      const c = useCost(p, basis) ?? 0;
      const pull = pullOf(run, p.use.atMs);
      const slot = pull ? pulls.find((x) => x.b === pull) : undefined;
      if (slot) slot.copper += c;
      else between += c;
    }
    const max = Math.max(1, ...pulls.map((x) => x.copper));
    byBoss = section(
      'Cost by boss pull',
      table(
        ['pull', 'cost'],
        [
          ...pulls.map(
            (x) => `<tr><td class="l">${esc(x.b.name)}${x.b.killed ? '' : ' <span class="pill bad">wipe</span>'}</td>
            <td>${gold(Math.round(x.copper))}<span class="meter"><i style="width:${((x.copper / max) * 100).toFixed(1)}%;background:#5b93e6"></i></span></td></tr>`,
          ),
          `<tr><td class="l sub">Between pulls (flasks, elixirs, food, oils)</td><td>${gold(Math.round(between))}</td></tr>`,
        ],
      ),
      'what was used during each fight',
    );
  }

  // Purchases that paid for this run, oldest first.
  const ids = new Set(run.uses.map((p) => p.use.itemId));
  const lots = owner.char.buys.filter((b) => ids.has(b.itemId) && b.atMs <= run.endMs).slice(-12);
  const lotTable = lots.length
    ? table(
        ['purchase', 'when', 'from', 'paid', 'each'],
        lots.map(
          (b) => `<tr><td class="l">${esc(itemName(data, b.itemId))} × ${num(b.count)}</td><td class="l">${when(b.atMs)}</td>
          <td class="l">${b.source === 'ah' ? 'auction house' : b.source === 'vendor' ? 'vendor' : esc(b.source)}</td>
          <td>${gold(b.copper)}</td><td>${gold(Math.round(b.copper / b.count))}</td></tr>`,
        ),
        { dense: true },
      )
    : emptyState('No purchases of these items on record. They are priced from the market, or the last price you paid.');

  const unpaid = run.uses.reduce((n, p) => n + (p.use.count - p.paidUnits), 0);
  const base = `/costs/run?run=${encodeURIComponent(run.key)}&who=${encodeURIComponent(who)}`;
  const body = `<p class="sub"><a href="${esc(withCharacter('/costs', ctx.character))}">Instance costs</a> / ${esc(run.zone)}</p>
    <h1>${esc(run.zone)}${kindPill(run.kind)}</h1>
    ${metas([
      esc(owner.char.meta.name),
      when(run.startMs),
      run.bosses.length ? `${plural(t.kills, 'boss', 'bosses')} killed` : null,
      run.bosses.length > t.kills ? plural(run.bosses.length - t.kills, 'wipe') : null,
      run.segmentId !== null ? `<a href="/run?id=${run.segmentId}">open the run</a>` : 'from the addon log (no combat log for this run)',
    ])}
    <div class="chars"><span class="lbl">Price by</span>
      <a class="pill${basis === 'paid' ? ' sel' : ''}" href="${esc(base)}">What I paid</a>
      <a class="pill${basis === 'market' ? ' sel' : ''}" href="${esc(`${base}&basis=market`)}">Market now</a></div>
    ${cards([
      { k: basis === 'paid' ? 'What I paid' : 'Market now', v: gold(t.copper), lead: true },
      { k: other === 'paid' ? 'What I paid' : 'Market now', v: gold(otherTotal.copper) },
      { k: 'Per boss kill', v: t.kills ? gold(Math.round(t.copper / t.kills)) : '—' },
      { k: 'Items used', v: num(t.units) },
    ])}
    ${
      unpaid > 0 && basis === 'paid'
        ? `<div class="notice warn">${plural(unpaid, 'item')} had no purchase on record (crafted, looted, traded, or bought before the addon logged purchases). They are priced from the market, or the last price you paid.</div>`
        : ''
    }
    ${section('What was used', itemTable)}
    ${byBoss}
    ${section('Purchases these came from', lotTable, 'oldest is used first')}`;
  return page(`${run.zone} costs`, body, { active: 'costs', ctx, styles: STYLES });
}
