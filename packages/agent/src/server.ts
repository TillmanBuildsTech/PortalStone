/**
 * Local HTTP UI. Server-rendered HTML on purpose: no bundler, no framework, no build step, so the
 * first testable version is one command away. The JSON endpoints (`/api/*`) are the part that
 * survives a React/Vite surface replacing the pages.
 *
 * This file is only routing. The pages live in `ui/pages`, the shared chrome in `ui/shell`.
 */
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, extname, join } from 'node:path';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { InstallInfo } from './discover';
import {
  ARCHIVE_DAY_CHOICES,
  archiveBusy,
  archiveOldLogs,
  archiveProgress,
  archiveSettings,
  restoreArchives,
  saveArchiveSettings,
} from './archive';
import type { Store } from './store';
import { page } from './ui/shell';
import { esc } from './ui/format';
import { resolveScope, type Ctx, type LastScan } from './ui/context';
import { renderHome } from './ui/pages/home';
import { renderSession } from './ui/pages/session';
import { renderRun } from './ui/pages/run';
import { renderRuns } from './ui/pages/runs';
import { renderCostRun, renderCosts } from './ui/pages/costs';
import { renderPvp } from './ui/pages/pvp';
import { renderPeople, renderPerson } from './ui/pages/people';
import { renderDiagnostics } from './ui/pages/diagnostics';
import { renderAddons } from './ui/pages/addons';
import { renderSensor } from './ui/pages/sensor';
import { renderAddon, decodePath } from './ui/pages/addon';
import { renderTracked } from './ui/pages/tracked';
import { renderConnect } from './ui/pages/connect';
import { renderAppearance } from './ui/pages/appearance';
import { BACKGROUND_EXTS, MAX_UPLOAD, parseBackdrop, readBackdrop, removeArtImage, saveBackdrop, saveUpload } from './ui/backdrop';
import {
  renderDashboards,
  renderDashboard,
  renderAddCard,
  renderEditCard,
  renderPreview,
  renderCardBody,
  cardValuesFrom,
} from './ui/pages/dashboard';
import { DEFAULT_SIZE, cardData, createExampleDashboard, findMetric, isCardView, metricScope, trackUnit, viewFits, viewsFor, compareId, COMPARE_MAX } from './ui/dashboardData';
import { sampleTracked } from './tracking';
import { renderTrackDialog, trackPreview } from './ui/pages/trackDialog';
import { renderDataNode } from './ui/pages/addonData';
import { paramsFromJson, pickView, previewHtml, queryValuesFrom, renderQuery, resultHtml, statusHtml, viewsHtml, viewsForKind } from './ui/pages/addonQuery';
import { runOnFile } from './query/service';
import { queryPool } from './query/pool';
import { sampleQuery } from './query/sample';
import { latestBySeries, listSeries, seriesSamples } from './series';
import { listAddons, readAddon } from './addons';
import { collectValues, entityOptions, pinEntity } from '../../core/src/savedvars/shape';
import { isTable } from '../../core/src/savedvars/lua';
import type { Channel, UpdateState } from './update';
import { handleScorecards } from './scorecards/routes';
import { scorecards, setMemberRole } from './scorecards/db';
import { gradeCard } from './scorecards/evaluate';

/**
 * The update subsystem, as the server sees it. main.ts owns the cached state and the install
 * context; the server only reads the state (for the banner) and relays the two user actions.
 */
export interface UpdateController {
  state: () => UpdateState;
  /** persist the channel choice, then re-check; resolves when the fresh state is in place */
  setChannel: (channel: Channel) => Promise<void>;
  /** begin a self-update; { ok: false } with a reason when it cannot (dev run, nothing to apply) */
  apply: () => Promise<{ ok: boolean; error?: string }>;
  /** force a check now (the "check now" control on diagnostics) */
  recheck: () => Promise<void>;
}

/**
 * LAN serving, as the server sees it. main.ts owns the listener and the persisted choice; the
 * server reads the state (to pick the Host allowlist and render /connect) and relays the toggle.
 * When off, the socket is bound to 127.0.0.1 — the port is not listening on the LAN at all, not
 * merely refusing LAN requests — so `addresses` is empty and only localhost is allowed.
 */
export interface LanController {
  state: () => { enabled: boolean; addresses: string[] };
  /** persist the choice and rebind the listener (0.0.0.0 when on, 127.0.0.1 when off) */
  setEnabled: (on: boolean) => Promise<void>;
}

export interface ServerOptions {
  port: number;
  dbPath: string;
  installs: InstallInfo[];
  lastScan: () => LastScan;
  update: UpdateController;
  lan: LanController;
}

/** Form bodies are tiny (a path and a unit); anything bigger is not a form this app sends. */
/** The page a form was posted from, as a path on this server. */
function pageBehind(req: IncomingMessage, otherwise: string): string {
  const referer = req.headers.referer ?? '';
  if (!URL.canParse(referer)) return otherwise;
  const from = new URL(referer);
  return from.pathname + from.search;
}

async function readForm(req: IncomingMessage): Promise<URLSearchParams> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    size += (chunk as Buffer).length;
    if (size > 64 * 1024) break;
    chunks.push(chunk as Buffer);
  }
  return new URLSearchParams(Buffer.concat(chunks).toString('utf8'));
}

/**
 * "Also show on" from the track dialog: a line card per new series on each chosen dashboard. Only
 * ids of dashboards that exist are used, so a stale form cannot create orphan cards.
 */
/** The Query tab's address for a file (and optionally an account copy and a saved query). */
function queryUrl(fileId: string, acct: string | null, q: number | null): string {
  return `/addon?f=${encodeURIComponent(fileId)}&view=query${acct ? `&acct=${encodeURIComponent(acct)}` : ''}${q ? `&q=${q}` : ''}`;
}

function addTrackedCards(store: Store, dashboardIds: string[], metricIds: number[], title: string): void {
  const boards = new Set(store.dashboards().map((d) => d.id));
  for (const raw of new Set(dashboardIds)) {
    const dashboardId = Number(raw);
    if (!boards.has(dashboardId)) continue;
    if (metricIds.length === 1) {
      store.addDashboardCard({ dashboardId, metric: `tracked:${metricIds[0]}`, title, view: 'line', w: 12, h: 3 });
      continue;
    }
    // Several characters' series: one compare card per six, so they share an axis and a legend.
    for (let i = 0; i < metricIds.length && i < COMPARE_MAX * 3; i += COMPARE_MAX) {
      const chunk = metricIds.slice(i, i + COMPARE_MAX);
      store.addDashboardCard({
        dashboardId,
        metric: compareId(chunk.map((id) => `tracked:${id}`)),
        title: metricIds.length > COMPARE_MAX ? `${title} (${i / COMPARE_MAX + 1})` : title,
        view: 'line',
        w: 12,
        h: 4,
      });
    }
  }
}

/** Grid layouts arrive as JSON; one dashboard's worth is a few kilobytes at most. */
async function readJson(req: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    size += (chunk as Buffer).length;
    if (size > 256 * 1024) break;
    chunks.push(chunk as Buffer);
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}

const require = createRequire(import.meta.url);
const HERE = fileURLToPath(new URL('.', import.meta.url));

/**
 * Static files served by the app: the vendored grid library and the dashboard builder.
 *
 * A release build (`npm run build`) ships them in `assets/` beside the bundle, where there is no
 * node_modules to resolve against; a dev run (tsx, straight from src) has no such folder and reads
 * them from `ui/assets` and node_modules instead. Whichever exists first wins, resolved once here.
 */
function shippedAsset(name: string): string | null {
  const beside = join(HERE, 'assets', name);
  return existsSync(beside) ? beside : null;
}

