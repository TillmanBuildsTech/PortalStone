/**
 * The page backdrop: a built-in theme, or one of your own images.
 *
 * Themes are drawn here in CSS (dark, low-contrast gradients), so every one of them keeps the text
 * as readable as the default. The default theme paints a bundled image instead: Blizzard's
 * Warcraft "Forever" key art (`assets/backdrop-forever.webp`, © Blizzard Entertainment, used under
 * Blizzard's non-commercial fan-use terms and NOT covered by the MIT license; see
 * THIRD-PARTY-NOTICES.md). Your own images come only from the `art/` folder beside the database: you drop them there or upload them on the Appearance
 * page. Nothing is fetched from the network.
 *
 * The choice is stored in the `meta` table:
 *   ui.backdrop       auto | theme:<id> | image:<file>
 *   ui.backdrop.dim   normal | strong   (how much an image is darkened under the text)
 *
 * `auto` is how it worked before there was a choice: `art/background.*` when present, otherwise
 * the default theme (Forever key art).
 */
import { existsSync, readdirSync, statSync } from 'node:fs';
import { mkdir, unlink, writeFile } from 'node:fs/promises';
import { basename, dirname, extname, join } from 'node:path';
import type { Store } from '../store';

export interface Theme {
  id: string;
  label: string;
  /** one line on the mood, for the picker */
  note: string;
  /** the swatch colours shown on the picker, darkest last */
  swatch: [string, string, string];
  /** a bundled image the theme paints, shown as its preview on the picker */
  image?: string;
}

/** The theme used when nothing else is chosen, or a chosen image has gone. */
export const DEFAULT_THEME = 'forever';

/** Every theme stays dark under the text; only the glow at the edges changes. */
export const THEMES: Theme[] = [
  { id: 'forever', label: 'Forever key art', note: 'The default: Warcraft key art by Blizzard, dimmed', swatch: ['#4a3a5a', '#1c1824', '#0a0b0d'], image: '/assets/backdrop-forever.webp' },
  { id: 'stone', label: 'Stone & torchlight', note: 'Gold light on dark stone', swatch: ['#3a3020', '#1a1710', '#0a0b0d'] },
  { id: 'arcane', label: 'Arcane', note: 'Violet portal glow', swatch: ['#35244f', '#17121f', '#0a0a0f'] },
  { id: 'frost', label: 'Frost', note: 'Cold blue, like Northrend at night', swatch: ['#1c3346', '#0f1820', '#090b0e'] },
  { id: 'fel', label: 'Fel', note: 'A faint green burn', swatch: ['#203a1c', '#111a0f', '#090b09'] },
  { id: 'ember', label: 'Ember', note: 'Deep red, molten edges', swatch: ['#45201a', '#1d110e', '#0c0908'] },
  { id: 'night', label: 'Plain night', note: 'Flat and quiet, nothing behind the text', swatch: ['#15161a', '#0e0f12', '#0a0b0d'] },
];

const THEME_IDS = new Set(THEMES.map((t) => t.id));

export type Backdrop =
  | { kind: 'auto' }
  | { kind: 'theme'; id: string }
  | { kind: 'image'; file: string };

export type Dim = 'normal' | 'strong';

/** Raster images only: an uploaded SVG could carry script and is served from this origin. */
const IMAGE_TYPES: Record<string, string> = {
  '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.webp': 'image/webp',
  '.avif': 'image/avif', '.gif': 'image/gif',
};

/** Largest upload accepted. A 4K JPEG wallpaper is 2–5 MB. */
export const MAX_UPLOAD = 25 * 1024 * 1024;

export function artDir(dbPath: string): string {
  return join(dirname(dbPath), 'art');
}

/** The extensions the legacy `art/background.*` may have; the server serves the first one found. */
export const BACKGROUND_EXTS = ['.jpg', '.jpeg', '.png', '.webp', '.avif', '.gif', '.svg'];

/** Whether the art folder holds a legacy `background.*`, which `auto` paints. */
export function hasLegacyBackground(dbPath: string): boolean {
  const dir = artDir(dbPath);
  return BACKGROUND_EXTS.some((e) => existsSync(join(dir, `background${e}`)));
}

