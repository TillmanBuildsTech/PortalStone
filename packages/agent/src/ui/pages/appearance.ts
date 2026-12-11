/**
 * Appearance: pick the backdrop behind every page.
 *
 * A built-in theme (drawn in CSS) or one of your own images from the `art/` folder, which you can
 * upload here. The choice saves as soon as it is clicked and applies to every page.
 */
import type { Ctx } from '../context';
import { esc, num } from '../format';
import { page, section } from '../shell';
import { DEFAULT_THEME, MAX_UPLOAD, THEMES, artDir, hasLegacyBackground, listArtImages, readBackdrop } from '../backdrop';

export function renderAppearance(ctx: Ctx, opts: { error?: string | null } = {}): string {
  const { backdrop, dim } = ctx.backdrop ?? readBackdrop(ctx.store);
  const images = listArtImages(ctx.dbPath);
  const legacy = images.find((i) => /^background\.[a-z]+$/i.test(i.file));
  const chosen = (v: string): boolean =>
    (backdrop.kind === 'theme' && v === `theme:${backdrop.id}`) ||
    (backdrop.kind === 'image' && v === `image:${backdrop.file}`) ||
    (backdrop.kind === 'auto' && v === (legacy ? `image:${legacy.file}` : !hasLegacyBackground(ctx.dbPath) && `theme:${DEFAULT_THEME}`));

  const tile = (value: string, label: string, sub: string, preview: string, extra = ''): string => `
    <div class="bd-tile${chosen(value) ? ' on' : ''}">
      <form method="post" action="/api/backdrop">
        <input type="hidden" name="backdrop" value="${esc(value)}">
        <button type="submit" class="bd-pick" aria-pressed="${chosen(value)}">
          <span class="bd-prev">${preview}</span>
          <span class="bd-name">${esc(label)}${chosen(value) ? ' <span class="pill sel">in use</span>' : ''}</span>
          <span class="bd-sub">${esc(sub)}</span>
        </button>
      </form>${extra}
    </div>`;

  const themes = THEMES.map((t) =>
    tile(
      `theme:${t.id}`,
      t.label,
      t.note,
      t.image
        ? `<img src="${esc(t.image)}" alt="" loading="lazy">`
        : `<span class="bd-swatch" style="background:radial-gradient(120% 90% at 50% 0%, ${t.swatch[0]}, ${t.swatch[1]} 55%, ${t.swatch[2]})"></span>`,
    ),
  ).join('');

  const imageTiles = images
    .map((i) =>
      tile(
        `image:${i.file}`,
        i.file,
        `${num(i.bytes / 1024)} KB`,
        `<img src="/art/${encodeURIComponent(i.file)}" alt="" loading="lazy">`,
        `<form method="post" action="/api/backdrop/remove" class="bd-remove" onsubmit="return confirm(${esc(
          JSON.stringify(`Delete ${i.file} from your art folder?`),
        )})">
          <input type="hidden" name="file" value="${esc(i.file)}">
          <button type="submit" class="linkbtn">Delete</button>
        </form>`,
      ),
    )
    .join('');

  const upload = `<form class="bd-upload" id="bd-upload" onsubmit="return false">
      <label class="btn"><input type="file" accept="image/jpeg,image/png,image/webp,image/avif,image/gif" hidden>Add an image…</label>
      <span class="sub" id="bd-status">JPEG, PNG, WebP, AVIF or GIF, up to ${MAX_UPLOAD / 1024 / 1024} MB. It is copied into your art folder and never leaves this computer.</span>
    </form>
    <script>(function(){
      var f=document.querySelector('#bd-upload input[type=file]'),st=document.getElementById('bd-status');
      f.addEventListener('change',function(){
        var file=f.files&&f.files[0]; if(!file)return;
        st.textContent='Uploading '+file.name+'…';
        fetch('/api/backdrop/upload?name='+encodeURIComponent(file.name),{method:'POST',body:file,headers:{'content-type':'application/octet-stream'}})
          .then(function(r){return r.json().then(function(j){if(!r.ok)throw new Error(j.error||'Upload failed');});})
          .then(function(){location.reload();})
          .catch(function(e){st.textContent=e.message;st.classList.add('bad');});
      });
    })();</script>`;

  const dimForm = `<form method="post" action="/api/backdrop" class="bd-dim">
      <input type="hidden" name="backdrop" value="keep">
      <span class="sub">Darken images behind the text:</span>
      <button type="submit" name="dim" value="normal" class="pill${dim === 'normal' ? ' sel' : ''}">Normal</button>
      <button type="submit" name="dim" value="strong" class="pill${dim === 'strong' ? ' sel' : ''}">More</button>
    </form>`;

  const body = `<h1>Appearance</h1>
    ${opts.error ? `<div class="empty bad">${esc(opts.error)}</div>` : ''}
    ${section('theme', `<div class="bd-grid">${themes}</div>`, 'dark themes, all tuned so text stays easy to read · Forever key art © Blizzard Entertainment, Inc.')}
    ${section(
      'your images',
      `${upload}${dimForm}${
        images.length ? `<div class="bd-grid">${imageTiles}</div>` : '<div class="empty">No images yet. Add one above, or copy files into your art folder.</div>'
      }<div class="sub" style="margin-top:10px">Art folder: <span class="mono">${esc(artDir(ctx.dbPath))}</span></div>`,
      'a wallpaper of your own, dimmed so the numbers stay readable · use images you have the right to use',
    )}
    <style>
      .bd-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(190px, 1fr)); gap: 12px; margin-top: 12px; }
      .bd-tile { position: relative; border: 1px solid var(--line-soft); border-radius: var(--radius); background: var(--panel); overflow: hidden; }
      .bd-tile.on { border-color: var(--accent); box-shadow: 0 0 0 1px var(--accent), 0 0 22px -8px rgba(200,170,110,.6); }
      .bd-tile form { margin: 0; }
      .bd-pick { all: unset; display: flex; flex-direction: column; width: 100%; cursor: pointer; box-sizing: border-box; }
      .bd-pick:focus-visible { outline: 2px solid var(--accent); outline-offset: -2px; }
      .bd-prev { display: block; height: 104px; background: #0a0b0d; }
      .bd-prev img, .bd-swatch { display: block; width: 100%; height: 100%; object-fit: cover; }
      .bd-name { padding: 9px 12px 0; color: var(--ink-strong); font-weight: 600; font-size: 13.5px; overflow-wrap: anywhere; }
      .bd-sub { padding: 2px 12px 11px; color: var(--ink-dim); font-size: 12px; }
      .bd-remove { position: absolute; top: 6px; right: 8px; }
      .bd-remove .linkbtn { background: rgba(10,9,7,.75); padding: 2px 8px; border-radius: 6px; font-size: 12px; }
      .bd-upload { display: flex; flex-wrap: wrap; gap: 8px 14px; align-items: center; margin-top: 6px; }
      .bd-upload .btn { display: inline-block; cursor: pointer; padding: 7px 14px; border: 1px solid var(--accent-dim); border-radius: 8px; color: var(--accent-bright); background: rgba(200,170,110,.08); }
      .bd-upload .btn:hover { background: rgba(200,170,110,.16); }
      .bd-dim { display: flex; flex-wrap: wrap; gap: 6px; align-items: center; margin-top: 12px; }
      .bd-dim .pill { cursor: pointer; font: inherit; font-size: 12px; }
      #bd-status.bad, .empty.bad { color: var(--bad); }
    </style>`;

  return page('Appearance', body, { active: 'appearance', ctx });
}