/**
 * Your own art, served from an `art/` folder beside the database — so you can drop a Warcraft
 * wallpaper (or any image you have the right to use) in and the UI sits on it. Nothing here is
 * shipped or committed: it lives only on this machine, and `art/background.*` is the page backdrop.
 * (The bundled default backdrop is a shipped asset instead: /assets/backdrop-forever.webp.)
 * Served as bytes, within the folder only, images only — never arbitrary files.
 */
const ART_TYPES: Record<string, string> = {
  '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png',
  '.webp': 'image/webp', '.avif': 'image/avif', '.gif': 'image/gif', '.svg': 'image/svg+xml',
};

/** Resolve an `/art/<name>` request to a real image inside the art folder, or null. Exported for test. */
export function resolveArt(dbPath: string, name: string): { file: string; type: string } | null {
  const dir = join(dirname(dbPath), 'art');
  if (name === 'background') {
    for (const e of BACKGROUND_EXTS) {
      const f = join(dir, `background${e}`);
      if (existsSync(f)) return { file: f, type: ART_TYPES[e]! };
    }
    return null;
  }
  // A plain filename inside the folder, no traversal, a known image type only.
  if (!/^[\w.-]+$/.test(name) || name.includes('..')) return null;
  const file = join(dir, name);
  const type = ART_TYPES[extname(file).toLowerCase()];
  if (!type || dirname(file) !== dir || !existsSync(file)) return null;
  return { file, type };
}

const ASSETS: Record<string, { file: string; type: string }> = {
  '/vendor/gridstack/gridstack-all.js': {
    file: shippedAsset('gridstack-all.js') ?? require.resolve('gridstack/dist/gridstack-all.js'),
    type: 'text/javascript; charset=utf-8',
  },
  '/vendor/gridstack/gridstack.min.css': {
    file: shippedAsset('gridstack.min.css') ?? require.resolve('gridstack/dist/gridstack.min.css'),
    type: 'text/css; charset=utf-8',
  },
  '/assets/dashboard.js': {
    file: shippedAsset('dashboard.js') ?? fileURLToPath(new URL('./ui/assets/dashboard.js', import.meta.url)),
    type: 'text/javascript; charset=utf-8',
  },
  '/assets/addons.js': {
    file: shippedAsset('addons.js') ?? fileURLToPath(new URL('./ui/assets/addons.js', import.meta.url)),
    type: 'text/javascript; charset=utf-8',
  },
  '/assets/addons.css': {
    file: shippedAsset('addons.css') ?? fileURLToPath(new URL('./ui/assets/addons.css', import.meta.url)),
    type: 'text/css; charset=utf-8',
  },
  '/assets/scorecard.js': {
    file: shippedAsset('scorecard.js') ?? fileURLToPath(new URL('./ui/assets/scorecard.js', import.meta.url)),
    type: 'text/javascript; charset=utf-8',
  },
  '/assets/scorecard.css': {
    file: shippedAsset('scorecard.css') ?? fileURLToPath(new URL('./ui/assets/scorecard.css', import.meta.url)),
    type: 'text/css; charset=utf-8',
  },
  '/assets/backdrop-forever.webp': {
    file: shippedAsset('backdrop-forever.webp') ?? fileURLToPath(new URL('./ui/assets/backdrop-forever.webp', import.meta.url)),
    type: 'image/webp',
  },
  '/assets/costs.css': {
    file: shippedAsset('costs.css') ?? fileURLToPath(new URL('./ui/assets/costs.css', import.meta.url)),
    type: 'text/css; charset=utf-8',
  },
  '/assets/dashboard.css': {
    file: shippedAsset('dashboard.css') ?? fileURLToPath(new URL('./ui/assets/dashboard.css', import.meta.url)),
    type: 'text/css; charset=utf-8',
  },
};

/**
 * The app icon set (source: assets/brand/icons, rendered from the brand SVG by its generate.py): the
 * .ico browsers ask for on their own, the iOS home-screen icon, and the PWA icons the manifest names.
 * A release build ships them in `assets/` beside the bundle; a dev run reads them from the repo.
 */
const ICON_FILES: Record<string, { name: string; type: string }> = {
  '/favicon.ico': { name: 'portalstone.ico', type: 'image/x-icon' },
  '/apple-touch-icon.png': { name: 'apple-touch-icon.png', type: 'image/png' },
  '/icons/192.png': { name: 'pwa-192.png', type: 'image/png' },
  '/icons/512.png': { name: 'portalstone-512.png', type: 'image/png' },
  '/icons/maskable-512.png': { name: 'pwa-maskable-512.png', type: 'image/png' },
};
/** Every file name the release build copies into `assets/`. */
export const ICON_ASSET_NAMES = Object.values(ICON_FILES).map((f) => f.name);

function iconFile(name: string): string {
  return shippedAsset(name) ?? fileURLToPath(new URL(`../../../assets/brand/icons/${name}`, import.meta.url));
}