/** A plain file name inside the art folder with a raster image extension, or null. */
export function safeArtName(name: string): string | null {
  if (!/^[\w][\w .()-]*$/.test(name) || name.includes('..') || basename(name) !== name) return null;
  return IMAGE_TYPES[extname(name).toLowerCase()] ? name : null;
}

/** The images you could pick: raster files in the art folder, newest first. */
export function listArtImages(dbPath: string): { file: string; bytes: number; mtimeMs: number }[] {
  const dir = artDir(dbPath);
  if (!existsSync(dir)) return [];
  const out: { file: string; bytes: number; mtimeMs: number }[] = [];
  for (const file of readdirSync(dir)) {
    if (!safeArtName(file)) continue;
    try {
      const st = statSync(join(dir, file));
      if (st.isFile()) out.push({ file, bytes: st.size, mtimeMs: st.mtimeMs });
    } catch {
      // vanished between readdir and stat
    }
  }
  return out.sort((a, b) => b.mtimeMs - a.mtimeMs || a.file.localeCompare(b.file));
}

export function parseBackdrop(raw: string | null | undefined): Backdrop {
  if (raw?.startsWith('theme:') && THEME_IDS.has(raw.slice(6))) return { kind: 'theme', id: raw.slice(6) };
  if (raw?.startsWith('image:')) {
    const file = safeArtName(raw.slice(6));
    if (file) return { kind: 'image', file };
  }
  return { kind: 'auto' };
}

export function backdropValue(b: Backdrop): string {
  return b.kind === 'theme' ? `theme:${b.id}` : b.kind === 'image' ? `image:${b.file}` : 'auto';
}

export function readBackdrop(store: Store | undefined): { backdrop: Backdrop; dim: Dim } {
  if (!store) return { backdrop: { kind: 'auto' }, dim: 'normal' };
  return {
    backdrop: parseBackdrop(store.meta('ui.backdrop')),
    dim: store.meta('ui.backdrop.dim') === 'strong' ? 'strong' : 'normal',
  };
}

export function saveBackdrop(store: Store, b: Backdrop, dim?: Dim): void {
  store.setMeta('ui.backdrop', backdropValue(b));
  if (dim) store.setMeta('ui.backdrop.dim', dim);
}

/**
 * What the page's <body> carries for the chosen backdrop. An image whose file has since been
 * removed falls back to the default theme rather than a blank page.
 */
export function bodyAttrs(dbPath: string | undefined, b: Backdrop, dim: Dim): string {
  const dimAttr = dim === 'strong' ? ' data-dim="strong"' : '';
  if (b.kind === 'theme') return ` data-bd="${b.id}"`;
  if (b.kind === 'image') {
    const there = dbPath ? existsSync(join(artDir(dbPath), b.file)) : false;
    if (!there) return ` data-bd="${DEFAULT_THEME}"`;
    return ` data-bd="image"${dimAttr} style="--bd-art:url('/art/${encodeURIComponent(b.file)}')"`;
  }
  // auto: the legacy art/background.* if there is one, otherwise the default theme. With no
  // database path to look beside (hand-built pages), paint the legacy URL, which answers 204.
  if (dbPath && !hasLegacyBackground(dbPath)) return ` data-bd="${DEFAULT_THEME}"`;
  return ` data-bd="auto"${dimAttr}`;
}

