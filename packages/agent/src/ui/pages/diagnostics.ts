/**
 * Diagnostics: the bug report.
 *
 * Everything here is about the ingest, not the gameplay: which log files were found, what layout
 * the parser calibrated to, how far it has read, and what failed. When a number looks wrong, the
 * answer is usually on this page.
 */
import { preReleaseToggle, baseName, failingCount, cards, logAnchor, metas, page, section, table } from '../shell';
import { ago, esc, num, plural, size } from '../format';
import type { Ctx } from '../context';
import { itemNameConfigFromEnv, lastItemNameError } from '../../items';
import { PROVIDERS } from '../../providers';
import { VERSION } from '../../../../core/src/version';
import { ARCHIVE_DAY_CHOICES, archiveProgress, archiveSettings, archiveSummary, type ArchiveProgress } from '../../archive';


/** Updates: current version, the pre-release choice, last check, and what (if anything) is available. */
function updatesSection(u: NonNullable<Ctx['update']>): string {
  const status = u.latest
    ? `<span class="pill ok">v${esc(u.latest.version)} available</span> <a href="${esc(u.latest.url)}" target="_blank" rel="noopener">release notes</a>`
    : u.checkError
      ? `<span class="pill warn">check failed</span> <span class="sub">${esc(u.checkError)}</span>`
      : '<span class="pill ok">up to date</span>';
  return section(
    'updates',
    `<ul class="plain">
       <li>installed: <b>v${esc(u.current)}</b>${u.installed ? '' : ' <span class="sub">(not a service install — download new versions from the release page)</span>'}</li>
       <li>offering: <b>${u.channel === 'beta' ? 'stable releases and pre-releases' : 'stable releases only'}</b></li>
       <li>last checked: ${u.checkedAt ? ago(u.checkedAt) : 'not yet'}</li>
       <li>${status}</li>
     </ul>
     <div class="form" style="margin-top:10px">
       <form method="post" action="/api/update/check"><button type="submit" class="linkbtn">Check now</button></form>
       ${preReleaseToggle(u)}
     </div>`,
    'how new builds reach this machine',
  );
}

/** Log archiving: the opt-in, what it would free, what it has done, and the way back. */
function archiveSection(ctx: Ctx): string {
  const settings = archiveSettings(ctx.store);
  const s = archiveSummary(ctx.store, ctx.installs, settings.days);
  let last = '';
  try {
    const r = JSON.parse(ctx.store.meta('logs.archive.result') ?? 'null') as
      | { at: number; archived?: number; freedBytes?: number; kept?: number; skipped?: number; restored?: number }
      | null;
    if (r) {
      last =
        r.restored !== undefined
          ? `last run ${ago(r.at)}: ${plural(r.restored, 'log')} unzipped back to text`
          : `last run ${ago(r.at)}: ${plural(r.archived ?? 0, 'log')} zipped, ${size(r.freedBytes ?? 0)} freed` +
            ((r.kept ?? 0) > 0 ? `, ${plural(r.kept ?? 0, 'log')} still open elsewhere (retried later)` : '') +
            ((r.skipped ?? 0) > 0 ? `, ${num(r.skipped ?? 0)} left alone (see the service log)` : '');
    }
  } catch {
    last = '';
  }
  const days = ARCHIVE_DAY_CHOICES.map(
    (d) => `<option value="${d}"${d === settings.days ? ' selected' : ''}>${d} days</option>`,
  ).join('');
  // A zip is about a twelfth of the text it holds; say what turning it on would roughly free.
  const estimate = s.eligible > 0 ? ` (about ${size(Math.round(s.eligibleBytes * 0.92))} freed)` : '';
  const running = archiveProgress();
  return `<div id="log-archive">${section(
    'log archive',
    `<ul class="plain">
       <li>combat logs as text: <b>${plural(s.logs - s.archived, 'file')}</b>, ${size(s.textBytes)}</li>
       <li>zipped: <b>${plural(s.archived, 'file')}</b>${
         s.archived ? `, ${size(s.archivedZipBytes)} on disk (${size(s.archivedTextBytes)} as text)` : ''
       }</li>
       <li>older than ${settings.days} days and ready to zip: <b>${plural(s.eligible, 'file')}</b>, ${size(s.eligibleBytes)}${estimate}</li>
       ${last && !running ? `<li>${esc(last)}</li>` : ''}
     </ul>
     ${running ? progressBlock(running) : ''}
     <form class="form" method="post" action="/api/logs/archive">
       <input type="hidden" name="archive" value="off">
       <label><input type="checkbox" name="archive" value="on" autocomplete="off"${settings.enabled ? ' checked' : ''}>
         Zip combat logs older than</label>
       <select name="days" class="unit">${days}</select>
       <button type="submit" class="linkbtn">Save</button>
     </form>
     <div class="sub">Each old log becomes its own zip in <span class="mono">Logs\\Archive</span>, which Windows opens with a
       double-click. A log is only zipped once PortalStone has read all of it, it is not the newest log, and nothing has
       written to it for a day. The zip is read back and checked against the original before the original is removed,
       and PortalStone keeps reading the zips, so your stats do not change. Other tools that read combat logs, such as
       uploaders, only see the text files: upload a log before it is zipped, or restore them.</div>
     ${
       s.archived && !running
         ? `<form class="form" method="post" action="/api/logs/restore">
              <button type="submit" class="linkbtn">Restore all as text</button>
              <span class="sub">Unzips every log in the Archive folder back into Logs and turns zipping off.</span>
            </form>`
         : ''
     }`,
    'zip old combat logs to save disk space, never delete them',
  )}</div>`;
}