/** Lets a phone add the dashboard to its home screen as an app with the PortalStone icon. */
export const WEB_MANIFEST = JSON.stringify(
  {
    name: 'PortalStone',
    short_name: 'PortalStone',
    start_url: '/',
    scope: '/',
    display: 'standalone',
    background_color: '#0d0c09',
    theme_color: '#0d0c09',
    icons: [
      { src: '/icons/192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
      { src: '/icons/512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
      { src: '/icons/maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
    ],
  },
  null,
  2,
);

function intParam(url: URL, name: string): number | null {
  const id = Number(url.searchParams.get(name));
  return Number.isInteger(id) && id > 0 ? id : null;
}

/** A trimmed, length-capped text field from a form. Forms are the only input this app accepts. */
function field(form: URLSearchParams, name: string, max: number): string {
  return (form.get(name) ?? '').trim().slice(0, max);
}

function notFound(msg: string): string {
  return page(
    'Not found',
    `<h1>Not found</h1><div class="sub">${esc(msg)}</div>
     <p><a href="/">Back to sessions</a></p>`,
    { active: 'sessions' },
  );
}

/**
 * Why a request must not be served, or null when it may.
 *
 * Listening on 127.0.0.1 keeps other machines out, not other websites. Any page open in your browser
 * can send requests here, so two checks close what binding alone leaves open:
 *
 *  - Host must name this server. DNS rebinding points an attacker's hostname at 127.0.0.1, after
 *    which their page can read these pages as same-origin; its requests still carry their Host.
 *  - A write must come from these pages. A plain HTML form on any site can POST here (delete a
 *    dashboard, stop tracking), and the browser marks it with that site's Origin, or with
 *    Sec-Fetch-Site when it withholds the Origin. A request with neither is not from a browser
 *    page (curl, the install script), so it passes.
 *
 * `extraHosts` is this machine's LAN addresses when `--lan` is on, so a phone reaching the IP is
 * served; the allowlist is still IPs and localhost only, so a rebound attacker hostname is refused.
 */
export function refuseRequest(
  req: Pick<IncomingMessage, 'method' | 'headers'>,
  port: number,
  extraHosts: string[] = [],
): string | null {
  const own = new Set([`127.0.0.1:${port}`, `localhost:${port}`, ...extraHosts.map((h) => `${h}:${port}`)]);
  const host = (req.headers.host ?? '').toLowerCase();
  if (!own.has(host)) return `unexpected Host "${host}"`;
  const method = (req.method ?? 'GET').toUpperCase();
  if (method === 'GET' || method === 'HEAD') return null;
  const origin = req.headers.origin;
  if (origin !== undefined) {
    return [...own].some((h) => origin.toLowerCase() === `http://${h}`) ? null : `cross-origin ${method} from ${origin}`;
  }
  const site = req.headers['sec-fetch-site'];
  if (site !== undefined && site !== 'same-origin' && site !== 'none') return `cross-site ${method}`;
  return null;
}

/**
 * What the browser sees while the listener re-binds after a LAN toggle. Polls until the server is
 * back and the switch has finished, then returns to /connect. Without script it falls back to a
 * plain refresh a few seconds later, by which time the re-bind is long done.
 */
export function lanSwitchPage(on: boolean): string {
  const what = on ? 'Turning LAN access on' : 'Turning LAN access off';
  return `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="refresh" content="4;url=/connect">
<title>${what}</title>
<style>body{margin:0;min-height:100vh;display:grid;place-items:center;background:#0d0c09;color:#e8dcc0;font:16px system-ui,sans-serif}</style>
</head><body><p>${what}…</p>
<script>
(function () {
  var tries = 0;
  function poll() {
    fetch('/api/lan', { cache: 'no-store' })
      .then(function (r) { return r.json(); })
      .then(function (s) { if (!s.switching) location.replace('/connect'); else retry(); })
      .catch(retry);
  }
  function retry() { if (++tries < 40) setTimeout(poll, 250); else location.replace('/connect'); }
  setTimeout(poll, 250);
})();
</script></body></html>`;
}

export function startServer(store: Store, installs: InstallInfo[], opts: ServerOptions): Server {
  // True from a LAN toggle until the listener has been re-bound. The page that follows the toggle
  // polls it, so the browser only goes back to /connect once something is listening again.
  let lanSwitching = false;
  const server = createServer(async (req: IncomingMessage, res: ServerResponse) => {
    // Read live each request: the LAN toggle can flip (and rebind the listener) at any time, and
    // the allowlist must track it — empty when off, this machine's LAN IPs when on.
    const refused = refuseRequest(req, opts.port, opts.lan.state().addresses);
    if (refused) {
      res.writeHead(403, { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' });
      res.end(`Forbidden: ${refused}\n`);
      return;
    }
    const url = new URL(req.url ?? '/', `http://127.0.0.1:${opts.port}`);
    // The current page under a different character: everything but `char`, so the header switcher
    // keeps you on the page you are on (a specific dashboard, say) when you pick someone else.
    const scopeParams = new URLSearchParams(url.searchParams);
    scopeParams.delete('char');
    const scopeQuery = scopeParams.toString();
    const ctx: Ctx = {
      store,
      installs,
      lastScan: opts.lastScan(),
      dbPath: opts.dbPath,
      update: opts.update.state(),
      backdrop: readBackdrop(store),
      path: url.pathname + (scopeQuery ? `?${scopeQuery}` : ''),
      ...resolveScope(store, url.searchParams.get('char')),
    };
    const redirect = (location: string): void => {
      res.writeHead(303, { location, 'cache-control': 'no-store' });
      res.end();
    };
    let status = 200;
    let body: string | undefined;
    let type = 'text/html; charset=utf-8';

    try {
      switch (url.pathname) {
        case '/api/summary':
          body = JSON.stringify(
            {
              character: ctx.character,
              totals: store.totals(ctx.character),
              sessions: store.listSessions(50, ctx.character),
              characters: store.characters(),
              lastScan: ctx.lastScan,
            },
            null,
            2,
          );
          type = 'application/json; charset=utf-8';
          break;

        case '/api/update':
          body = JSON.stringify(opts.update.state(), null, 2);
          type = 'application/json; charset=utf-8';
          break;

        case '/api/update/apply': {
          if (req.method !== 'POST') {
            status = 405;
            body = JSON.stringify({ error: 'POST to apply an update' });
            type = 'application/json; charset=utf-8';
            break;
          }
          await readForm(req); // drain the body; the action carries no fields
          const result = await opts.update.apply();
          // The banner's button is a plain form, so a browser goes back to the page it was on, where
          // the banner now shows progress (or why nothing started) and reloads when it is done.
          if (req.headers.accept?.includes('text/html')) {
            redirect(pageBehind(req, '/'));
            return;
          }
          status = result.ok ? 202 : 409;
          body = JSON.stringify(result, null, 2);
          type = 'application/json; charset=utf-8';
          break;
        }

        case '/api/update/channel': {
          if (req.method !== 'POST') {
            status = 405;
            body = page('Method not allowed', '<h1>405</h1><p>POST to change the update channel.</p>', {
              active: 'diagnostics',
            });
            break;
          }
          const form = await readForm(req);
          const channel: Channel = form.getAll('channel').includes('beta') ? 'beta' : 'stable';
          await opts.update.setChannel(channel);
          // The checkbox is on the banner of every page, so go back to the one it was clicked on.
          redirect(pageBehind(req, '/diagnostics'));
          return;
        }

        case '/api/update/check': {
          if (req.method !== 'POST') {
            status = 405;
            body = page('Method not allowed', '<h1>405</h1><p>POST to check for updates.</p>', {
              active: 'diagnostics',
            });
            break;
          }
          await readForm(req);
          await opts.update.recheck();
          res.writeHead(303, { location: '/diagnostics', 'cache-control': 'no-store' });
          res.end();
          return;
        }

        case '/api/session': {
          const id = intParam(url, 'id');
          const session = id ? store.session(id) : undefined;
          if (!id || !session) {
            status = 404;
            body = JSON.stringify({ error: 'no such session' });
          } else {
            body = JSON.stringify(
              {
                session,
                runs: store.segments(id),
                damage: store.abilities(id, 'damage'),
                healing: store.abilities(id, 'healing'),
                taken: store.abilities(id, 'taken'),
                encounters: store.encounters(id),
              },
              null,
              2,
            );
          }
          type = 'application/json; charset=utf-8';
          break;
        }

        case '/api/run': {
          const id = intParam(url, 'id');
          const run = id ? store.segment(id) : undefined;
          if (!id || !run) {
            status = 404;
            body = JSON.stringify({ error: 'no such run' });
          } else {
            body = JSON.stringify(
              {
                run,
                damage: store.segmentAbilities(id, 'damage'),
                healing: store.segmentAbilities(id, 'healing'),
                taken: store.segmentAbilities(id, 'taken'),
                history: store.runsForZone(run.zone_name, 50, run.character_guid ?? run.character_name).filter((r) => r.id !== id),
              },
              null,
              2,
            );
          }
          type = 'application/json; charset=utf-8';
          break;
        }

        case '/api/dashboards':
          body = JSON.stringify(
            store.dashboards().map((d) => ({ ...d, cards: store.dashboardCards(d.id) })),
            null,
            2,
          );
          type = 'application/json; charset=utf-8';
          break;

        case '/api/dashboard': {
          const id = intParam(url, 'id');
          const dashboard = id ? store.dashboard(id) : undefined;
          if (!id || !dashboard) {
            status = 404;
            body = JSON.stringify({ error: 'no such dashboard' });
          } else {
            const scope = metricScope(ctx.character, ctx.characterName, ctx.characterGuid, ctx.installs, ctx.store);
            body = JSON.stringify(
              {
                dashboard,
                cards: store.dashboardCards(id).map((card) => {
                  const metric = findMetric(store, card.metric);
                  if (!metric) return { ...card, metric: null, data: null };
                  const data = cardData(
                    store,
                    metric,
                    card.range_minutes,
                    Date.now(),
                    scope,
                  );
                  return {
                    ...card,
                    metric: {
                      id: metric.id,
                      label: metric.label,
                      group: metric.group,
                      shape: metric.shape,
                      unit: metric.unit,
                      description: metric.description,
                    },
                    data: {
                      rangeMinutes: card.range_minutes,
                      points: data.points,
                      total: data.total,
                      latest: data.latest,
                      previous: data.previous,
                    },
                  };
                }),
              },
              null,
              2,
            );
          }
          type = 'application/json; charset=utf-8';
          break;
        }

        case '/session': {
          const id = intParam(url, 'id');
          if (!id) {
            status = 400;
            body = page('Bad request', '<h1>400</h1><p>session id required.</p>', { active: 'sessions' });
          } else {
            const basisParam = url.searchParams.get('basis');
            const basis = basisParam === 'zone' || basisParam === 'all' ? basisParam : null;
            const html = renderSession(ctx, id, { basis });
            if (html === null) {
              status = 404;
              body = notFound(`No session ${id}.`);
            } else body = html;
          }
          break;
        }

        case '/run': {
          const id = intParam(url, 'id');
          if (!id) {
            status = 400;
            body = page('Bad request', '<h1>400</h1><p>run id required.</p>', { active: 'sessions' });
          } else {
            const html = renderRun(ctx, id);
            if (html === null) {
              status = 404;
              body = notFound(`No run ${id}.`);
            } else body = html;
          }
          break;
        }

        case '/api/addons':
          body = JSON.stringify(
            listAddons(installs).map((f) => {
              const read = readAddon(f);
              return {
                id: f.id,
                file: f.file,
                path: f.path,
                flavor: f.flavor,
                account: f.account,
                bytes: f.bytes,
                mtimeMs: f.mtimeMs,
                provider: f.known ?? null,
                state: read.state,
                warningCount: read.warnings.length,
                globals: read.summaries.map((s) => ({
                  name: s.name,
                  paths: s.paths,
                  trackable: s.numeric.filter((n) => !n.constant).length,
                })),
              };
            }),
            null,
            2,
          );
          type = 'application/json; charset=utf-8';
          break;

        case '/api/addon': {
          const id = url.searchParams.get('f');
          const file = id ? listAddons(installs).find((f) => f.id === id) : undefined;
          if (!file) {
            status = 404;
            body = JSON.stringify({ error: 'no such addon' });
          } else {
            const read = readAddon(file);
            body = JSON.stringify(
              {
                file: { id: file.id, file: file.file, bytes: file.bytes, mtimeMs: file.mtimeMs },
                state: read.state,
                reason: read.reason ?? null,
                warnings: read.warnings,
                globals: read.summaries.map((s) => ({
                  name: s.name,
                  paths: s.paths,
                  truncated: s.truncated,
                  metrics: s.numeric.map((c) => ({
                    path: c.path,
                    formatted: c.path.join('.'),
                    instances: c.instances,
                    min: c.numeric.min,
                    max: c.numeric.max,
                    samples: c.samples,
                    constant: c.constant,
                    score: c.score,
                  })),
                  texts: s.texts.map((t) => ({ path: t.path, instances: t.instances, samples: t.samples })),
                })),
              },
              null,
              2,
            );
          }
          type = 'application/json; charset=utf-8';
          break;
        }

        /* ---------------------------------------------------------------------------------------
         * Dashboards. Creating, renaming and deleting are POSTs so a link preview or a stray reload
         * cannot change anything; each one answers with a redirect back to a page.
         * ------------------------------------------------------------------------------------- */

        case '/dashboards':
          body = renderDashboards(ctx);
          break;

        case '/dashboard': {
          const id = intParam(url, 'id');
          if (!id) {
            status = 400;
            body = page('Bad request', '<h1>400</h1><p>dashboard id required.</p>', { active: 'dashboards' });
          } else {
            const html = renderDashboard(ctx, id);
            if (html === null) {
              status = 404;
              body = notFound(`No dashboard ${id}.`);
            } else body = html;
          }
          break;
        }

        case '/dashboard/card': {
          const id = intParam(url, 'id');
          if (!id) {
            status = 400;
            body = page('Bad request', '<h1>400</h1><p>dashboard id required.</p>', { active: 'dashboards' });
          } else {
            const html = renderAddCard(ctx, id);
            if (html === null) {
              status = 404;
              body = notFound(`No dashboard ${id}.`);
            } else body = html;
          }
          break;
        }

        case '/dashboard/card/edit': {
          const id = intParam(url, 'id');
          if (!id) {
            status = 400;
            body = page('Bad request', '<h1>400</h1><p>card id required.</p>', { active: 'dashboards' });
          } else {
            const html = renderEditCard(ctx, id);
            if (html === null) {
              status = 404;
              body = notFound(`No card ${id}.`);
            } else body = html;
          }
          break;
        }

        case '/dashboard/card/preview': {
          const values = cardValuesFrom({
            metric: url.searchParams.get('metric'),
            series: url.searchParams.getAll('series'),
            view: url.searchParams.get('view'),
            range: url.searchParams.get('range'),
            title: url.searchParams.get('title'),
            w: url.searchParams.get('w'),
            h: url.searchParams.get('h'),
          });
          const html = renderPreview(ctx, values);
          if (html === null) {
            status = 400;
            body = '<div class="empty">That data source no longer exists.</div>';
          } else body = html;
          break;
        }

        /* After a resize the grid asks for the same card at its new cell size: charts, the pie key
         * and table row counts are chosen from w/h, so a resized card never scrolls. */
        case '/dashboard/card/body': {
          const id = intParam(url, 'id');
          const w = Number(url.searchParams.get('w'));
          const h = Number(url.searchParams.get('h'));
          const html =
            id === null
              ? null
              : renderCardBody(
                  ctx,
                  id,
                  Number.isInteger(w) && w > 0 ? w : undefined,
                  Number.isInteger(h) && h > 0 ? h : undefined,
                );
          if (html === null) {
            status = 404;
            body = '<div class="empty">No such card.</div>';
          } else body = html;
          break;
        }

        case '/dashboards/create': {
          if (req.method !== 'POST') {
            status = 405;
            body = page('Method not allowed', '<h1>405</h1><p>POST to create a dashboard.</p>', { active: 'dashboards' });
            break;
          }
          const form = await readForm(req);
          const name = field(form, 'name', 60) || 'Untitled dashboard';
          redirect(`/dashboard?id=${store.createDashboard(name)}`);
          return;
        }

        case '/dashboards/example': {
          if (req.method !== 'POST') {
            status = 405;
            body = page('Method not allowed', '<h1>405</h1><p>POST to add the example dashboard.</p>', { active: 'dashboards' });
            break;
          }
          redirect(`/dashboard?id=${createExampleDashboard(store)}`);
          return;
        }

        case '/dashboard/rename': {
          if (req.method !== 'POST') {
            status = 405;
            body = page('Method not allowed', '<h1>405</h1><p>POST to rename a dashboard.</p>', { active: 'dashboards' });
            break;
          }
          const form = await readForm(req);
          const id = Number(form.get('id'));
          if (!Number.isInteger(id) || id <= 0 || !store.dashboard(id)) {
            status = 404;
            body = notFound('No such dashboard.');
            break;
          }
          const name = field(form, 'name', 60);
          if (name) store.renameDashboard(id, name);
          redirect(`/dashboard?id=${id}`);
          return;
        }

        case '/dashboard/delete': {
          if (req.method !== 'POST') {
            status = 405;
            body = page('Method not allowed', '<h1>405</h1><p>POST to delete a dashboard.</p>', { active: 'dashboards' });
            break;
          }
          const form = await readForm(req);
          const id = Number(form.get('id'));
          if (Number.isInteger(id) && id > 0) store.deleteDashboard(id);
          redirect('/dashboards');
          return;
        }

        case '/dashboard/card/add': {
          if (req.method !== 'POST') {
            status = 405;
            body = page('Method not allowed', '<h1>405</h1><p>POST to add a card.</p>', { active: 'dashboards' });
            break;
          }
          const form = await readForm(req);
          const dashboardId = Number(form.get('dashboard'));
          const dashboard =
            Number.isInteger(dashboardId) && dashboardId > 0 ? store.dashboard(dashboardId) : undefined;
          if (!dashboard) {
            status = 404;
            body = notFound('No such dashboard.');
            break;
          }
          const values = cardValuesFrom({
            metric: form.get('metric'),
            series: form.getAll('series'),
            view: form.get('view'),
            range: form.get('range'),
            title: form.get('title'),
          });
          const metric = findMetric(store, values.metric);

          if (!metric) {
            status = 400;
            body = renderAddCard(ctx, dashboardId, { error: 'Choose a data source from the list.', values }) ?? '';
            break;
          }
          if (!isCardView(values.view)) {
            status = 400;
            body = renderAddCard(ctx, dashboardId, { error: 'Choose how to display the card.', values }) ?? '';
            break;
          }
          if (!viewFits(metric.shape, values.view)) {
            status = 400;
            body =
              renderAddCard(ctx, dashboardId, {
                error: `${values.view} does not fit ${metric.label}. Pick one of: ${viewsFor(metric.shape).join(', ')}.`,
                values,
              }) ?? '';
            break;
          }
          const size = DEFAULT_SIZE[values.view];
          store.addDashboardCard({
            dashboardId,
            metric: metric.id,
            view: values.view,
            title: values.title || metric.label,
            rangeMinutes: values.rangeMinutes,
            w: size.w,
            h: size.h,
          });
          redirect(`/dashboard?id=${dashboardId}`);
          return;
        }

        case '/dashboard/card/update': {
          if (req.method !== 'POST') {
            status = 405;
            body = page('Method not allowed', '<h1>405</h1><p>POST to update a card.</p>', { active: 'dashboards' });
            break;
          }
          const form = await readForm(req);
          const id = Number(form.get('id'));
          const card = Number.isInteger(id) && id > 0 ? store.dashboardCard(id) : undefined;
          if (!card) {
            status = 404;
            body = notFound('No such card.');
            break;
          }
          const values = cardValuesFrom({
            metric: form.get('metric'),
            series: form.getAll('series'),
            view: form.get('view'),
            range: form.get('range'),
            title: form.get('title'),
            w: card.w,
            h: card.h,
          });
          const metric = findMetric(store, values.metric);
          const fail = (error: string): void => {
            status = 400;
            body = renderEditCard(ctx, id, { error, values }) ?? '';
          };

          if (!metric) {
            fail('Choose a data source from the list.');
            break;
          }
          if (!isCardView(values.view)) {
            fail('Choose how to display the card.');
            break;
          }
          if (!viewFits(metric.shape, values.view)) {
            fail(`${values.view} does not fit ${metric.label}. Pick one of: ${viewsFor(metric.shape).join(', ')}.`);
            break;
          }
          store.updateDashboardCard(id, {
            title: values.title || metric.label,
            metric: metric.id,
            view: values.view,
            rangeMinutes: values.rangeMinutes,
          });
          redirect(`/dashboard?id=${card.dashboard_id}`);
          return;
        }

        case '/dashboard/layout': {
          if (req.method !== 'POST') {
            status = 405;
            body = page('Method not allowed', '<h1>405</h1><p>POST a layout to save it.</p>', { active: 'dashboards' });
            break;
          }
          let payload: unknown;
          try {
            payload = await readJson(req);
          } catch {
            status = 400;
            body = JSON.stringify({ error: 'invalid json' });
            type = 'application/json; charset=utf-8';
            break;
          }
          const body0 = (payload ?? {}) as { dashboard?: unknown; items?: unknown };
          const dashboardId = Number(body0.dashboard);
          if (!Number.isInteger(dashboardId) || dashboardId <= 0 || !store.dashboard(dashboardId)) {
            status = 404;
            body = JSON.stringify({ error: 'no such dashboard' });
            type = 'application/json; charset=utf-8';
            break;
          }
          if (!Array.isArray(body0.items)) {
            status = 400;
            body = JSON.stringify({ error: 'items must be an array' });
            type = 'application/json; charset=utf-8';
            break;
          }
          const items: { id: number; x: number; y: number; w: number; h: number }[] = [];
          for (const raw of body0.items.slice(0, 200)) {
            const item = (raw ?? {}) as Record<string, unknown>;
            const id = Number(item.id);
            const x = Number(item.x);
            const y = Number(item.y);
            const w = Number(item.w);
            const h = Number(item.h);
            if (![id, x, y, w, h].every((n) => Number.isFinite(n))) continue;
            items.push({ id, x, y, w, h });
          }
          const saved = store.saveDashboardLayout(dashboardId, items);
          body = JSON.stringify({ saved });
          type = 'application/json; charset=utf-8';
          break;
        }

        case '/dashboard/card/remove': {
          if (req.method !== 'POST') {
            status = 405;
            body = page('Method not allowed', '<h1>405</h1><p>POST to remove a card.</p>', { active: 'dashboards' });
            break;
          }
          const form = await readForm(req);
          const id = Number(form.get('id'));
          const back = Number(form.get('dashboard'));
          const dashboardId = Number.isInteger(id) && id > 0 ? store.removeDashboardCard(id) : 0;
          redirect(
            dashboardId > 0
              ? `/dashboard?id=${dashboardId}`
              : Number.isInteger(back) && back > 0
                ? `/dashboard?id=${back}`
                : '/dashboards',
          );
          return;
        }

        case '/addons':
          body = renderAddons(ctx);
          break;
        case '/sensor':
          body = renderSensor(ctx);
          break;

        case '/costs':
          body = renderCosts(ctx, { kind: url.searchParams.get('kind'), basis: url.searchParams.get('basis') });
          break;
        case '/costs/run': {
          const html = renderCostRun(
            ctx,
            url.searchParams.get('run') ?? '',
            url.searchParams.get('who') ?? '',
            url.searchParams.get('basis'),
          );
          if (html === null) {
            status = 404;
            body = notFound('No such run cost. The run may have no consumables logged.');
          } else body = html;
          break;
        }

        case '/tracked':
          body = renderTracked(ctx, { who: url.searchParams.get('who'), id: url.searchParams.get('id') });
          break;

        case '/addon/data/node': {
          const html = renderDataNode(ctx, url);
          if (html === null) {
            status = 404;
            body = '<p class="sub">That part of the file is gone. Reload the page.</p>';
          } else body = html;
          break;
        }

        case '/track/new': {
          const html = renderTrackDialog(ctx, url);
          if (html === null) {
            status = 404;
            body = page('Not found', '<h1>404</h1><p>That addon or property no longer exists.</p><p><a href="/addons">Back to addons</a></p>', {
              active: 'addons',
            });
          } else body = html;
          break;
        }

        case '/track': {
          if (req.method !== 'POST') {
            status = 405;
            body = page('Method not allowed', '<h1>405</h1><p>POST to track a property.</p>', { active: 'addons' });
            break;
          }
          const form = await readForm(req);
          const file = listAddons(installs).find((f) => f.id === (form.get('f') ?? ''));
          // The tracked page's character picker sends the character and where they are as one choice.
          const [pickedPath, pickedEntity] = readPick(form.get('pick'));
          const segments = decodePath(pickedPath ?? form.get('path')).slice(0, 24);
          if (!file || segments.length === 0) {
            status = 400;
            body = page(
              'Bad request',
              '<h1>400</h1><p>That addon or property no longer exists.</p><p><a href="/addons">Back to addons</a></p>',
              { active: 'addons' },
            );
            break;
          }
          const unit = trackUnit(form.get('unit'));
          const kind = form.get('kind') === 'set' ? 'set' : 'number';
          // A chosen entity must be one the addon actually holds, or the series would be created
          // and then never sample: a typo would look like a parser bug for as long as it existed.
          const wanted = (pickedEntity ?? form.get('entity') ?? '').trim().slice(0, 80);
          // The picker cannot know the name in advance either, so it sends the label's stem.
          const base = form.get('labelBase');
          const label = (
            base ? `${base} · ${wanted}` : form.get('label') || segments[segments.length - 1] || 'value'
          ).slice(0, 80);
          // The dialog's "each character separately": one pinned series per character, in one go.
          const mode = form.get('mode');
          if (mode === 'each' && kind === 'number') {
            const choices = trackPreview(listAddons(installs), file, segments).entities.slice(0, 40);
            const stem = (form.get('label') || segments.filter((s) => s !== '*').at(-1) || 'value').slice(0, 60);
            const ids = choices.map((c) =>
              store.addTrackedMetric({
                addonFile: file.file,
                globalName: segments[0] ?? '',
                path: segments,
                label: `${stem} · ${c.entity}`.slice(0, 80),
                unit,
                kind,
                entity: c.entity,
              }),
            );
            if (ids.length === 0) {
              status = 400;
              body = page('Bad request', '<h1>400</h1><p>That property has no characters to track separately.</p>', { active: 'addons' });
              break;
            }
            addTrackedCards(store, form.getAll('dashboard'), ids, stem);
            sampleTracked(store, installs);
            redirect(`/tracked?id=${ids[0]}`);
            return;
          }
          let entity: string | null = null;
          if (wanted || mode === 'one') {
            const rel = segments.slice(1);
            // Every account's copy: sampling follows whichever one holds the character.
            const keys = listAddons(installs)
              .filter((f) => f.file === file.file)
              .flatMap((f) => {
                const global = readAddon(f).globals.find((g) => g.name === (segments[0] ?? ''));
                return global && isTable(global.value)
                  ? entityOptions(global.value, rel).filter(
                      (key) => collectValues(global.value, pinEntity(rel, key)).length > 0,
                    )
                  : [];
              });
            if (!keys.includes(wanted)) {
              status = 400;
              body = page(
                'Bad request',
                `<h1>400</h1><p><b>${esc(wanted)}</b> is not in <span class="mono">${esc(
                  file.file,
                )}</span> at that path. Pick one of: ${keys.map(esc).join(', ') || 'nothing — that path has no wildcard'}.</p>
                 <p><a href="/addons">Back to addons</a></p>`,
                { active: 'addons' },
              );
              break;
            }
            entity = wanted;
          }
          const added = store.addTrackedMetric({
            addonFile: file.file,
            globalName: segments[0] ?? '',
            path: segments,
            label,
            unit,
            kind,
            entity,
          });
          addTrackedCards(store, form.getAll('dashboard'), [added], label);
          // Sample immediately so the first value appears without waiting for the next flush.
          sampleTracked(store, installs);
          res.writeHead(303, { location: `/tracked?id=${added}`, 'cache-control': 'no-store' });
          res.end();
          return;
        }

        case '/untrack': {
          if (req.method !== 'POST') {
            status = 405;
            body = page('Method not allowed', '<h1>405</h1><p>POST to stop tracking.</p>', { active: 'tracked' });
            break;
          }
          const form = await readForm(req);
          const id = Number(form.get('id'));
          if (Number.isInteger(id) && id > 0) store.stopTrackedMetric(id);
          const who = form.get('who');
          const location = who ? `/tracked?who=${encodeURIComponent(who)}` : '/tracked';
          res.writeHead(303, { location, 'cache-control': 'no-store' });
          res.end();
          return;
        }
        case '/tracked/hide':
        case '/tracked/unhide': {
          if (req.method !== 'POST') {
            status = 405;
            body = page('Method not allowed', '<h1>405</h1><p>POST to hide or unhide a character.</p>', {
              active: 'tracked',
            });
            break;
          }
          const form = await readForm(req);
          const key = (form.get('key') ?? '').trim().slice(0, 200);
          // `*` is the Tracked page's "shared and totals" group, which is no one to hide.
          if (key && key !== '*') {
            if (url.pathname === '/tracked/hide') store.hideCharacter(key, (form.get('name') ?? '').trim().slice(0, 80));
            else store.unhideCharacter(key);
          }
          // Back to the page the button was on, and only ever a Tracked page.
          const back = form.get('back') ?? '';
          const location = /^\/tracked(?:\?[^\s]*)?$/.test(back) ? back : '/tracked';
          res.writeHead(303, { location, 'cache-control': 'no-store' });
          res.end();
          return;
        }

        case '/api/query/run': {
          type = 'application/json; charset=utf-8';
          if (req.method !== 'POST') {
            status = 405;
            body = JSON.stringify({ ok: false, error: { code: 'method', message: 'POST a query to run it.' } });
            break;
          }
          let payload: unknown;
          try {
            payload = await readJson(req);
          } catch {
            status = 400;
            body = JSON.stringify({ ok: false, error: { code: 'json', message: 'invalid json' } });
            break;
          }
          const params = paramsFromJson((payload ?? {}) as Record<string, unknown>);
          const file = listAddons(installs).find((f) => f.id === (params.get('f') ?? ''));
          if (!file) {
            status = 404;
            body = JSON.stringify({ ok: false, error: { code: 'gone', message: 'That addon file no longer exists.' } });
            break;
          }
          const values = queryValuesFrom(params);
          const result = await runOnFile(store, installs, file, values.expression, values.accounts);
          body = JSON.stringify({
            ok: result.ok,
            kind: result.ok ? result.kind : null,
            elapsedMs: result.elapsedMs,
            error: result.ok ? null : result.error,
            statusHtml: statusHtml(result),
            resultHtml: resultHtml(result),
            viewsHtml: viewsHtml(result, values.display),
            previewHtml: previewHtml(store, result, values),
          });
          break;
        }

        case '/addon/query/run': {
          if (req.method !== 'POST') {
            redirect('/addons');
            return;
          }
          const form = await readForm(req);
          const file = listAddons(installs).find((f) => f.id === (form.get('f') ?? ''));
          if (!file) {
            status = 404;
            body = notFound('No addon with that id. It may have been removed or renamed.');
            break;
          }
          const values = queryValuesFrom(form);
          const result = await runOnFile(store, installs, file, values.expression, values.accounts);
          const at = new URL(queryUrl(file.id, form.get('acct'), values.q), url);
          body = renderQuery(ctx, at, { values, res: result }) ?? notFound('That addon file no longer exists.');
          break;
        }

        case '/query/save': {
          if (req.method !== 'POST') {
            redirect('/addons');
            return;
          }
          const form = await readForm(req);
          const file = listAddons(installs).find((f) => f.id === (form.get('f') ?? ''));
          if (!file) {
            status = 404;
            body = notFound('No addon with that id. It may have been removed or renamed.');
            break;
          }
          const values = queryValuesFrom(form);
          const asNew = form.get('asNew') === '1';
          const at = new URL(queryUrl(file.id, form.get('acct'), values.q), url);
          const result = await runOnFile(store, installs, file, values.expression, values.accounts);
          const problem = !values.name
            ? 'Give the query a name, so you can find it on dashboards.'
            : !result.ok
              ? `The query does not run yet: ${result.error.message}`
              : values.display && !(viewsForKind(result.kind, result.result) as string[]).includes(values.display)
                ? `A ${result.kind} result cannot be shown as ${values.display}. Pick one of: ${viewsForKind(result.kind, result.result).join(', ')}.`
                : null;
          if (problem || !result.ok) {
            status = 400;
            body = renderQuery(ctx, at, { values, res: result, error: problem ?? 'The query does not run yet.' }) ?? notFound('That addon file no longer exists.');
            break;
          }
          const display = pickView(result.kind, result.result, values.display);
          const id = store.saveQuery({
            id: asNew ? null : values.q,
            name: values.name,
            sourceFile: file.file,
            expression: values.expression,
            accounts: values.accounts,
            kind: result.kind,
            unit: values.unit,
            display,
            record: values.record,
            surfaces: values.surfaces,
            recipe: values.recipe ?? null,
          });
          // Record the first point now, so the dashboard card has something to show.
          const saved = store.query(id)!;
          await sampleQuery(store, saved, listAddons(installs), queryPool(), { force: true });
          const boards = new Set(store.dashboards().map((d) => d.id));
          for (const raw of new Set(values.dashboards)) {
            const dashboardId = Number(raw);
            if (!boards.has(dashboardId)) continue;
            store.addDashboardCard({ dashboardId, metric: `query:${id}`, title: values.name, view: display, ...DEFAULT_SIZE[display] });
          }
          redirect(`${queryUrl(file.id, form.get('acct'), id)}&saved=1`);
          return;
        }

        case '/query/delete': {
          if (req.method !== 'POST') {
            redirect('/addons');
            return;
          }
          const form = await readForm(req);
          const id = Number(form.get('id'));
          if (Number.isInteger(id) && id > 0) store.deleteQuery(id);
          const f = form.get('f');
          redirect(f && listAddons(installs).some((x) => x.id === f) ? queryUrl(f, null, null) : '/addons');
          return;
        }

        case '/query': {
          // A stable link to a saved query, wherever its file is now.
          const q = store.query(Number(url.searchParams.get('id')));
          const file = q ? listAddons(installs).find((f) => f.file.toLowerCase() === q.source_file.toLowerCase()) : undefined;
          if (!q || !file) {
            status = 404;
            body = notFound(q ? `${q.source_file} is not installed any more.` : 'That query no longer exists.');
            break;
          }
          redirect(queryUrl(file.id, null, q.id));
          return;
        }

        case '/api/queries':
          type = 'application/json; charset=utf-8';
          body = JSON.stringify(
            store.queries().map((q) => ({ ...q, surfaces: JSON.parse(q.surfaces) as string[], latest: store.latestQuerySample(q.id) ?? null })),
          );
          break;

        case '/api/series': {
          type = 'application/json; charset=utf-8';
          const series = listSeries(store, installs, {
            addon: url.searchParams.get('addon') ?? undefined,
            character: url.searchParams.get('character') ?? undefined,
            comparable: url.searchParams.get('comparable') === '1',
          });
          const latest = latestBySeries(store, series.map((x) => x.id));
          body = JSON.stringify(series.map((x) => ({ ...x, latest: latest.get(x.id) ?? null })));
          break;
        }

        case '/api/series/samples': {
          type = 'application/json; charset=utf-8';
          const since = Number(url.searchParams.get('since'));
          body = JSON.stringify(seriesSamples(store, url.searchParams.get('id') ?? '', Number.isFinite(since) && since > 0 ? since : null));
          break;
        }

        case '/addon': {
          const html = renderAddon(ctx, url);
          if (html === null) {
            status = 404;
            body = notFound('No addon with that id. It may have been removed or renamed.');
          } else body = html;
          break;
        }

        case '/runs':
          body = renderRuns(ctx, { kind: url.searchParams.get('kind') });
          break;
        case '/pvp':
          body = renderPvp(ctx);
          break;
        case '/people':
          body = renderPeople(ctx);
          break;
        case '/people/role': {
          if (req.method !== 'POST') {
            redirect('/people');
            return;
          }
          const form = await readForm(req);
          const guid = (form.get('guid') ?? '').slice(0, 128);
          const role = form.get('role');
          if (guid) {
            setMemberRole(store, guid, role === 'damage' || role === 'healing' || role === 'tank' ? role : null);
            // Roles decide which tiers apply: grade every raid roster again.
            for (const card of scorecards(store).filter((c) => c.subjects === 'members'))
              void gradeCard(store, installs, card, queryPool(), { full: true }).catch(() => undefined);
          }
          redirect(`/person?guid=${encodeURIComponent(guid)}`);
          return;
        }
        case '/person': {
          const guid = (url.searchParams.get('guid') ?? '').slice(0, 128);
          const html = guid ? renderPerson(ctx, guid) : null;
          if (html === null) {
            status = 404;
            body = notFound('No one with that id has grouped with you in these logs.');
          } else body = html;
          break;
        }
        case '/appearance':
          body = renderAppearance(ctx);
          break;

        case '/api/backdrop': {
          if (req.method !== 'POST') {
            status = 405;
            body = page('Method not allowed', '<h1>405</h1><p>POST to choose a backdrop.</p>', { active: 'appearance' });
            break;
          }
          const form = await readForm(req);
          const raw = form.get('backdrop') ?? 'keep';
          const dimRaw = form.get('dim');
          const dim = dimRaw === 'strong' ? 'strong' : dimRaw === 'normal' ? 'normal' : undefined;
          saveBackdrop(store, raw === 'keep' ? readBackdrop(store).backdrop : parseBackdrop(raw), dim);
          redirect('/appearance');
          return;
        }

        case '/api/backdrop/upload': {
          const json = (code: number, value: unknown): void => {
            res.writeHead(code, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
            res.end(JSON.stringify(value));
          };
          if (req.method !== 'POST') return json(405, { error: 'POST an image to upload it.' });
          const chunks: Buffer[] = [];
          let size = 0;
          for await (const chunk of req) {
            size += (chunk as Buffer).length;
            if (size > MAX_UPLOAD) break;
            chunks.push(chunk as Buffer);
          }
          if (size > MAX_UPLOAD) return json(413, { error: `That image is over ${MAX_UPLOAD / 1024 / 1024} MB.` });
          try {
            const file = await saveUpload(opts.dbPath, url.searchParams.get('name') ?? 'backdrop', Buffer.concat(chunks));
            saveBackdrop(store, { kind: 'image', file });
            return json(200, { ok: true, file });
          } catch (err) {
            return json(400, { error: (err as Error).message });
          }
        }

        case '/api/backdrop/remove': {
          if (req.method !== 'POST') {
            status = 405;
            body = page('Method not allowed', '<h1>405</h1><p>POST to delete an image.</p>', { active: 'appearance' });
            break;
          }
          const form = await readForm(req);
          const file = form.get('file') ?? '';
          await removeArtImage(opts.dbPath, file);
          const current = readBackdrop(store).backdrop;
          if (current.kind === 'image' && current.file === file) saveBackdrop(store, { kind: 'auto' });
          redirect('/appearance');
          return;
        }

        case '/connect': {
          const lanNow = opts.lan.state();
          body = renderConnect(ctx, { lan: lanNow.enabled, addresses: lanNow.addresses, port: opts.port });
          break;
        }

        case '/api/lan': {
          if (req.method === 'GET') {
            res.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
            res.end(JSON.stringify({ enabled: opts.lan.state().enabled, switching: lanSwitching }));
            return;
          }
          if (req.method !== 'POST') {
            status = 405;
            body = page('Method not allowed', '<h1>405</h1><p>POST to change LAN access.</p>', { active: 'connect' });
            break;
          }
          const form = await readForm(req);
          const on = form.get('lan') === 'on';
          // Answer first, then flip: setEnabled rebinds the listener and drops open connections —
          // this one included — so doing it inline would cut the reply off mid-flight.
          //
          // The answer is a small waiting page, not a redirect: a 303 sent the browser straight back
          // to /connect while the listener was down, and about half the time it landed in the gap
          // and showed the browser's own "connection refused" page. The page polls GET /api/lan and
          // moves on once the new listener answers with the switch finished.
          lanSwitching = true;
          res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
          res.end(lanSwitchPage(on));
          res.on('finish', () => {
            setImmediate(() => {
              opts.lan
                .setEnabled(on)
                .catch((err) => console.error('lan toggle failed:', err))
                .finally(() => {
                  lanSwitching = false;
                });
            });
          });
          return;
        }
        case '/api/logs/archive': {
          // The opt-in for zipping old combat logs. An unticked box sends nothing, so the hidden
          // field is what says "off".
          if (req.method !== 'POST') {
            status = 405;
            body = page('Method not allowed', '<h1>405</h1><p>POST to change log archiving.</p>', { active: 'diagnostics' });
            break;
          }
          const form = await readForm(req);
          const days = Number(form.get('days'));
          saveArchiveSettings(store, {
            enabled: form.getAll('archive').includes('on'),
            days: (ARCHIVE_DAY_CHOICES as readonly number[]).includes(days) ? days : archiveSettings(store).days,
          });
          // Start now rather than on the next scan, so the page comes back with the bar already moving.
          archiveOldLogs(store, installs, (m) => console.log(m)).catch((err) => console.error('archive failed:', err));
          redirect('/diagnostics#log-archive');
          return;
        }
        case '/api/logs/progress': {
          // Polled by the Log archive section while a pass runs; null once nothing is running.
          res.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
          res.end(JSON.stringify(archiveProgress()));
          return;
        }
        case '/api/logs/restore': {
          if (req.method !== 'POST') {
            status = 405;
            body = page('Method not allowed', '<h1>405</h1><p>POST to restore archived logs.</p>', { active: 'diagnostics' });
            break;
          }
          await readForm(req); // drain the body; the action carries no fields
          // Unzipping can take a while; the page shows progress and refreshes on its own.
          if (!archiveBusy()) {
            restoreArchives(store, installs, (m) => console.log(m)).catch((err) =>
              console.error('restore failed:', err),
            );
          }
          redirect('/diagnostics#log-archive');
          return;
        }
        case '/diagnostics':
          body = renderDiagnostics(ctx);
          break;
        case '/':
          body = renderHome(ctx);
          break;

        default: {
          if (url.pathname.startsWith('/scorecard') || url.pathname.startsWith('/api/scorecard')) {
            const r = await handleScorecards(ctx, req, url);
            if (r && 'redirect' in r) {
              redirect(r.redirect);
              return;
            }
            if (r) {
              status = r.status ?? 200;
              body = r.body;
              if (r.type) type = r.type;
            } else {
              status = 404;
              body = notFound('That scorecard no longer exists.');
            }
            break;
          }
          if (url.pathname === '/manifest.webmanifest') {
            body = WEB_MANIFEST;
            type = 'application/manifest+json; charset=utf-8';
            break;
          }
          // The icons are binary and never change within a version: bytes, cached for a day.
          const icon = ICON_FILES[url.pathname];
          if (icon) {
            const bytes = await readFile(iconFile(icon.name)).catch(() => null);
            if (bytes) {
              res.writeHead(200, {
                'content-type': icon.type,
                'cache-control': 'public, max-age=86400',
                'x-content-type-options': 'nosniff',
              });
              res.end(bytes);
              return;
            }
            status = 404;
            body = 'icon not found';
            type = 'text/plain; charset=utf-8';
            break;
          }
          // Your local art, served as raw bytes straight from the folder beside the database.
          if (url.pathname.startsWith('/art/')) {
            const art = resolveArt(opts.dbPath, decodeURIComponent(url.pathname.slice('/art/'.length)));
            // Wallpapers are megabytes and every page paints one: let the browser keep it and ask
            // only whether it changed (a replaced background.jpg keeps its name).
            const modified = art ? await stat(art.file).then((st) => st.mtime.toUTCString()).catch(() => null) : null;
            if (art && modified && req.headers['if-modified-since'] === modified) {
              res.writeHead(304, { 'cache-control': 'no-cache', 'last-modified': modified });
              res.end();
              return;
            }
            const bytes = art ? await readFile(art.file).catch(() => null) : null;
            if (art && bytes) {
              res.writeHead(200, {
                'content-type': art.type,
                'cache-control': 'no-cache',
                ...(modified ? { 'last-modified': modified } : {}),
                'x-content-type-options': 'nosniff',
              });
              res.end(bytes);
              return;
            }
            // Every page asks for the backdrop, and most machines have none: an empty answer keeps
            // that from logging a 404 in the console on every page load.
            if (url.pathname === '/art/background') {
              res.writeHead(204, { 'cache-control': 'no-store' });
              res.end();
              return;
            }
            status = 404;
            body = 'no art here';
            type = 'text/plain; charset=utf-8';
            break;
          }
          const asset = ASSETS[url.pathname];
          // Bundled images are bytes, not text, and never change within a build.
          if (asset?.type.startsWith('image/')) {
            const bytes = await readFile(asset.file).catch(() => null);
            if (bytes) {
              res.writeHead(200, { 'content-type': asset.type, 'cache-control': 'public, max-age=86400', 'x-content-type-options': 'nosniff' });
              res.end(bytes);
              return;
            }
          }
          const content = asset ? await readFile(asset.file, 'utf8').catch(() => null) : null;
          if (asset && content !== null) {
            body = content;
            type = asset.type;
          } else if (asset) {
            status = 404;
            body = 'asset not found';
            type = 'text/plain; charset=utf-8';
          } else {
            status = 404;
            body = notFound(`No page at ${url.pathname}.`);
          }
        }
      }
    } catch (err) {
      status = 500;
      body = page(
        'Error',
        `<h1>500</h1><div class="notice warn">This page failed to render.</div>
         <pre class="mono">${esc((err as Error).stack ?? String(err))}</pre>`,
        { active: 'sessions' },
      );
    }
    if (body === undefined) {
      status = 500;
      body = page('Error', '<h1>500</h1><p>This route produced no response.</p>', { active: 'sessions' });
    }
    res.writeHead(status, { 'content-type': type, 'cache-control': 'no-store' });
    res.end(body);
  });
  server.listen(opts.port, opts.lan.state().enabled ? '0.0.0.0' : '127.0.0.1');
  return server;
}

/**
 * Move the listener between the LAN (0.0.0.0) and this machine alone (127.0.0.1) without losing the
 * request handler or the port. The same net.Server can be closed and re-listened; open keep-alive
 * sockets are dropped so close() finishes promptly rather than waiting for idle browsers.
 */
export async function rebindServer(server: Server, port: number, enabled: boolean): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    server.close((err) => (err ? reject(err) : resolve()));
    server.closeAllConnections?.();
  });
  server.listen(port, enabled ? '0.0.0.0' : '127.0.0.1');
  await listening(server, port);
}

/**
 * Resolves once the server is listening; rejects with a readable reason when it cannot.
 *
 * The usual failure is another PortalStone already on the port (the service, while a dev run
 * starts). Knowing that before the first scan matters: a second agent that scans first writes the
 * same rows as the first, and only then discovers it has nowhere to serve them.
 */
export function listening(server: Server, port: number): Promise<void> {
  return new Promise((resolve, reject) => {
    const onError = (err: NodeJS.ErrnoException): void => {
      server.off('listening', onListening);
      reject(
        err.code === 'EADDRINUSE'
          ? new Error(
              `port ${port} is already in use — another PortalStone (the service?) is probably running. ` +
                'Stop it (serv stop portalstone) or pass --port.',
            )
          : err,
      );
    };
    const onListening = (): void => {
      server.off('error', onError);
      resolve();
    };
    server.once('error', onError);
    server.once('listening', onListening);
  });
}

/** The character picker's value: `[path, entity]` as JSON. Anything else is no choice at all. */
function readPick(raw: string | null): [string | null, string | null] {
  try {
    const [path, entity] = JSON.parse(raw ?? '') as unknown[];
    if (typeof path === 'string' && typeof entity === 'string') return [path, entity];
  } catch {
    // not the picker
  }
  return [null, null];
}