/** Sniff the image type from its first bytes. Returns the extension to save it under, or null. */
export function sniffImage(bytes: Buffer): string | null {
  if (bytes.length < 12) return null;
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return '.jpg';
  if (bytes.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return '.png';
  if (bytes.toString('ascii', 0, 4) === 'RIFF' && bytes.toString('ascii', 8, 12) === 'WEBP') return '.webp';
  if (bytes.toString('ascii', 0, 4) === 'GIF8') return '.gif';
  if (bytes.toString('ascii', 4, 8) === 'ftyp' && /^avi[fs]/.test(bytes.toString('ascii', 8, 12))) return '.avif';
  return null;
}

/**
 * Save an uploaded image into the art folder. The name is cleaned and given the extension of what
 * the bytes actually are; an existing file of that name is never overwritten.
 */
export async function saveUpload(dbPath: string, wanted: string, bytes: Buffer): Promise<string> {
  if (bytes.length > MAX_UPLOAD) throw new Error(`That image is over ${MAX_UPLOAD / 1024 / 1024} MB.`);
  const ext = sniffImage(bytes);
  if (!ext) throw new Error('That is not a JPEG, PNG, WebP, AVIF or GIF image.');
  const stem =
    basename(wanted, extname(wanted))
      .replace(/[^\w .()-]+/g, '-')
      .replace(/^[^\w]+/, '')
      .slice(0, 80)
      .trim() || 'backdrop';
  const dir = artDir(dbPath);
  await mkdir(dir, { recursive: true });
  let name = `${stem}${ext}`;
  for (let n = 2; existsSync(join(dir, name)); n++) name = `${stem}-${n}${ext}`;
  await writeFile(join(dir, name), bytes, { flag: 'wx' });
  return name;
}

/** Delete one image from the art folder. Only a plain image name inside the folder is accepted. */
export async function removeArtImage(dbPath: string, name: string): Promise<boolean> {
  const file = safeArtName(name);
  if (!file) return false;
  const path = join(artDir(dbPath), file);
  if (!existsSync(path)) return false;
  await unlink(path);
  return true;
}

/**
 * The themes, keyed by `data-bd`. Each one only paints the body behind everything; panels,
 * text and accents stay the same, so readability never depends on the choice.
 */
export const BACKDROP_CSS = `
body[data-bd="arcane"] { background-image:
  radial-gradient(1100px 600px at 50% -10%, rgba(150,110,230,.17), transparent 66%),
  radial-gradient(900px 700px at 100% 100%, rgba(110,70,190,.10), transparent 62%),
  radial-gradient(1200px 900px at 50% 120%, rgba(0,0,0,.55), transparent 70%); }
body[data-bd="frost"] { background-image:
  radial-gradient(1100px 600px at 50% -10%, rgba(110,168,254,.15), transparent 66%),
  radial-gradient(900px 700px at 0% 100%, rgba(80,140,200,.08), transparent 62%),
  radial-gradient(1200px 900px at 50% 120%, rgba(0,0,0,.55), transparent 70%); }
body[data-bd="fel"] { background-image:
  radial-gradient(1100px 600px at 50% -10%, rgba(120,200,90,.12), transparent 66%),
  radial-gradient(900px 700px at 100% 100%, rgba(90,170,60,.07), transparent 62%),
  radial-gradient(1200px 900px at 50% 120%, rgba(0,0,0,.55), transparent 70%); }
body[data-bd="ember"] { background-image:
  radial-gradient(1100px 600px at 50% -10%, rgba(230,110,70,.15), transparent 66%),
  radial-gradient(900px 700px at 100% 100%, rgba(200,70,40,.09), transparent 62%),
  radial-gradient(1200px 900px at 50% 120%, rgba(0,0,0,.55), transparent 70%); }
/* The default: Blizzard's Forever key art. It is a bright painting, so it gets the same dimming as
 * your own images. */
body[data-bd="forever"]::before { background:
  linear-gradient(180deg, rgba(9,10,12,.72), rgba(9,10,12,.82) 55%, rgba(9,10,12,.89)),
  url("/assets/backdrop-forever.webp") center / cover no-repeat fixed; }
body[data-bd="forever"]::after { display: none; }
body[data-bd="night"] { background-image: none; }
body[data-bd="night"]::after { display: none; }
/* Images: only "auto" (the legacy art/background) and a picked image paint the ::before layer. */
body[data-bd="auto"]::before { background:
  linear-gradient(180deg, rgba(9,10,12,.66), rgba(9,10,12,.80) 55%, rgba(9,10,12,.88)),
  url("/art/background") center / cover no-repeat fixed; }
body[data-bd="image"]::before { background:
  linear-gradient(180deg, rgba(9,10,12,.72), rgba(9,10,12,.82) 55%, rgba(9,10,12,.89)),
  var(--bd-art) center / cover no-repeat fixed; }
body[data-dim="strong"]::before { background:
  linear-gradient(180deg, rgba(9,10,12,.84), rgba(9,10,12,.90) 55%, rgba(9,10,12,.94)),
  var(--bd-art, url("/art/background")) center / cover no-repeat fixed; }
body[data-bd="image"]::after { display: none; }
`;
