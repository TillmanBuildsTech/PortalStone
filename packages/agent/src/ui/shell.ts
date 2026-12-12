/**
 * Page shell and the small pieces every page shares.
 *
 * One header, one nav, one set of cards/tables/pills, so a change to the look happens in one place
 * instead of five. Styles are inline in the document: no bundler, no build step, no CDN.
 */
import { ago, dur, esc, num, plural } from './format';
import type { Ctx } from './context';
import { VERSION } from '../../../core/src/version';
import type { UpdateState } from '../update';
import { BACKDROP_CSS, bodyAttrs } from './backdrop';

export type NavKey =
  | 'sessions'
  | 'dashboards'
  | 'scorecards'
  | 'runs'
  | 'pvp'
  | 'people'
  | 'addons'
  | 'sensor'
  | 'tracked'
  | 'connect'
  | 'appearance'
  | 'diagnostics'
  | 'costs';

/**
 * Line icons for the nav, drawn here on a 24-unit grid (original marks, no icon font, no network).
 * Each is the inner markup of a stroked <svg>; `icon()` wraps it.
 */
const ICONS: Record<NavKey | 'more', string> = {
  // an hourglass: time played
  sessions: '<path d="M7 3h10M7 21h10M8 3c0 5 8 6 8 9s-8 4-8 9M16 3c0 5-8 6-8 9s8 4 8 9"/>',
  // a portal arch: instanced runs
  runs: '<path d="M5 21V10a7 7 0 0 1 14 0v11"/><path d="M3 21h18"/><path d="M9 21v-9a3 3 0 0 1 6 0v9"/>',
  // crossed blades
  pvp: '<path d="M4 4l9.5 9.5M20 4l-9.5 9.5"/><path d="M4 4h3.5M4 4v3.5M20 4h-3.5M20 4v3.5"/><path d="M8 17l-3 3M16 17l3 3M6.5 15.5l2 2M17.5 15.5l-2 2"/>',
  // two heads
  people: '<circle cx="9" cy="8" r="3.2"/><path d="M3 20c.6-3.6 3-5.6 6-5.6s5.4 2 6 5.6"/><path d="M15.5 5.2a3 3 0 0 1 0 5.6M17.5 14.8c1.8.7 3 2.4 3.5 5.2"/>',
  // a grid of tiles
  dashboards: '<rect x="3.5" y="3.5" width="7" height="9" rx="1.5"/><rect x="13.5" y="3.5" width="7" height="5" rx="1.5"/><rect x="13.5" y="11.5" width="7" height="9" rx="1.5"/><rect x="3.5" y="15.5" width="7" height="5" rx="1.5"/>',
  // a medal on its ribbon
  scorecards: '<path d="M8 3l2.5 6M16 3l-2.5 6"/><circle cx="12" cy="15" r="5.5"/><path d="M12 12.4l.9 1.8 2 .3-1.45 1.4.35 2-1.8-.95-1.8.95.35-2-1.45-1.4 2-.3z"/>',
  // a coin purse: what runs cost
  costs: '<path d="M8.5 7.5h7l-1.2-3.2a.8.8 0 0 0-.75-.55h-3.1a.8.8 0 0 0-.75.55z"/><path d="M8.5 7.5C5.5 9.5 4 12.6 4 15.5 4 18.5 6.5 20.5 12 20.5s8-2 8-5c0-2.9-1.5-6-4.5-8"/><path d="M12 11v6M10.3 12.6c0-.8.8-1.3 1.7-1.3s1.7.5 1.7 1.2c0 1.6-3.4 1-3.4 2.6 0 .7.8 1.2 1.7 1.2s1.7-.5 1.7-1.3"/>',
  // a rising line
  tracked: '<path d="M3 17l5-5 4 3 8-8"/><path d="M15 7h5v5"/>',
  // a puzzle piece
  addons: '<path d="M5 8h3.5a2 2 0 1 1 4 0H16v3.5a2 2 0 1 1 0 4V19H5z"/>',
  // radar sweep
  sensor: '<circle cx="12" cy="12" r="8.5"/><circle cx="12" cy="12" r="4.5"/><path d="M12 12l6-6"/><circle cx="12" cy="12" r="1" fill="currentColor"/>',
  // a phone
  connect: '<rect x="7" y="2.8" width="10" height="18.4" rx="2.2"/><path d="M11 17.5h2"/>',
  // a painter's palette
  appearance: '<path d="M12 3.5a8.5 8.5 0 1 0 0 17c1.4 0 2-1 1.6-2.1-.5-1.3.4-2.4 1.8-2.4H18a2.5 2.5 0 0 0 2.5-2.6C20.3 8 16.6 3.5 12 3.5z"/><circle cx="7.8" cy="11" r="1.1"/><circle cx="10.5" cy="7.5" r="1.1"/><circle cx="14.8" cy="7.8" r="1.1"/>',
  // a pulse line
  diagnostics: '<path d="M3 12h4l2.5-6 4 12 2.5-6H21"/>',
  more: '<path d="M4 7h16M4 12h16M4 17h16"/>',
};

export function icon(name: keyof typeof ICONS, cls = 'ico'): string {
  return `<svg class="${cls}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[name]}</svg>`;
}

interface NavItem {
  key: NavKey;
  href: string;
  label: string;
  /** a short label for the phone tab bar, when the full one does not fit */
  short?: string;
}

/**
 * The nav, in three groups that read top to bottom as "what you played", "what you watch", and
 * "how it is wired up". The first group is what most visits are for, so it leads.
 */
const NAV_GROUPS: { title: string; items: NavItem[] }[] = [
  {
    title: 'Play',
    items: [
      { key: 'sessions', href: '/', label: 'Sessions' },
      { key: 'runs', href: '/runs', label: 'Runs' },
      { key: 'pvp', href: '/pvp', label: 'PvP' },
      { key: 'people', href: '/people', label: 'People' },
    ],
  },
  {
    title: 'Insights',
    items: [
      { key: 'dashboards', href: '/dashboards', label: 'Dashboards', short: 'Boards' },
      { key: 'scorecards', href: '/scorecards', label: 'Scorecards', short: 'Scores' },
      { key: 'costs', href: '/costs', label: 'Instance costs', short: 'Costs' },
      { key: 'tracked', href: '/tracked', label: 'Tracked' },
    ],
  },
  {
    title: 'Setup',
    items: [
      { key: 'addons', href: '/addons', label: 'Addons' },
      { key: 'sensor', href: '/sensor', label: 'Sensor' },
      { key: 'connect', href: '/connect', label: 'Connect a phone' },
      { key: 'appearance', href: '/appearance', label: 'Appearance' },
      { key: 'diagnostics', href: '/diagnostics', label: 'Diagnostics' },
    ],
  },
];

const NAV: NavItem[] = NAV_GROUPS.flatMap((g) => g.items);

/** The phone tab bar: the four places most visits go, then "More" for the rest. */
const TABS: NavKey[] = ['sessions', 'runs', 'pvp', 'dashboards'];

/**
 * A stable anchor for one log file's row on the diagnostics page, so the header's error chip can
 * link straight to the failing log rather than the top of a long page.
 */
export function logAnchor(path: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < path.length; i++) {
    h ^= path.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return `log-${h.toString(16)}`;
}

/** The file name of a log path, whichever slash the OS used. */
export function baseName(path: string): string {
  return path.split(/[\\/]/).pop() || path;
}

