import { existsSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { listening, startServer, type ServerOptions } from '../src/server';
import { Store } from '../src/store';
import { initialState } from '../src/update';
import { bodyAttrs, listArtImages, parseBackdrop, safeArtName, sniffImage } from '../src/ui/backdrop';

const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(32)]);
const JPG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(32)]);

describe('backdrop choice', () => {
  it('parses only known themes and safe image names', () => {
    expect(parseBackdrop('theme:arcane')).toEqual({ kind: 'theme', id: 'arcane' });
    expect(parseBackdrop('theme:nope')).toEqual({ kind: 'auto' });
    expect(parseBackdrop('image:Ragnaros 4K.jpg')).toEqual({ kind: 'image', file: 'Ragnaros 4K.jpg' });
    expect(parseBackdrop('image:../portalstone.db')).toEqual({ kind: 'auto' });
    expect(parseBackdrop('image:evil.svg')).toEqual({ kind: 'auto' });
    expect(parseBackdrop(null)).toEqual({ kind: 'auto' });
  });

  it('refuses names that leave the folder or are not raster images', () => {
    expect(safeArtName('a/b.jpg')).toBeNull();
    expect(safeArtName('..jpg')).toBeNull();
    expect(safeArtName('x.svg')).toBeNull();
    expect(safeArtName('wall.webp')).toBe('wall.webp');
  });

  it('sniffs the real type, not the name', () => {
    expect(sniffImage(PNG)).toBe('.png');
    expect(sniffImage(JPG)).toBe('.jpg');
    expect(sniffImage(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script/></svg>'))).toBeNull();
  });

  it('falls back to the default theme when a picked image is gone', () => {
    const dir = mkdtempSync(join(tmpdir(), 'ps-bd-'));
    expect(bodyAttrs(join(dir, 'db'), { kind: 'image', file: 'gone.jpg' }, 'normal')).toBe(' data-bd="forever"');
    expect(bodyAttrs(join(dir, 'db'), { kind: 'theme', id: 'frost' }, 'strong')).toBe(' data-bd="frost"');
    expect(bodyAttrs(join(dir, 'db'), { kind: 'theme', id: 'stone' }, 'normal')).toBe(' data-bd="stone"');
  });

  it('defaults to the bundled Forever key art unless a legacy art/background is there', () => {
    const dir = mkdtempSync(join(tmpdir(), 'ps-bd-auto-'));
    const db = join(dir, 'portalstone.db');
    expect(parseBackdrop('theme:forever')).toEqual({ kind: 'theme', id: 'forever' });
    expect(bodyAttrs(db, { kind: 'auto' }, 'normal')).toBe(' data-bd="forever"');
    mkdirSync(join(dir, 'art'));
    writeFileSync(join(dir, 'art', 'background.jpg'), JPG);
    expect(bodyAttrs(db, { kind: 'auto' }, 'strong')).toBe(' data-bd="auto" data-dim="strong"');
  });
});

async function freePort(): Promise<number> {
  const probe = createServer();
  await new Promise<void>((resolve) => probe.listen(0, '127.0.0.1', resolve));
  const { port } = probe.address() as AddressInfo;
  await new Promise((resolve) => probe.close(resolve));
  return port;
}

describe('Appearance routes', () => {
  it('uploads an image, uses it on every page, and deletes it', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'ps-bd-srv-'));
    const dbPath = join(dir, 'portalstone.db');
    const store = new Store(dbPath);
    const port = await freePort();
    const options: ServerOptions = {
      port,
      dbPath,
      installs: [],
      lastScan: () => ({ at: 0, errors: 0 }) as ReturnType<ServerOptions['lastScan']>,
      update: { state: () => initialState('stable'), apply: async () => ({ ok: true }), setChannel: async () => {}, recheck: async () => {} },
      lan: { state: () => ({ enabled: false, addresses: [] }), setEnabled: async () => {} },
    };
    const server = startServer(store, [], options);
    await listening(server, port);
    const base = `http://127.0.0.1:${port}`;
    try {
      // A fresh install sits on the bundled Forever key art.
      expect(await (await fetch(`${base}/runs`)).text()).toContain('data-bd="forever"');
      const key = await fetch(`${base}/assets/backdrop-forever.webp`);
      expect(key.status).toBe(200);
      expect(key.headers.get('content-type')).toBe('image/webp');
      expect(sniffImage(Buffer.from(await key.arrayBuffer()))).toBe('.webp');

      const svg = await fetch(`${base}/api/backdrop/upload?name=x.svg`, { method: 'POST', body: '<svg><script>alert(1)</script></svg>' });
      expect(svg.status).toBe(400);

      const up = await fetch(`${base}/api/backdrop/upload?name=${encodeURIComponent('../Ragnaros wall.png')}`, { method: 'POST', body: PNG });
      expect(up.status).toBe(200);
      const { file } = (await up.json()) as { file: string };
      expect(file).toBe('Ragnaros wall.png');
      expect(existsSync(join(dir, 'art', file))).toBe(true);
      expect(listArtImages(dbPath).map((i) => i.file)).toEqual([file]);

      const home = await (await fetch(`${base}/appearance`)).text();
      expect(home).toContain('data-bd="image"');
      expect(home).toContain("--bd-art:url('/art/Ragnaros%20wall.png')");

      const pick = await fetch(`${base}/api/backdrop`, { method: 'POST', redirect: 'manual', body: new URLSearchParams({ backdrop: 'theme:frost' }) });
      expect(pick.status).toBe(303);
      expect(await (await fetch(`${base}/runs`)).text()).toContain('data-bd="frost"');

      // A form on another site cannot change it.
      const csrf = await fetch(`${base}/api/backdrop`, {
        method: 'POST',
        headers: { origin: 'http://evil.example' },
        body: new URLSearchParams({ backdrop: 'theme:ember' }),
      });
      expect(csrf.status).toBe(403);

      await fetch(`${base}/api/backdrop/remove`, { method: 'POST', redirect: 'manual', body: new URLSearchParams({ file }) });
      expect(existsSync(join(dir, 'art', file))).toBe(false);
      writeFileSync(join(dir, 'art', 'keep.txt'), 'x');
      await fetch(`${base}/api/backdrop/remove`, { method: 'POST', redirect: 'manual', body: new URLSearchParams({ file: 'keep.txt' }) });
      expect(existsSync(join(dir, 'art', 'keep.txt'))).toBe(true);
    } finally {
      server.closeAllConnections();
      server.close();
      store.close();
    }
  });
});