/** The line under the bar. The page's script writes the same text as the pass moves on. */
export function progressText(p: ArchiveProgress, now = Date.now()): string {
  // Zipping reads each log twice (zip, then check), so show the logs' own size, not the bytes read.
  const per = p.kind === 'zip' ? 2 : 1;
  const frac = p.bytes > 0 ? p.bytesDone / p.bytes : 0;
  const elapsed = now - p.startedAt;
  let eta = '';
  if (frac > 0.02 && elapsed > 3000) {
    const left = Math.max(0, (elapsed * (1 - frac)) / frac / 1000);
    eta = left < 60 ? ' · less than a minute left' : ` · about ${Math.round(left / 60)} min left`;
  }
  return `${p.kind === 'zip' ? 'Zipping' : 'Unzipping'} log ${Math.min(p.filesDone + 1, p.files)} of ${p.files} · ${size(
    p.bytesDone / per,
  )} of ${size(p.bytes / per)}${eta}`;
}

/**
 * A live bar while a pass runs. It polls /api/logs/progress every second and reloads the page once
 * the pass is over, so the counts and the last-run line above come back up to date.
 */
function progressBlock(p: ArchiveProgress): string {
  const pct = p.bytes > 0 ? Math.round((p.bytesDone / p.bytes) * 1000) / 10 : 0;
  return `<div class="archive-progress" id="archive-progress" role="status" aria-live="polite">
    <div class="archive-bar" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${pct}"
      aria-label="${p.kind === 'zip' ? 'Zipping old logs' : 'Unzipping logs'}"><i style="width:${pct}%"></i></div>
    <div class="sub"><span data-text>${esc(progressText(p))}</span>
      <span class="mono" data-file>${esc(p.current ?? '')}</span></div>
    <div class="sub">This runs in the background: you can leave this page, and your stats keep updating meanwhile.</div>
  </div>
  <script>(function(){
    var box=document.getElementById('archive-progress');if(!box)return;
    var bar=box.querySelector('.archive-bar'),fill=bar.querySelector('i'),text=box.querySelector('[data-text]'),file=box.querySelector('[data-file]');
    function size(b){return b>=1073741824?(b/1073741824).toFixed(1)+' GB':b>=1048576?(b/1048576).toFixed(b>=10485760?0:1)+' MB':Math.round(b/1024)+' KB';}
    function tick(){fetch('/api/logs/progress',{cache:'no-store'}).then(function(r){return r.json();}).then(function(p){
      if(!p){location.reload();return;}
      var per=p.kind==='zip'?2:1,f=p.bytes>0?p.bytesDone/p.bytes:0,el=Date.now()-p.startedAt,eta='';
      if(f>0.02&&el>3000){var left=el*(1-f)/f/1000;eta=left<60?' \u00b7 less than a minute left':' \u00b7 about '+Math.round(left/60)+' min left';}
      fill.style.width=(f*100).toFixed(1)+'%';bar.setAttribute('aria-valuenow',(f*100).toFixed(1));
      text.textContent=(p.kind==='zip'?'Zipping':'Unzipping')+' log '+Math.min(p.filesDone+1,p.files)+' of '+p.files+' \u00b7 '+size(p.bytesDone/per)+' of '+size(p.bytes/per)+eta;
      file.textContent=p.current||'';setTimeout(tick,1000);
    }).catch(function(){setTimeout(tick,3000);});}
    setTimeout(tick,1000);
  })();</script>`;
}

/**
 * The combat log table, folded: with a month of play it is the longest thing on the page, and only
 * needed when chasing a problem. It opens when a link points at one of its rows (the error cards'
 * "Show in the log list"), and stays open across the page's 30-second refresh once opened.
 */