const CSS = `
:root {
  color-scheme: dark;
  /* Stone & gold: a dark Warcraft frame lit by torchlight, data still reads first. */
  --bg: #0a0b0d; --panel: #14130f; --panel-2: #1c190f; --line: #3a3322; --line-soft: #221f16;
  --ink: #e7ddc8; --ink-strong: #fbf3df; --ink-dim: #a79c83; --ink-faint: #766d58;
  --accent: #c8aa6e; --accent-bright: #f0d98a; --accent-dim: #8a7752;
  --good: #5fcf6b; --bad: #ff6b61; --warn: #ffb454; --raid: #c79bff; --mana: #6ea8fe;
  --radius: 9px;
  --font-body: ui-sans-serif, -apple-system, "Segoe UI", Roboto, "Helvetica Neue", sans-serif;
  --font-display: "Trajan Pro", "Cinzel", Constantia, "Palatino Linotype", "Book Antiqua", Georgia, serif;
}
* { box-sizing: border-box; }
html { -webkit-text-size-adjust: 100%; }
body { margin: 0; background: var(--bg); color: var(--ink);
  font: 14px/1.5 ui-sans-serif, -apple-system, "Segoe UI", Roboto, "Helvetica Neue", sans-serif; }
a { color: var(--accent); text-decoration: none; }
a:hover { text-decoration: underline; }
a:focus-visible, button:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; border-radius: 4px; }

header { position: sticky; top: 0; z-index: 30; background: rgba(11,15,20,.92);
  border-bottom: 1px solid var(--line); backdrop-filter: blur(6px); }
.bar { max-width: 1180px; margin: 0 auto; padding: 0 18px; height: 52px; min-width: 0;
  display: flex; align-items: center; gap: 14px; }
.brand { color: var(--ink-strong); font-weight: 650; letter-spacing: .01em; font-size: 15px;
  display: flex; align-items: center; gap: 8px; }
.brand:hover { text-decoration: none; }
.brand i { width: 8px; height: 8px; border-radius: 50%; background: var(--accent);
  box-shadow: 0 0 0 3px rgba(110,168,254,.15); display: inline-block; }

/* The menu toggle: a hamburger that opens the slide-out drawer. Pure CSS — a hidden checkbox
 * drives the drawer and the scrim through sibling selectors, so every page gets a working menu
 * with no script, and each full page load starts with the drawer closed. The checkbox keeps real
 * opacity:0 placement (not display:none) so it stays keyboard-focusable and toggles with space. */
.nav-toggle { position: absolute; width: 1px; height: 1px; opacity: 0; pointer-events: none; margin: 0; }
.hamburger { display: inline-flex; flex-direction: column; justify-content: center; gap: 4px;
  width: 36px; height: 34px; padding: 0 7px; border-radius: 7px; cursor: pointer; flex: 0 0 auto;
  border: 1px solid transparent; }
.hamburger:hover { border-color: var(--line); background: var(--panel-2); }
.hamburger span { display: block; height: 2px; width: 100%; background: var(--ink); border-radius: 2px;
  transition: transform .22s ease, opacity .18s ease; }
.nav-toggle:focus-visible ~ header .hamburger { outline: 2px solid var(--accent); outline-offset: 2px; }
.nav-toggle:checked ~ header .hamburger span:nth-child(1) { transform: translateY(6px) rotate(45deg); }
.nav-toggle:checked ~ header .hamburger span:nth-child(2) { opacity: 0; }
.nav-toggle:checked ~ header .hamburger span:nth-child(3) { transform: translateY(-6px) rotate(-45deg); }

/* The slide-out drawer holds every section link, off-canvas to the left until the hamburger opens
 * it. It works the same at every screen size — the nav links live here, never on the top bar. */
nav { position: fixed; top: 0; left: 0; z-index: 40; height: 100vh; height: 100dvh;
  width: min(84vw, 288px); display: flex; flex-direction: column; background: var(--panel);
  border-right: 1px solid var(--line); box-shadow: 6px 0 30px -10px rgba(0,0,0,.7);
  transform: translateX(-100%); transition: transform .24s ease; overflow-y: auto;
  overscroll-behavior: contain; }
.nav-toggle:checked ~ nav { transform: translateX(0); }
/* The update dot: a small red badge over the Diagnostics icon (and the hamburger / More tab). */
.ico-wrap { position: relative; display: inline-flex; flex: 0 0 auto; }
.hamburger { position: relative; }
.nav-dot { position: absolute; top: -3px; right: -4px; width: 9px; height: 9px; border-radius: 50%;
  background: #e5372b; box-shadow: 0 0 0 2px var(--panel), 0 0 6px rgba(229,55,43,.7); pointer-events: none; }
.hamburger .nav-dot { top: 2px; right: 1px; box-shadow: 0 0 0 2px var(--bg); }
.tabbar .nav-dot { box-shadow: 0 0 0 2px #120f0b; }
.row-tags { display: flex; flex-wrap: wrap; gap: 4px; margin-top: 3px; line-height: 1.5; }
.row-tags .pill { margin: 0; }
td div.sub { font-size: 11.5px; line-height: 1.35; }
.sr-only { position: absolute; width: 1px; height: 1px; padding: 0; margin: -1px; overflow: hidden;
  clip: rect(0,0,0,0); white-space: nowrap; border: 0; }
.nav-head { display: flex; align-items: center; justify-content: space-between; height: 52px;
  padding: 0 12px 0 20px; border-bottom: 1px solid var(--line-soft); flex: 0 0 auto; }
.nav-title { font-size: 11px; text-transform: uppercase; letter-spacing: .09em; color: var(--ink-faint); }
.nav-close { display: inline-flex; align-items: center; justify-content: center; width: 32px; height: 32px;
  border-radius: 7px; cursor: pointer; color: var(--ink-dim); font-size: 15px; line-height: 1; }
.nav-close:hover { background: var(--panel-2); color: var(--ink); }
nav a { color: var(--ink-dim); display: flex; align-items: center; gap: 10px; padding: 12px 20px;
  font-size: 14px; border-left: 3px solid transparent; }
nav a:hover { color: var(--ink); background: var(--panel-2); text-decoration: none; }
nav a.on { color: var(--ink-strong); border-left-color: var(--accent); background: var(--panel-2); }

/* The scrim dims the page behind an open drawer; clicking it (it is a label for the toggle) closes
 * the menu, as does clicking any link or the ✕. */
.nav-scrim { position: fixed; inset: 0; z-index: 35; background: rgba(0,0,0,.5); opacity: 0;
  pointer-events: none; transition: opacity .24s ease; }
.nav-toggle:checked ~ .nav-scrim { opacity: 1; pointer-events: auto; }

.hdr-right { margin-left: auto; display: flex; align-items: center; gap: 16px; min-width: 0; }
.status { color: var(--ink-faint); font-size: 12px; display: flex;
  align-items: center; gap: 10px; }
.status .live { color: var(--good); }
/* The character switcher: one dropdown in the frame, on every page that sums characters, so the
 * chosen character follows you instead of being re-picked per page. */
.who { display: flex; align-items: center; gap: 7px; min-width: 0; }
.who-label { color: var(--ink-faint); font-size: 10.5px; text-transform: uppercase;
  letter-spacing: .07em; white-space: nowrap; }
.who select { background: var(--panel-2); border: 1px solid var(--line); color: var(--ink);
  border-radius: 6px; padding: 5px 9px; font: inherit; font-size: 12.5px; max-width: 220px;
  text-overflow: ellipsis; cursor: pointer; }
.who select:focus { border-color: var(--accent); outline: none; }

main { max-width: 1180px; margin: 0 auto; padding: 26px 22px 72px; }
h1 { font-size: 21px; line-height: 1.3; margin: 0 0 4px; color: var(--ink-strong); font-weight: 650;
  letter-spacing: -.01em; }
h2 { font-size: 12px; margin: 30px 0 10px; color: var(--ink-dim); font-weight: 600;
  text-transform: uppercase; letter-spacing: .08em; display: flex; align-items: baseline; gap: 10px; }
h2 .hint { text-transform: none; letter-spacing: 0; font-weight: 400; color: var(--ink-faint);
  font-size: 12px; }
.sub { color: var(--ink-dim); font-size: 12.5px; }
.sub a { color: var(--ink-dim); text-decoration: underline; text-decoration-color: var(--line); }
.sub a:hover { color: var(--accent); }
.metas { display: flex; flex-wrap: wrap; gap: 4px 14px; color: var(--ink-dim); font-size: 12.5px;
  align-items: baseline; }
.metas .sep { color: var(--ink-faint); }

.cards { display: grid; grid-template-columns: repeat(auto-fit, minmax(128px, 1fr)); gap: 9px;
  margin: 16px 0 4px; }
.card { background: var(--panel); border: 1px solid var(--line-soft); border-radius: var(--radius);
  padding: 9px 12px 10px; }
.card .k { color: var(--ink-faint); font-size: 10.5px; text-transform: uppercase;
  letter-spacing: .07em; line-height: 1.3; overflow-wrap: anywhere; }
/* Something to the side: anything that scrolls sideways fades out at the edge that has more, so a
 * cut-off column reads as "swipe" rather than "missing". The class is kept current by the script
 * at the end of the page. */
.scroll.more-r, .chart.more-r, .chart-scroll.more-r {
  -webkit-mask-image: linear-gradient(90deg, #000 calc(100% - 36px), transparent);
  mask-image: linear-gradient(90deg, #000 calc(100% - 36px), transparent); }
.chart.more-l, .chart-scroll.more-l {
  -webkit-mask-image: linear-gradient(90deg, transparent, #000 36px);
  mask-image: linear-gradient(90deg, transparent, #000 36px); }
.chart.more-l.more-r, .chart-scroll.more-l.more-r {
  -webkit-mask-image: linear-gradient(90deg, transparent, #000 36px, #000 calc(100% - 36px), transparent);
  mask-image: linear-gradient(90deg, transparent, #000 36px, #000 calc(100% - 36px), transparent); }
.card .v { font-size: 18px; color: var(--ink-strong); font-variant-numeric: tabular-nums;
  line-height: 1.35; }
.card .v small { font-size: 11.5px; color: var(--ink-faint); font-weight: 400; letter-spacing: 0; }
.card.lead { border-color: #24384f; background: linear-gradient(180deg, #131c27, var(--panel)); }
.card.lead .v { color: #cfe3ff; }

.scroll { overflow-x: auto; -webkit-overflow-scrolling: touch; }
table { width: 100%; border-collapse: collapse; font-variant-numeric: tabular-nums; }
th, td { text-align: right; padding: 7px 10px; border-bottom: 1px solid var(--line-soft);
  white-space: nowrap; }
th { color: var(--ink-faint); font-weight: 500; font-size: 10.5px; text-transform: uppercase;
  letter-spacing: .06em; background: var(--bg); }
td.l, th.l { text-align: left; }
tbody tr:hover { background: var(--panel); }
tbody tr.live td { color: var(--good); }
tbody tr.total td { border-top: 1px solid var(--line); }
tbody tr.total td, tfoot td { color: var(--ink-strong); }
td.wrap { white-space: normal; }

/* A dense table: many columns, read by scanning numbers.
 *
 * The nowrap rule on every cell sets a table's minimum width to the sum of its longest
 * unbroken strings, which is how a 13-column session list ends up wider than the page and scrolls
 * sideways. Here cells wrap instead, so the table shrinks to the container and a long character
 * name breaks rather than pushing the last column out of view. Numbers stay on one line because
 * they have no spaces in them, and the tight padding buys back the room the meter used to take. */
table.dense th, table.dense td { padding: 6px 7px; white-space: normal; }
table.dense td { overflow-wrap: normal; word-break: normal; }
table.dense td .pill, table.dense td .sub, table.dense td:not(.l) { white-space: nowrap; }
.pill.sel .sub { color: #5a4520; }
a.pill:hover { text-decoration: none; }
table.dense th { letter-spacing: .04em; }
table.dense .meter { width: 46px; margin-top: 3px; }
table.dense td.num, table.dense th.num { white-space: nowrap; }
.mono { font-family: ui-monospace, SFMono-Regular, Consolas, monospace; font-size: 11.5px; }

.pill { display: inline-block; padding: 0 7px; border-radius: 999px; font-size: 11px;
  border: 1px solid var(--line); color: var(--ink-dim); vertical-align: 1px; background: var(--panel); }
.pill.dungeon { color: var(--accent); border-color: #24384f; }
.pill.raid { color: var(--raid); border-color: #3a2a54; }
.pill.battleground { color: var(--warn); border-color: #4a3524; }
.pill.city { color: var(--ink-dim); }
.pill.spec { color: #a99ade; border-color: #332e46; border-style: dashed; }
.pill.ok { color: var(--good); border-color: #22402b; }
.pill.sel { color: var(--ink-strong); border-color: #2c5480; background: #16202c; }
.chars { display: flex; flex-wrap: wrap; gap: 6px; align-items: baseline; margin: 12px 0 0; }
.chars .lbl { color: var(--ink-faint); font-size: 10.5px; text-transform: uppercase;
  letter-spacing: .07em; margin-right: 2px; }
.pill.bad { color: var(--bad); border-color: #4a2b2b; }
.pill.warn { color: var(--warn); border-color: #4a3524; }

.meter { display: block; height: 4px; width: 74px; background: #1b232d; border-radius: 3px;
  overflow: hidden; margin-left: auto; }
.meter i { display: block; height: 4px; border-radius: 3px; }
td .meter { margin-top: 4px; }

.chart { margin: 4px 0 2px; }
.chart svg { width: 100%; height: auto; display: block; overflow: visible; }
.chart-scroll { overflow-x: auto; }
.chart-scroll svg { width: 100%; height: auto; display: block; }
.chart-scroll a:hover rect { opacity: 1; }
svg .grid { stroke: #1c2530; stroke-width: 1; }
svg .baseline { stroke: var(--line); stroke-width: 1.5; }
svg .axis-label { fill: var(--ink-faint); font-size: 10px; }
svg .bar-label { fill: var(--ink-dim); font-size: 9.5px; }
svg .row-label { fill: var(--ink-dim); font-size: 11.5px; }
svg a:hover .row-label { fill: var(--accent); }
svg .pie-label { fill: var(--ink-dim); font-size: 10px; }
svg .pie-value { fill: var(--ink-strong); font-size: 10px; font-variant-numeric: tabular-nums; }
svg .pie-total { fill: var(--ink-strong); font-size: 15px; font-weight: 600; }
svg .pie-caption { fill: var(--ink-faint); font-size: 9px; text-transform: uppercase; letter-spacing: .08em; }

/* A dashboard is a grid of cards (see /assets/dashboard.css for the gridstack skin). */
.dash-card { background: var(--panel); border: 1px solid var(--line-soft); border-radius: var(--radius);
  padding: 12px 14px 10px; min-width: 0; display: flex; flex-direction: column; min-height: 0; }
.dash-hd { display: flex; align-items: baseline; gap: 8px; min-width: 0; }
.dash-hd .t { color: var(--ink-strong); font-size: 13px; font-weight: 600; min-width: 0;
  overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.dash-hd form { display: inline; }
.dash-stat { font-size: 32px; line-height: 1.15; color: var(--ink-strong);
  font-variant-numeric: tabular-nums; margin: 12px 0 4px; }
.dash-note { color: var(--ink-faint); font-size: 11.5px; margin-top: auto; padding-top: 8px; }
.series-legend { list-style: none; margin: 6px 0 0; padding: 0; display: flex; flex-wrap: wrap; gap: 4px 16px; font-size: 12px; }
.series-legend li { display: flex; gap: 6px; align-items: center; min-width: 0; }
.series-legend i, i.swatch { display: inline-block; width: 10px; height: 10px; border-radius: 2px; flex: none; }
.series-legend .n { color: var(--ink-dim); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.series-legend .v { color: var(--ink-strong); font-variant-numeric: tabular-nums; }
fieldset.compare-pick { border: 1px solid var(--line-soft); border-radius: 8px; padding: 8px 12px; margin: 0 0 12px; max-height: 280px; overflow: auto; }
fieldset.compare-pick[data-idle] { opacity: .6; }
fieldset.compare-pick legend { font-size: 12px; color: var(--ink-dim); padding: 0 4px; }
fieldset.compare-pick .addon-group { margin: 4px 0 8px; }
fieldset.compare-pick label.check { display: block; margin: 3px 0; font-size: 13px; }
.dash-text { font-size: 20px; line-height: 1.3; color: var(--ink-strong); margin: 12px 0 4px; overflow-wrap: anywhere; }
.form { display: flex; flex-wrap: wrap; gap: 14px; align-items: flex-end; margin: 14px 0; }
.field { display: flex; flex-direction: column; gap: 5px; min-width: 0; }
.field > label { color: var(--ink-faint); font-size: 10.5px; text-transform: uppercase;
  letter-spacing: .07em; }
.field input[type="text"], .field select { background: var(--panel-2); border: 1px solid var(--line);
  color: var(--ink); border-radius: 6px; padding: 7px 9px; font: inherit; min-width: 180px; }
.field input[type="text"]:focus, .field select:focus { border-color: #2c5480; outline: none; }
button.primary { background: #1b3a5f; border: 1px solid #2c5480; color: #cfe3ff; border-radius: 6px;
  padding: 7px 14px; font: inherit; cursor: pointer; }
button.primary:hover { background: #21476f; }

.dist { position: relative; height: 18px; margin: 6px 0 2px; }
.dist-track { position: absolute; left: 0; right: 0; top: 8px; height: 3px; background: #1b232d;
  border-radius: 2px; }
.dist .dot { position: absolute; top: 3px; width: 6px; height: 6px; margin-left: -3px;
  border-radius: 50%; background: #3d4854; box-shadow: 0 0 0 1px var(--bg); }
.dist .dot.you { top: 1px; width: 10px; height: 10px; margin-left: -5px; background: var(--accent);
  box-shadow: 0 0 0 2px var(--bg), 0 0 0 3px rgba(110,168,254,.35); }

.empty { background: var(--panel); border: 1px dashed var(--line); border-radius: var(--radius);
  padding: 16px 16px; color: var(--ink-dim); font-size: 13px; }
.notice { background: var(--panel); border: 1px solid var(--line-soft); border-left: 3px solid var(--accent);
  border-radius: 6px; padding: 11px 14px; margin: 16px 0; color: var(--ink); }
.notice.warn { border-left-color: var(--warn); }

.row { display: flex; gap: 26px; flex-wrap: wrap; }
.col { flex: 1 1 320px; min-width: 0; }
.linkbtn { background: none; border: 1px solid var(--line); color: var(--accent); border-radius: 6px;
  padding: 2px 9px; font: inherit; font-size: 12px; cursor: pointer; }
.linkbtn:hover { border-color: #2b3a4d; background: #16202c; text-decoration: none; }
.up { color: var(--good); }
.down { color: var(--bad); }
select.unit { background: #12181f; border: 1px solid var(--line); color: var(--ink); border-radius: 6px;
  padding: 6px 8px; font: inherit; }
/* Forms used by the track dialog and the query editor. */
form.track-dialog { display: flex; flex-direction: column; gap: 14px; max-width: 560px; margin-top: 18px; }
fieldset.track-mode { border: 1px solid var(--line-soft); border-radius: 8px; padding: 10px 14px 12px; margin: 0;
  display: flex; flex-direction: column; gap: 8px; }
fieldset.track-mode legend { color: var(--ink-dim); font-size: 12px; padding: 0 4px; }
fieldset.track-mode label { display: flex; gap: 8px; align-items: center; flex-wrap: wrap; }
label.field { display: flex; flex-direction: column; gap: 6px; color: var(--ink-dim); font-size: 12px; }
label.field input, label.field select, label.field textarea { font: inherit; font-size: 14px; color: var(--ink);
  background: #0f0e0b; border: 1px solid var(--line); border-radius: 6px; padding: 8px 10px; }
a.button { display: inline-block; padding: 8px 14px; border-radius: 6px; border: 1px solid var(--accent-dim);
  background: linear-gradient(180deg, #2b2416, #1b1710); color: var(--accent-bright); font-weight: 600; white-space: nowrap; }
a.button:hover { border-color: var(--accent); text-decoration: none; }
.explore { display: flex; gap: 14px; flex-wrap: wrap; align-items: center; justify-content: space-between;
  background: var(--panel); border: 1px solid var(--line); border-radius: 8px; padding: 12px 16px; margin: 18px 0 4px; }
.query-tiles { display: grid; grid-template-columns: repeat(auto-fill, minmax(190px, 1fr)); gap: 10px; margin: 16px 0 4px; }
a.query-tile { display: flex; flex-direction: column; gap: 4px; background: var(--panel); border: 1px solid var(--line);
  border-radius: 8px; padding: 10px 14px; color: var(--ink); min-width: 0; }
a.query-tile:hover { border-color: var(--accent); text-decoration: none; }
a.query-tile .n { font-size: 12px; color: var(--ink-dim); }
a.query-tile .v { font-size: 22px; color: var(--ink-strong); font-variant-numeric: tabular-nums; overflow-wrap: anywhere; }
a.query-tile .sub { font-size: 11px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.recipes { display: grid; grid-template-columns: repeat(auto-fill, minmax(280px, 1fr)); gap: 12px; margin: 8px 0 18px; }
.recipe { background: var(--panel); border: 1px solid var(--line-soft); border-radius: 8px; padding: 12px 14px;
  display: flex; flex-direction: column; gap: 6px; min-width: 0; }
.recipe .n { font-weight: 600; color: var(--ink-strong); }
.recipe code { font-size: 11.5px; color: var(--accent-bright); overflow-wrap: anywhere; background: #0f0e0b;
  border-radius: 6px; padding: 6px 8px; }
.recipe .actions { display: flex; gap: 14px; align-items: center; flex-wrap: wrap; margin-top: auto; }
.recipe .actions form { margin: 0; }
.kv { margin: 6px 0 0; padding: 0; list-style: none; }
.kv li { display: flex; justify-content: space-between; gap: 12px; padding: 5px 0;
  border-bottom: 1px solid var(--line-soft); font-size: 13px; }
.kv li b { font-weight: 500; color: var(--ink-strong); font-variant-numeric: tabular-nums; }
ul.plain { margin: 4px 0 0; padding-left: 18px; color: var(--ink-dim); font-size: 13px; }

.crumbs { display: flex; gap: 8px; align-items: center; color: var(--ink-faint); font-size: 12px;
  margin-bottom: 8px; }
.crumbs a { color: var(--ink-dim); }
.pager { display: flex; justify-content: space-between; gap: 14px; margin-top: 26px;
  border-top: 1px solid var(--line-soft); padding-top: 12px; font-size: 13px; }
.pager .next { margin-left: auto; text-align: right; }

footer { max-width: 1180px; margin: 0 auto; padding: 0 22px 30px; color: var(--ink-faint);
  font-size: 11.5px; }

/* The update banner: a slim bronze strip under the header when a newer build exists, or a live
 * progress line while one is being applied. */
.update-bar { background: linear-gradient(180deg, rgba(200,170,110,.12), rgba(200,170,110,.04));
  border-bottom: 1px solid var(--accent-dim); }
.update-bar .inner { max-width: 1180px; margin: 0 auto; padding: 9px 22px; display: flex;
  align-items: center; gap: 12px 16px; flex-wrap: wrap; font-size: 13px; color: var(--ink); }
.update-bar .msg { color: var(--ink-strong); }
.update-bar .msg b { color: var(--accent-bright); font-weight: 600; }
.update-bar .ver { color: var(--ink-dim); }
.update-bar .actions { margin-left: auto; display: flex; gap: 10px; align-items: center; flex-wrap: wrap; }
.update-bar form { display: inline; }
.update-bar .spin { display: inline-block; width: 11px; height: 11px; border-radius: 50%;
  border: 2px solid var(--accent-dim); border-top-color: var(--accent-bright);
  animation: spin 0.8s linear infinite; vertical-align: -1px; }
@keyframes spin { to { transform: rotate(360deg); } }
@media (max-width: 700px) { .update-bar .inner { padding: 9px 14px; } }

@media (max-width: 700px) {
  .bar { gap: 10px; padding: 0 12px; }
  .status { display: none; }
  .who-label { display: none; }
  .who select { max-width: 150px; }
  main { padding: 18px 14px 60px; }
  .card .v { font-size: 16px; }
}
@media (prefers-reduced-motion: reduce) { * { transition: none !important; } }

/* ========================================================================
 * Warcraft skin — stone, bronze and torch-gold, authored in CSS (no network,
 * no imported art). Layered over the base rules above so structure is untouched
 * and only the surface changes.
 * ===================================================================== */
html, body { min-height: 100%; }
body {
  font-family: var(--font-body);
  background-color: var(--bg);
  background-image:
    radial-gradient(1150px 540px at 50% -9%, rgba(200,170,110,.08), transparent 66%),
    radial-gradient(920px 620px at 100% -4%, rgba(123,92,186,.06), transparent 60%),
    radial-gradient(1200px 900px at 50% 120%, rgba(0,0,0,.55), transparent 70%),
    repeating-linear-gradient(135deg, rgba(200,170,110,.014) 0 1px, transparent 1px 7px);
  background-attachment: fixed;
}
/* Your own art (optional): drop background.jpg (or .png/.webp) into the art/ folder beside the
 * database and the whole app sits on it, WoW-login style. Absent, this paints nothing and the
 * authored backdrop below shows through — nothing is fetched from the network either way. */
body::before { content: ""; position: fixed; inset: 0; z-index: -2; pointer-events: none; }
/* Which backdrop paints (a theme, the legacy art/background, or a picked image) is set per page
 * by data-bd on <body>; the rules live in backdrop.ts and the choice on the Appearance page. */
${BACKDROP_CSS}
/* A faint portal sigil, drawn here (no imported art), so the empty corners still read as Warcraft. */
body::after { content: ""; position: fixed; right: -70px; bottom: -90px; width: 560px; height: 560px;
  z-index: -1; pointer-events: none; opacity: .9;
  background: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='560' height='560' viewBox='0 0 100 100'%3E%3Cg fill='none' stroke='%23c8aa6e' stroke-opacity='.05'%3E%3Cellipse cx='50' cy='50' rx='26' ry='40' stroke-width='1.1'/%3E%3Cellipse cx='50' cy='50' rx='40' ry='26' stroke-width='.9'/%3E%3Cellipse cx='50' cy='50' rx='13' ry='28' stroke-width='.7'/%3E%3Ccircle cx='50' cy='50' r='2' fill='%23c8aa6e' fill-opacity='.06' stroke='none'/%3E%3C/g%3E%3C/svg%3E") center / contain no-repeat; }

::-webkit-scrollbar { width: 11px; height: 11px; }
::-webkit-scrollbar-track { background: transparent; }
::-webkit-scrollbar-thumb { background: #3a3322; border-radius: 6px; border: 2px solid transparent; background-clip: padding-box; }
::-webkit-scrollbar-thumb:hover { background: #534724; background-clip: padding-box; }

/* Header: a gold-trimmed frame edge. */
header { background: linear-gradient(180deg, rgba(16,14,10,.94), rgba(10,9,7,.9));
  border-bottom: 1px solid var(--accent-dim);
  box-shadow: 0 1px 0 rgba(200,170,110,.14), 0 6px 20px -6px rgba(0,0,0,.7); }
.brand { font-family: var(--font-display); font-size: 16px; letter-spacing: .05em; font-weight: 600;
  background: linear-gradient(180deg, #f6e7b4, #c8a85f 70%, #a9823f);
  -webkit-background-clip: text; background-clip: text; -webkit-text-fill-color: transparent; color: transparent; }
.brand svg { width: 24px; height: 24px; display: block; flex: 0 0 auto;
  filter: drop-shadow(0 0 5px rgba(200,170,110,.5)); }
nav { background: linear-gradient(180deg, rgba(16,14,10,.98), rgba(10,9,7,.98));
  border-right-color: var(--accent-dim); }
.nav-head { border-bottom-color: var(--accent-dim); }
nav a.on { color: var(--accent-bright); border-left-color: var(--accent);
  background: rgba(200,170,110,.08); text-shadow: 0 0 12px rgba(200,170,110,.45); }
.status .live { color: var(--good); text-shadow: 0 0 10px rgba(95,207,107,.35); }

/* Engraved titles. */
h1 { font-family: var(--font-display); font-size: 24px; font-weight: 600; letter-spacing: .004em;
  color: var(--ink-strong); text-shadow: 0 1px 2px rgba(0,0,0,.55); }
h2 { color: #bba169; }
h2::before { content: "◆"; color: var(--accent); font-size: 7px; opacity: .85;
  position: relative; top: -1px; text-shadow: 0 0 6px rgba(200,170,110,.5); }
h2 .hint { color: var(--ink-faint); }

/* Cards as inlaid stone tiles, the lead one gilded. */
.card { background-color: var(--panel);
  background-image: linear-gradient(180deg, rgba(255,240,205,.03), transparent 44%);
  border: 1px solid var(--line-soft); box-shadow: inset 0 1px 0 rgba(255,240,205,.045); }
.card .k { color: var(--ink-faint); }
.card.lead { border-color: var(--accent-dim);
  background-image: linear-gradient(180deg, rgba(200,170,110,.13), rgba(200,170,110,.02) 60%);
  box-shadow: inset 0 1px 0 rgba(240,217,138,.2), 0 0 0 1px rgba(200,170,110,.1),
    0 12px 32px -16px rgba(200,170,110,.35); }
.card.lead .k { color: #cbb588; }
.card.lead .v { color: var(--accent-bright); }
.card.lead .v small { color: #b79f6f; }

/* Pills: bronze outlines; the chosen character struck in solid gold. */
.pill { background: var(--panel-2); border-color: var(--line); color: var(--ink-dim); }
.pill.sel { color: #1b1408; border-color: var(--accent-dim); font-weight: 600;
  background: linear-gradient(180deg, var(--accent-bright), var(--accent));
  box-shadow: 0 0 10px -2px rgba(200,170,110,.5); }
.pill.dungeon { color: var(--mana); border-color: #2a3b55; }
.pill.raid { color: var(--raid); border-color: #3a2a54; }
.pill.battleground { color: var(--warn); border-color: #4a3a24; }
.pill.spec { color: #d6bd82; border-color: #4c4126; }
.pill.ok { color: var(--good); border-color: #2a4a2b; }

/* Controls carved from the same stone, lettered in gold. */
button.primary, .linkbtn { color: var(--accent-bright);
  background: linear-gradient(180deg, #2b2416, #1b1710); border: 1px solid var(--accent-dim); }
button.primary:hover, .linkbtn:hover { border-color: var(--accent);
  background: linear-gradient(180deg, #38301c, #241f13); text-decoration: none;
  box-shadow: 0 0 12px -3px rgba(200,170,110,.45); }
.field input[type="text"], .field select, select.unit { background: var(--panel-2); border-color: var(--line); }
.field input[type="text"]:focus, .field select:focus { border-color: var(--accent); }

/* Distribution dots: your mark glows like an enchant. */
.dist-track { background: #241f15; }
.dist .dot { background: #4a4536; box-shadow: 0 0 0 1px var(--bg); }
.dist .dot.you { background: var(--accent);
  box-shadow: 0 0 0 2px var(--bg), 0 0 9px 2px rgba(200,170,110,.5); }
.meter { background: #241f15; }

/* Tables: a faint warm wash on hover; totals ruled in bronze. */
tbody tr:hover { background: rgba(200,170,110,.05); }
th { background: var(--bg); color: var(--ink-faint); }
.empty { border-color: var(--line); }
.notice { border-left-color: var(--accent); }


/* ========================================================================
 * Layout: grouped nav with icons, a persistent sidebar on wide screens,
 * a tab bar on phones, and tables that turn into cards on a narrow screen.
 * ===================================================================== */
:root { --side: 236px; --tabbar: 60px; }
.ico { width: 19px; height: 19px; flex: 0 0 auto; }
nav a { gap: 12px; padding: 10px 18px; margin: 1px 10px; border-radius: 8px; border-left: 0;
  font-size: 14px; font-weight: 500; color: var(--ink-dim); }
nav a .ico { color: var(--ink-faint); transition: color .15s ease; }
nav a:hover .ico { color: var(--accent); }
nav a.on { border-left: 0; background: rgba(200,170,110,.1);
  box-shadow: inset 2px 0 0 var(--accent); text-shadow: none; }
nav a.on .ico { color: var(--accent-bright); filter: drop-shadow(0 0 5px rgba(200,170,110,.45)); }
.nav-head { padding: 0 10px 0 18px; }
.nav-head .brand { font-size: 15px; }
.nav-group { padding: 14px 0 4px; }
.nav-group + .nav-group { border-top: 1px solid var(--line-soft); }
.nav-group-title { font-size: 10.5px; text-transform: uppercase; letter-spacing: .12em;
  color: var(--ink-faint); padding: 0 28px 6px; font-weight: 600; }
.nav-foot { margin-top: auto; padding: 14px 28px 18px; color: var(--ink-faint); font-size: 11px; }

/* The scan-health chip: quiet when healthy, a red link straight to the failing log when not. */
.scan-chip { display: inline-flex; align-items: center; gap: 7px; font-size: 12px; white-space: nowrap;
  border-radius: 999px; padding: 4px 11px; border: 1px solid transparent; }
.scan-chip.ok { color: var(--ink-faint); }
.scan-chip.ok i { width: 7px; height: 7px; border-radius: 50%; background: var(--good);
  box-shadow: 0 0 8px rgba(95,207,107,.6); display: inline-block; }
.scan-chip.bad { color: #ffd3cf; background: rgba(255,107,97,.12); border-color: rgba(255,107,97,.45); font-weight: 500; }
.scan-chip.bad:hover { background: rgba(255,107,97,.2); text-decoration: none; }
.scan-chip.bad svg { width: 14px; height: 14px; color: var(--bad); }
.hdr-right { gap: 12px; }

/* Diagnostics: failing logs up top, each row addressable so the header chip can land on it. */
.log-name { color: var(--ink-strong); font-weight: 500; }
.log-dir { color: var(--ink-faint); font-size: 11px; white-space: normal; overflow-wrap: anywhere; }
tr.err td { background: rgba(255,107,97,.06); }
.log-path { color: var(--ink-faint); font-size: 11px; max-width: 360px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
a.pill:hover { text-decoration: none; filter: brightness(1.2); }
tr:target td, .err-card:target { background: rgba(240,217,138,.12); }
tr:target td:first-child { box-shadow: inset 3px 0 0 var(--accent-bright); }
.log-errors { margin: 18px 0 8px; scroll-margin-top: 70px; }
.log-errors h2 { margin-top: 0; color: #ff9b93; }
.diag-pair { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 380px), 1fr)); gap: 0 32px; align-items: start; }
.archive-progress { margin: 12px 0 4px; }
.archive-progress .bar { height: 8px; border-radius: 999px; background: rgba(255,255,255,.08); overflow: hidden;
  border: 1px solid rgba(200,170,110,.25); margin-bottom: 6px; }
.archive-progress .bar i { display: block; height: 100%; background: var(--accent); transition: width .6s ease; }
.archive-progress .mono { margin-left: 6px; color: var(--ink-faint); }
.diag-fold > summary { list-style: none; cursor: pointer; }
.diag-fold > summary::-webkit-details-marker { display: none; }
.diag-fold > summary h2::after { content: "show"; margin-left: auto; padding-left: 12px; font-size: 11px; font-weight: 500;
  letter-spacing: .04em; color: var(--accent); }
.diag-fold[open] > summary h2::after { content: "hide"; }
@media (max-width: 760px) { .diag-fold > summary h2 .hint { order: 2; } }
.diag-fold > summary:focus-visible { outline: 2px solid var(--accent); outline-offset: 4px; border-radius: 4px; }
.log-errors h2::before { color: var(--bad); text-shadow: none; }
.err-card { background: rgba(255,107,97,.07); border: 1px solid rgba(255,107,97,.35);
  border-left: 3px solid var(--bad); border-radius: 8px; padding: 11px 14px; margin: 0 0 9px;
  display: grid; gap: 4px; scroll-margin-top: 70px; }
.err-title b { color: var(--ink-strong); font-weight: 600; overflow-wrap: anywhere; }
.err-detail { color: var(--ink); font-size: 13px; }
[id^="log-"] { scroll-margin-top: 70px; }

.pill.dungeon::first-letter, .pill.raid::first-letter, .pill.battleground::first-letter { text-transform: uppercase; }
@media (max-width: 420px) {
  header .bar:has(.who) .brand span { display: none; }
  .scan-chip.bad .long { display: none; }
}

/* Wide screens: the nav is a sidebar that is always open, and the header carries only the tools. */
@media (min-width: 1100px) {
  body { padding-left: var(--side); }
  nav { width: var(--side); transform: none; box-shadow: none; }
  .nav-scrim, .nav-close, .hamburger, header .brand { display: none; }
  .bar { max-width: none; padding: 0 28px; }
  main { padding-top: 28px; }
}

/* Phones: a tab bar for the places most visits go; the drawer holds the rest. */
.tabbar { display: none; }
@media (max-width: 760px) {
  .hamburger { display: none; }
  .bar { height: 50px; padding: 0 14px; }
  .tabbar { display: grid; grid-template-columns: repeat(5, 1fr); position: fixed; left: 0; right: 0; bottom: 0;
    z-index: 32; height: calc(var(--tabbar) + env(safe-area-inset-bottom)); padding-bottom: env(safe-area-inset-bottom);
    background: linear-gradient(180deg, rgba(18,16,11,.96), rgba(10,9,7,.98)); backdrop-filter: blur(8px);
    border-top: 1px solid var(--accent-dim); box-shadow: 0 -8px 24px -10px rgba(0,0,0,.8); }
  .tabbar a, .tabbar label { display: flex; flex-direction: column; align-items: center; justify-content: center;
    gap: 3px; color: var(--ink-faint); font-size: 10.5px; font-weight: 500; letter-spacing: .02em; cursor: pointer;
    -webkit-tap-highlight-color: transparent; }
  .tabbar .ico { width: 22px; height: 22px; }
  .tabbar a:hover { text-decoration: none; }
  .tabbar .on { color: var(--accent-bright); }
  .tabbar .on .ico { filter: drop-shadow(0 0 6px rgba(200,170,110,.55)); }
  body { padding-bottom: calc(var(--tabbar) + env(safe-area-inset-bottom)); }
  main { padding: 18px 14px 32px; }
  footer { padding: 0 14px 22px; }
  nav { width: min(86vw, 300px); }
  nav a { padding: 12px 18px; }
  .scan-chip.ok .scan-text { display: none; }
  .scan-chip.ok { padding: 4px; }
  .who select { max-width: 46vw; padding: 7px 10px; font-size: 13px; }
  h1 { font-size: 22px; }

  .hdr-right { gap: 8px; }
  .who select { max-width: 40vw; }
  .scan-chip.bad { padding: 4px 9px; font-size: 11.5px; }
  /* Charts keep a readable size and scroll sideways rather than shrinking their labels away. */
  .chart:not(.pie), .chart-scroll { overflow-x: auto; -webkit-overflow-scrolling: touch; margin-right: -14px; padding-right: 14px; }
  .chart:not(.pie) svg, .chart-scroll svg { min-width: 560px; }
  .dash-card .chart svg, .dash-card .chart-scroll svg { min-width: 0; }
  .dash-card .chart, .dash-card .chart-scroll { margin-right: 0; padding-right: 0; }
  /* Section headings: the explanation drops under the title instead of squeezing it. */
  h2 { flex-wrap: wrap; row-gap: 2px; margin-top: 26px; }
  h2 .hint { flex: 1 0 100%; font-size: 12px; line-height: 1.45; }

  /* Bigger tap targets. */
  .linkbtn { padding: 6px 12px; font-size: 13px; }
  button.primary { padding: 9px 16px; }
  .pill { line-height: 1.6; }
  .crumbs { font-size: 12.5px; flex-wrap: wrap; }
  .field input[type="text"], .field select { min-width: 0; width: 100%; font-size: 16px; }
  .field { flex: 1 1 100%; }
  .cards { grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 8px; }
  .row { gap: 0; }

  /* Stacked tables: one card per row. The first cell is the title (and the whole card opens it);
   * the rest are label-over-value pairs in a three-up grid. */
  .stack-wrap { overflow: visible; }
  table.stack, table.stack tbody { display: block; }
  table.stack thead { display: none; }
  table.stack tr { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 8px 10px;
    position: relative; margin: 0 0 9px; padding: 11px 13px 12px; border: 1px solid var(--line-soft);
    border-radius: var(--radius); background-color: var(--panel);
    background-image: linear-gradient(180deg, rgba(255,240,205,.03), transparent 44%); }
  table.stack tbody tr:hover { background-color: var(--panel-2); }
  table.stack tr.live { border-color: #2a4a2b; }
  table.stack td, table.dense.stack td { display: block; padding: 0; border: 0; text-align: left;
    white-space: nowrap; overflow: hidden; text-overflow: ellipsis; font-size: 13.5px; color: var(--ink-strong); }
  table.stack td::before { content: attr(data-label); display: block; color: var(--ink-faint); font-size: 10px;
    text-transform: uppercase; letter-spacing: .07em; margin-bottom: 1px; font-weight: 500; }
  table.stack td:first-child { grid-column: 1 / -1; font-size: 15px; font-weight: 600; white-space: normal;
    padding-bottom: 7px; border-bottom: 1px solid var(--line-soft); }
  table.stack td:first-child::before { display: none; }
  table.stack td:first-child a::after { content: ""; position: absolute; inset: 0; z-index: 0; border-radius: var(--radius); }
  table.stack td a, table.stack td .pill { position: relative; z-index: 1; }
  table.stack td:first-child a { position: static; }
  table.stack td .meter { margin: 4px 0 0; width: 100%; max-width: 90px; }
  table.stack td .sub { font-size: 11px; }
  table.stack td:empty { display: none; }
  table.stack td.span2 { grid-column: span 2; }
  table.stack tr.err { border-color: rgba(255,107,97,.45); }
  table.stack tr:target { border-color: var(--accent); box-shadow: 0 0 0 1px var(--accent), 0 0 24px -6px rgba(200,170,110,.5); }
  table.stack tr td, table.stack tr:target td { background: none; box-shadow: none; }
  table.stack .log-path { max-width: none; white-space: normal; overflow-wrap: anywhere; }

  /* Wide tables that stay tables: never break a word down the page, scroll sideways instead,
   * with the first column pinned so a row keeps its name. */
  .scroll { margin: 0 -14px; padding: 0 14px; }
  .scroll table:not(.stack) td, .scroll table:not(.stack) th { white-space: nowrap; overflow-wrap: normal; }
  .scroll table:not(.stack) td.wrap { white-space: normal; min-width: 180px; }
  .scroll table:not(.stack) td:first-child, .scroll table:not(.stack) th:first-child { position: sticky; left: -14px;
    background: linear-gradient(90deg, var(--bg) 85%, transparent); z-index: 1; }
}
@media (min-width: 761px) and (max-width: 1099px) {
  .bar { padding: 0 16px; }
}
@media (prefers-reduced-motion: reduce) { * { transition: none !important; } }
`;

/**
 * The PortalStone mark: a cut stone holding a portal, drawn in gold over arcane violet. Original art
 * (source: assets/brand/portalstone-icon.svg). `id` keeps gradient ids unique when it appears twice on a page.
 */
const brandMark = (id: string): string => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" fill="none" aria-hidden="true"><defs><linearGradient id="${id}-g" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#f6e7b4"/><stop offset=".6" stop-color="#d1b06a"/><stop offset="1" stop-color="#a9823f"/></linearGradient>
<radialGradient id="${id}-v" cx=".5" cy=".55" r=".6"><stop offset="0" stop-color="#f4eaff"/><stop offset=".22" stop-color="#c79bff"/><stop offset=".6" stop-color="#5b3c9e"/><stop offset="1" stop-color="#1b1233"/></radialGradient>
<linearGradient id="${id}-s" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#3a3322"/><stop offset="1" stop-color="#14120c"/></linearGradient></defs>
<path d="M32 3.5L55.5 16.5V47.5L32 60.5L8.5 47.5V16.5Z" fill="url(#${id}-s)" stroke="url(#${id}-g)" stroke-width="2.4" stroke-linejoin="round"/>
<g stroke="url(#${id}-g)" stroke-width="1" stroke-opacity=".6"><path d="M32 3.5L32 15"/><path d="M32 60.5L32 49"/><path d="M8.5 16.5L23.5 24.5"/><path d="M55.5 16.5L40.5 24.5"/><path d="M8.5 47.5L23.5 39.5"/><path d="M55.5 47.5L40.5 39.5"/></g>
<ellipse cx="32" cy="32" rx="10.5" ry="17" fill="url(#${id}-v)" stroke="url(#${id}-g)" stroke-width="2"/>
<ellipse cx="32" cy="32" rx="4.6" ry="10.5" stroke="#f4eaff" stroke-opacity=".7" stroke-width="1.2"/>
<circle cx="32" cy="32" r="2" fill="#fff8e6"/></svg>`;

/*
 * The favicon is /favicon.ico (assets/brand/icons), not this SVG: its 16 and 32 px frames are
 * redrawn simpler so the browser tab stays crisp, where the full mark blurs at that size.
 */

export interface PageOptions {
  active?: NavKey;
  /** seconds between automatic reloads; only for pages that follow a live scan */
  refresh?: number;
  ctx?: Ctx;
  /** stylesheets served by this app (e.g. /assets/dashboard.css) */
  styles?: string[];
  /** deferred scripts served by this app (e.g. /assets/dashboard.js) */
  scripts?: string[];
  /**
   * This page adds characters up, so its nav links carry `?char=` and the switcher is offered.
   * A page about one session or one run sets nothing: it is already about one character, and a
   * scoped link to it would be a second, conflicting answer.
   */
  scope?: boolean;
}

/** Append the character scope to a link, so clicking through keeps the character you chose. */
export function withCharacter(href: string, character: string | null | undefined): string {
  if (!character) return href;
  return `${href}${href.includes('?') ? '&' : '?'}char=${encodeURIComponent(character)}`;
}

/**
 * Sideways scrolling, made visible. Charts over time open at their newest end (a phone otherwise
 * showed the oldest sessions and hid the newest off-screen), and every sideways scroller gets a
 * fade on the side that has more, kept current as it scrolls and as the window resizes.
 */
const SCROLL_HINTS = `<script>(function(){
  function mark(el){var max=el.scrollWidth-el.clientWidth;
    el.classList.toggle('more-r',max>4&&el.scrollLeft<max-4);el.classList.toggle('more-l',el.scrollLeft>4);}
  function all(){return document.querySelectorAll('.scroll,.chart,.chart-scroll');}
  all().forEach(function(el){
    if(el.hasAttribute('data-end')&&el.scrollWidth>el.clientWidth)el.scrollLeft=el.scrollWidth;
    mark(el);el.addEventListener('scroll',function(){mark(el);},{passive:true});});
  window.addEventListener('resize',function(){all().forEach(mark);});
})();</script>`;

export function page(title: string, body: string, opts: PageOptions = {}): string {
  const refresh = opts.refresh ? `<meta http-equiv="refresh" content="${opts.refresh}">` : '';
  const styles = (opts.styles ?? []).map((href) => `<link rel="stylesheet" href="${esc(href)}">`).join('');
  const scripts = (opts.scripts ?? []).map((src) => `<script src="${esc(src)}" defer></script>`).join('');
  const char = opts.scope ? (opts.ctx?.character ?? null) : null;
  const on = (key: NavKey): string => (key === opts.active ? ' class="on" aria-current="page"' : '');
  // A red dot on Diagnostics (where the version and the update controls live) while a newer build
  // waits, and on whatever opens the drawer when the sidebar is not on screen.
  const notice = updateNotice(opts.ctx?.update);
  const dot = notice ? `<i class="nav-dot" title="${esc(notice)}"></i>` : '';
  const sr = notice ? `<span class="sr-only"> (${esc(notice)})</span>` : '';
  const link = (n: NavItem): string =>
    `<a href="${esc(withCharacter(n.href, char))}"${on(n.key)}>${
      n.key === 'diagnostics' ? `<span class="ico-wrap">${icon(n.key)}${dot}</span>` : icon(n.key)
    }<span>${esc(n.label)}${n.key === 'diagnostics' ? sr : ''}</span></a>`;
  const nav = NAV_GROUPS.map(
    (g) => `<div class="nav-group"><div class="nav-group-title">${esc(g.title)}</div>${g.items.map(link).join('')}</div>`,
  ).join('');
  const moreOn = !!opts.active && !TABS.includes(opts.active);
  const tabs = TABS.map((key) => NAV.find((n) => n.key === key)!)
    .map(
      (n) =>
        `<a href="${esc(withCharacter(n.href, char))}"${on(n.key)}>${icon(n.key)}<span>${esc(n.short ?? n.label)}</span></a>`,
    )
    .join('');
  // The switcher only belongs on pages that add characters up; a page about one session or run is
  // already about one character. Its base is this exact page (char stripped) so the choice sticks.
  const base = opts.ctx?.path ?? NAV.find((n) => n.key === opts.active)?.href ?? '/';
  const switcher = opts.scope && opts.ctx ? scopeSwitcher(opts.ctx, base) : '';
  const brand = (id: string): string => `<a class="brand" href="/">${brandMark(id)}<span>PortalStone</span></a>`;
  return `<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">${refresh}