function logsFold(count: number, tableHtml: string): string {
  return `<details class="diag-fold" id="combat-logs">
    <summary><h2>combat logs<span class="hint">${plural(count, 'file')} · layout is what the parser calibrated to, with its confidence</span></h2></summary>
    ${tableHtml}
  </details>
  <script>(function(){
    var d=document.getElementById('combat-logs');if(!d)return;
    var key='portalstone.diag.logs.open';
    function reveal(){var id=location.hash.slice(1);var t=id&&document.getElementById(id);
      if(t&&d.contains(t)&&!d.open){d.open=true;t.scrollIntoView();}}
    try{if(sessionStorage.getItem(key)==='1')d.open=true;}catch(e){}
    d.addEventListener('toggle',function(){try{sessionStorage.setItem(key,d.open?'1':'0');}catch(e){}});
    reveal();window.addEventListener('hashchange',reveal);
  })();</script>`;
}

export function renderDiagnostics(ctx: Ctx): string {
  const logs = ctx.store.logFiles();
  const last = ctx.lastScan;
  const failingTotal = failingCount(ctx);

  const zipped = new Set(
    ctx.installs.flatMap((i) => i.flavors.flatMap((f) => f.logs.filter((l) => l.archive).map((l) => l.path))),
  );
  const logRows = [...logs].sort((a, b) => (b.last_error ? 1 : 0) - (a.last_error ? 1 : 0)).map((l) => {
    let layout = '—';
    if (l.layout) {
      try {
        const p = JSON.parse(String(l.layout)) as { mode: string; infoGuid: boolean; midBlock: number; score: number };
        layout = `${p.mode}${p.infoGuid ? '+info' : ''}${p.mode === 'afterBlock' ? `/${p.midBlock}` : ''} ${(p.score * 100).toFixed(0)}%`;
      } catch {
        layout = 'unparsed';
      }
    }
    const err = l.last_error
      ? `<a class="pill bad" href="#err-${logAnchor(String(l.path))}" title="${esc(l.last_error)}">${esc(
          String(l.last_error).split(': ')[0],
        )}</a>`
      : l.layout
        ? `<span class="pill ok">ok</span>`
        : `<span class="pill">no combat yet</span>`;
    const read = Number(l.bytes) > 0 ? Math.round((Number(l.offset) / Number(l.bytes)) * 100) : 0;
    const path = String(l.path);
    return `<tr id="${logAnchor(path)}"${l.last_error ? ' class="err"' : ''}>
      <td class="l"><div class="log-name">${esc(baseName(path))}${
        zipped.has(path) ? ' <span class="pill" title="read from its zip in Logs\\Archive">zipped</span>' : ''
      }</div><div class="mono log-path" title="${esc(path)}">${esc(path)}</div></td>
      <td>${num(Number(l.bytes))}</td>
      <td>${num(Number(l.offset))} <span class="sub">${read}%</span></td>
      <td class="l">${esc(layout)}</td>
      <td>${esc(l.build || '—')}</td>
      <td>${num(Number(l.unknown_lines))}</td>
      <td>${err}</td>
    </tr>`;
  });

  const installsHtml = ctx.installs
    .map((i) => {
      const flavors = i.flavors
        .map((f) => {
          const accounts = f.accounts
            .map((a) => {
              const rows = a.savedVariables.map((v) => {
                const p = PROVIDERS[v.name];
                return `<tr><td class="l mono">${esc(v.name)}</td><td class="l mono">${esc(p?.id ?? '—')}</td>
                  <td class="l wrap">${esc(p?.caps.join(', ') || '—')}</td>
                  <td>${num(v.bytes)}</td>
                  <td>${p ? '<span class="pill">adapter pending</span>' : '<span class="pill">—</span>'}</td></tr>`;
              });
              return `<div class="sub" style="margin:14px 0 2px">account <b>${esc(a.name)}</b></div>
                ${table(['SavedVariables', 'provider', 'capabilities', 'size', 'state'], rows, {
                  left: [0, 1, 2],
                  empty: 'No SavedVariables files in this account.',
                })}`;
            })
            .join('');
          return `${section(
            f.name,
            `${accounts || '<div class="sub">No accounts found.</div>'}
             <div class="sub" style="margin-top:8px">${f.logs.length} combat log file(s) in this flavor</div>`,
            esc(f.dir),
          )}`;
        })
        .join('');
      return `${section(i.root, flavors || '<div class="sub">No flavors found.</div>')}`;
    })
    .join('');

  const failing = logs.filter((l) => l.last_error);
  const errorsSection = failing.length
    ? `<section id="log-errors" class="log-errors">
        <h2>Log errors<span class="hint">these files could not be read on the last scan; they are retried when they change</span></h2>
        ${failing
          .map((l) => {
            const path = String(l.path);
            const [reason, ...rest] = String(l.last_error).split(': ');
            return `<div class="err-card" id="err-${logAnchor(path)}">
              <div class="err-title"><span class="pill bad">${esc(reason ?? 'error')}</span> <b>${esc(baseName(path))}</b></div>
              ${rest.length ? `<div class="err-detail">${esc(rest.join(': '))}</div>` : ''}
              <div class="mono log-dir">${esc(path)}</div>
              <div class="sub">Last tried ${l.scanned_ms ? ago(Number(l.scanned_ms)) : 'never'} ·
                <a href="#${logAnchor(path)}">Show in the log list</a></div>
            </div>`;
          })
          .join('')}
      </section>`
    : '';

  const body = `
    <h1>Diagnostics</h1>
    ${metas([
      `last scan ${last.at ? ago(last.at) : 'never'}`,
      `${num(last.entries)} log file(s) checked`,
      failingTotal ? `<span class="pill bad">${num(failingTotal)} error(s)</span>` : '<span class="pill ok">no errors</span>',
      `<span class="mono">${esc(ctx.dbPath)}</span>`,
      `portalstone ${esc(VERSION)}${ctx.update ? ` (${esc(ctx.update.channel)})` : ''}`,
      `node ${esc(process.version)}`,
    ])}
    ${errorsSection}
    ${cards([
      { k: 'log files', v: num(logs.length), lead: true },
      { k: 'installs', v: num(ctx.installs.length) },
      { k: 'bytes read', v: num(logs.reduce((a, l) => a + Number(l.bytes), 0)) },
      { k: 'unknown lines', v: num(logs.reduce((a, l) => a + Number(l.unknown_lines), 0)) },
      { k: 'item names cached', v: num(ctx.store.itemNameCount()) },
    ])}
    <div class="diag-pair">
      ${ctx.update ? `<div>${updatesSection(ctx.update)}</div>` : ''}
      ${ctx.installs.length ? archiveSection(ctx) : ''}
    </div>
    ${logsFold(
      logs.length,
      table(['log file', 'bytes', 'read to', 'layout', 'build', 'unknown', 'state'], logRows, {
        left: [0, 3],
        stack: true,
        empty: 'No logs ingested yet.',
      }),
    )}
    ${installsHtml || '<div class="notice">No World of Warcraft install found. Set PORTALSTONE_WOW_DIR to the install folder.</div>'}
    ${section(
      'item names',
      `${(() => {
        const cfg = itemNameConfigFromEnv();
        const sources = ctx.store.itemNameSources();
        const error = lastItemNameError();
        return `<ul class="plain">
         <li>cached: <b>${num(ctx.store.itemNameCount())}</b> ids${
           sources.length ? ` (${sources.map((s) => `${esc(s.source)} ${num(s.count)}`).join(', ')})` : ''
         }</li>
         <li>API endpoint: ${
           cfg.apiBase ? `<span class="mono">${esc(cfg.apiBase)}</span>` : '<span class="sub">not configured — PORTALSTONE_ITEM_API</span>'
         }</li>
         <li>local dump: ${
           cfg.file ? `<span class="mono">${esc(cfg.file)}</span>` : '<span class="sub">not configured — PORTALSTONE_ITEM_NAMES</span>'
         }</li>
         <li>Blizzard client: ${
           cfg.blizzard
             ? `<span class="mono">${esc(cfg.blizzard.region)}</span> (official game-data API)`
             : '<span class="sub">not configured — PORTALSTONE_BNET_ID + PORTALSTONE_BNET_SECRET</span>'
         }</li>
         ${error ? `<li><span class="pill bad">last error</span> ${esc(error)}</li>` : ''}
       </ul>
       <div class="sub" style="margin-top:8px">Names are optional: equipment renders item ids without them.
       Each name is fetched once and kept; an item the API does not know is not asked about again for a week,
       so private-server items cannot create a request loop. Blizzard answers 404 both for a missing item and
       for a missing token, so a rejected client is reported as an error, never as "unknown item".</div>`;
      })()}`,
    )}
    <div class="notice" style="margin-top:22px">SavedVariables files are read by the base adapter:
      <a href="/addons">Open the addons page</a> to see what each installed addon actually exposes before
      a capability adapter is written for it.</div>`;
  return page('Diagnostics', body, { active: 'diagnostics', refresh: 30, ctx });
}