<meta name="theme-color" content="#0d0c09">
<meta name="apple-mobile-web-app-capable" content="yes">
<meta name="apple-mobile-web-app-status-bar-style" content="black-translucent">
<link rel="icon" href="/favicon.ico">
<link rel="apple-touch-icon" href="/apple-touch-icon.png">
<link rel="manifest" href="/manifest.webmanifest">
<title>${esc(title)} · PortalStone</title><style>${CSS}</style>${styles}${scripts}</head>
<body${bodyAttrs(opts.ctx?.dbPath, opts.ctx?.backdrop?.backdrop ?? { kind: 'auto' }, opts.ctx?.backdrop?.dim ?? 'normal')}><input type="checkbox" id="nav-toggle" class="nav-toggle" aria-label="Toggle navigation menu">
<header><div class="bar">
<label for="nav-toggle" class="hamburger" aria-hidden="true"><span></span><span></span><span></span>${dot}</label>
${brand('pg-h')}
<div class="hdr-right">${switcher}${scanStatus(opts.ctx)}</div>
</div></header>
<label for="nav-toggle" class="nav-scrim" aria-hidden="true"></label>
<nav aria-label="Primary"><div class="nav-head">${brand('pg-n')}
<label for="nav-toggle" class="nav-close" aria-label="Close menu">&#10005;</label></div>${nav}
<div class="nav-foot">v${esc(VERSION)}</div></nav>
${opts.ctx?.update ? updateBanner(opts.ctx.update) : ''}
<main>${body}</main>
<footer>PortalStone v${esc(VERSION)} · Read from your own combat logs · Nothing leaves this machine</footer>
<div class="tabbar" role="navigation" aria-label="Quick">${tabs}<label for="nav-toggle"${
    moreOn ? ' class="on"' : ''
  }><span class="ico-wrap">${icon('more')}${dot}</span><span>More</span></label></div>${SCROLL_HINTS}</body></html>`;
}

/**
 * Why the Diagnostics link carries a dot, or null when it does not: a newer build is on offer, or
 * the last update attempt failed. A running update already has its own progress strip.
 */
export function updateNotice(u: UpdateState | undefined): string | null {
  if (!u) return null;
  if (u.apply.phase === 'error') return 'update failed';
  if (u.apply.phase === 'idle' && u.latest) return `v${u.latest.version} available`;
  return null;
}

/** Logs whose last read failed. Stored per file, so it outlives the scan that found the failure. */
export function failingLogs(ctx: Ctx): { path: string; error: string }[] {
  // A page rendered without a store (a unit test of one page) has no logs to report on.
  if (!ctx.store) return [];
  return ctx.store
    .logFiles()
    .filter((l) => l.last_error)
    .map((l) => ({ path: String(l.path), error: String(l.last_error) }));
}

/**
 * How many logs are failing right now. The last scan's own count is not enough: a rescan skips an
 * unchanged file, failing or not, so it reports 0 errors a minute later while the log still fails.
 */
export function failingCount(ctx: Ctx): number {
  return Math.max(failingLogs(ctx).length, ctx.lastScan?.errors ?? 0);
}

/**
 * The scan-health chip in the header. A healthy scan is a quiet "Scanned 2m ago"; a failing log is
 * a red chip that links to the failing file's row on the diagnostics page (or to the list of them,
 * when more than one is failing), so the error is one tap from its explanation.
 */
export function scanStatus(ctx: Ctx | undefined): string {
  const last = ctx?.lastScan;
  if (!last) return '';
  const when = last.at ? `Scanned ${ago(last.at)}` : 'No scan yet';
  const failing = failingLogs(ctx);
  const errors = failingCount(ctx);
  if (!errors) {
    return `<span class="scan-chip ok" title="${esc(when)}"><i></i><span class="scan-text">${esc(when)}</span></span>`;
  }
  const href =
    failing.length === 1 ? `/diagnostics#${logAnchor(failing[0]!.path)}` : '/diagnostics#log-errors';
  const label = `${num(errors)} <span class="long">log </span>error${errors === 1 ? '' : 's'}`;
  const tip =
    failing.length > 0
      ? failing.map((f) => `${baseName(f.path)}: ${f.error}`).join('\n')
      : 'Open diagnostics for details';
  return `<a class="scan-chip bad" href="${href}" title="${esc(tip)}">
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M12 3.5l9.5 16.5h-19z"/><path d="M12 10v4.5M12 17.4v.1"/></svg>
    <span>${label}</span></a>`;
}

/** Ticked, pre-releases are offered as well as stable releases. Saves as soon as it is clicked. */
export function preReleaseToggle(u: UpdateState): string {
  // An unticked box sends nothing, so the hidden field is what says "stable".
  return `<form method="post" action="/api/update/channel">
    <input type="hidden" name="channel" value="stable">
    <label><input type="checkbox" name="channel" value="beta" autocomplete="off"${
      u.channel === 'beta' ? ' checked' : ''
    } onchange="this.form.submit()"> Include pre-releases</label>
  </form>`;
}

/**
 * The strip under the header. Three states:
 *   - applying: a live progress line that polls /api/update and reloads when the new build answers
 *     (the poll survives the service restarting under it — a failed fetch just keeps waiting);
 *   - available + installed service: the offer, with "View changes" and "Update & restart";
 *   - available but a dev run: the offer with a link only, since self-update needs the service.
 * Nothing shows when there is no newer build.
 */
export function updateBanner(u: UpdateState): string {
  const phase = u.apply.phase;
  const apply = (text: string): string =>
    `<form method="post" action="/api/update/apply"><button type="submit" class="linkbtn">${text}</button></form>`;
  if (phase !== 'idle') {
    if (phase === 'error') {
      const retry = u.installed && u.latest ? apply('Try again') : '';
      return `<div class="update-bar"><div class="inner">
        <span class="msg"><b>Update failed.</b></span>
        <span class="ver">${esc(u.apply.message ?? 'see the service log')}</span>
        <span class="actions"><a href="/diagnostics">Diagnostics</a>${retry}</span>
      </div></div>`;
    }
    const label =
      phase === 'restarting'
        ? 'Restarting into the new build'
        : `Updating${u.latest ? ` to v${esc(u.latest.version)}` : ''}`;
    return `<div class="update-bar"><div class="inner">
      <span class="msg"><span class="spin"></span> ${label}…</span>
      <span class="ver">${esc(u.apply.message ?? '')}</span>
    </div></div>
    <script>(function(){var cur=${JSON.stringify(u.current)},start=Date.now();setInterval(function(){
      if(Date.now()-start>600000){document.querySelector('.update-bar .ver').textContent='Taking longer than expected. Reload this page; details are in updater.log.';}
      fetch('/api/update',{cache:'no-store'}).then(function(r){return r.json();}).then(function(s){
        if(s.current!==cur||s.apply.phase==='idle'||s.apply.phase==='error'){location.reload();}
      }).catch(function(){});
    },3000);})();</script>`;
  }

  if (!u.latest) return '';
  const l = u.latest;
  const beta = l.prerelease ? ' <span class="pill spec">beta</span>' : '';
  const action = u.installed
    ? apply('Update &amp; restart')
    : `<span class="ver">Download it from the release page to update</span>`;
  return `<div class="update-bar"><div class="inner">
    <span class="msg"><b>PortalStone v${esc(l.version)}</b> is available${beta}</span>
    <span class="ver">you're on v${esc(u.current)}</span>
    <span class="actions">${preReleaseToggle(u)}<a href="${esc(l.url)}" target="_blank" rel="noopener">View changes</a>${action}</span>
  </div></div>`;
}

/**
 * The character switcher that lives in the header frame: a dropdown of every character, plus "all
 * characters", that reloads the current page scoped to the one chosen. Returned empty (so nothing
 * shows) when there is only one character — a picker with a single option is noise.
 *
 * `base` is the current page with `char` stripped; each option appends the character's identity key
 * to it, so switching keeps you on the same page.
 *
 * Options show the character's name alone for now. The combat log never records a WoW account, so
 * distinguishing alts on two accounts would mean joining to the sensor addon — left out until it is
 * worth it.
 */
export function scopeSwitcher(ctx: Ctx, base: string): string {
  const roster = ctx.store.characters();
  if (roster.length < 2) return '';

  const option = (value: string, label: string, on: boolean): string =>
    `<option value="${esc(value)}"${on ? ' selected' : ''}>${esc(label)}</option>`;

  const options = [
    option(base, 'All characters', ctx.character === null),
    ...roster.map((c) => option(withCharacter(base, c.key), c.name, ctx.character === c.key)),
  ];

  return `<label class="who"><span class="who-label">Character</span>
    <select aria-label="filter by character" onchange="if(this.value)location.href=this.value">${options.join(
      '',
    )}</select></label>`;
}

/** "kills 212 · deaths 1 · 3h 12m" — the line under every page title. */
export function metas(parts: (string | null | undefined | false)[]): string {
  const kept = parts.filter((p): p is string => !!p);
  return `<div class="metas">${kept
    .map((p, i) => (i === 0 ? p : `<span class="sep">·</span>${p}`))
    .join('')}</div>`;
}

export interface CardSpec {
  k: string;
  v: string;
  hint?: string;
  lead?: boolean;
}

export function cards(items: CardSpec[]): string {
  return `<div class="cards">${items
    .map(
      (c) => `<div class="card${c.lead ? ' lead' : ''}"><div class="k">${esc(c.k)}</div>
        <div class="v">${c.v}${c.hint ? ` <small>${esc(c.hint)}</small>` : ''}</div></div>`,
    )
    .join('')}</div>`;
}

/**
 * A row's name with its tags (kind, spec) on their own line underneath, never beside it: inline
 * pills ended up beside a short name and below a long one, so the column looked ragged.
 */
export function nameWithTags(name: string, ...tags: string[]): string {
  const t = tags.map((x) => x.trim()).filter(Boolean);
  return t.length ? `${name}<div class="row-tags">${t.join(' ')}</div>` : name;
}

export function kindPill(kind: string | null | undefined): string {
  if (!kind || kind === 'zone') return '';
  return ` <span class="pill ${esc(kind)}">${esc(kind)}</span>`;
}

/**
 * A specialization chip, dashed and always carrying its evidence.
 *
 * Every one of these is read from what was cast, not from the talent tree the game never writes to
 * the log, so the tooltip states the ability and the count it rests on. No guess, no chip: a run
 * with nothing talent-locked in it gets silence rather than a plausible label.
 */
export function specPill(spec: string | null | undefined, title: string): string {
  if (!spec) return '';
  return ` <span class="pill spec" title="${esc(title)}">${esc(spec.toLowerCase())}</span>`;
}

/** The visible text of a header cell, for a stacked cell's label. */
function headText(h: string): string {
  return h.replace(/<[^>]*>/g, '').replace(/\s+/g, ' ').trim();
}

/**
 * Label every `<td>` of a row with its column's header, so a stacked (phone) table can print
 * "Length 8m 16s" in each cell. Column spans are honoured; nested tables are not expected in rows.
 */
function labelCells(row: string, labels: string[]): string {
  let col = 0;
  return row.replace(/<td\b([^>]*)>/g, (_m, attrs: string) => {
    const label = labels[col] ?? '';
    const span = Number(/colspan="?(\d+)/.exec(attrs)?.[1] ?? 1);
    col += span;
    if (/data-label=/.test(attrs) || !label) return `<td${attrs}>`;
    return `<td${attrs} data-label="${esc(label)}">`;
  });
}

/**
 * A table whose first column is the row's identity and the rest are numbers.
 *
 * Which header cells are left-aligned follows the first row's `class="l"` cells unless `left` says
 * otherwise, so a header never sits on the opposite side of its column.
 *
 * `dense` tables (many columns, one row per thing you can open) turn into a stack of cards on a
 * phone: the first cell is the card's title, every other cell is a labelled value. Anything wider
 * scrolls sideways instead.
 */
export function table(
  head: string[],
  rows: string[],
  opts: { left?: number[]; empty?: string; dense?: boolean; stack?: boolean } = {},
): string {
  if (rows.length === 0) return `<div class="empty">${esc(opts.empty ?? 'Nothing recorded yet.')}</div>`;
  let left = new Set(opts.left ?? [0]);
  if (!opts.left && rows[0]) {
    const cells = [...rows[0].matchAll(/<td\b([^>]*)>/g)].map((m) => /class="[^"]*\bl\b/.test(m[1] ?? ''));
    if (cells.length === head.length) left = new Set(cells.flatMap((l, i) => (l ? [i] : [])));
    left.add(0);
  }
  const cls = (i: number): string => (left.has(i) ? ' class="l"' : '');
  const stack = opts.stack ?? opts.dense ?? false;
  const labels = head.map(headText);
  const classes = [opts.dense ? 'dense' : '', stack ? 'stack' : ''].filter(Boolean).join(' ');
  return `<div class="scroll${stack ? ' stack-wrap' : ''}"><table${classes ? ` class="${classes}"` : ''}><thead><tr>${head
    .map((h, i) => `<th${cls(i)}>${h}</th>`)
    .join('')}</tr></thead><tbody>${rows.map((r) => labelCells(r, labels)).join('')}</tbody></table></div>`;
}

/** Section heading with an optional trailing explanation. */
export function section(title: string, body: string, hint?: string): string {
  return `<h2>${esc(title)}${hint ? `<span class="hint">${hint}</span>` : ''}</h2>${body}`;
}

export function emptyState(text: string, extra = ''): string {
  return `<div class="empty">${text}${extra ? `<div class="sub" style="margin-top:6px">${extra}</div>` : ''}</div>`;
}

/** "3h 12m · 212 kills · 1 death" from the numbers a session or run carries. */
export function summaryLine(parts: { durationS?: number; kills?: number; deaths?: number }): string {
  return [
    parts.durationS !== undefined ? dur(parts.durationS) : null,
    parts.kills ? plural(parts.kills, 'kill') : null,
    parts.deaths ? plural(parts.deaths, 'death') : null,
  ]
    .filter(Boolean)
    .join(' · ');
}

export function bigNum(v: number): string {
  return num(v);
}
