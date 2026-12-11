import { readFileSync } from 'node:fs';
import { mkdtempSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { ICON_ASSET_NAMES, listening, startServer, type ServerOptions } from '../src/server';
import { Store } from '../src/store';
import { initialState } from '../src/update';
import { page } from '../src/ui/shell';
import { affectsDist } from '../../../scripts/lib/next-version.mjs';

const ROOT = join(__dirname, '..', '..', '..');

async function freePort(): Promise<number> {
  const probe = createServer();
  await new Promise<void>((resolve) => probe.listen(0, '127.0.0.1', resolve));
  const { port } = probe.address() as AddressInfo;
  await new Promise((resolve) => probe.close(resolve));
  return port;
}

describe('app icons', () => {
  it('every page links the favicon, touch icon and manifest', () => {
    const html = page('Test', '<p>x</p>');
    expect(html).toContain('<link rel="icon" href="/favicon.ico">');
    expect(html).toContain('<link rel="apple-touch-icon" href="/apple-touch-icon.png">');
    expect(html).toContain('<link rel="manifest" href="/manifest.webmanifest">');
  });

  it('the release build ships every icon the server serves', () => {
    const build = readFileSync(join(ROOT, 'scripts', 'build-release.mjs'), 'utf8');
    for (const name of ICON_ASSET_NAMES) expect(build).toContain(`'${name}'`);
  });

  it('a changed icon publishes a new build', () => {
    expect(affectsDist(['assets/brand/icons/portalstone.ico'])).toBe(true);
    expect(affectsDist(['assets/brand/icons/generate.py'])).toBe(false);
  });

  it('serves the icons as bytes and the manifest as JSON', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'ps-icons-'));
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
      const ico = await fetch(`${base}/favicon.ico`);
      expect(ico.status).toBe(200);
      expect(ico.headers.get('content-type')).toBe('image/x-icon');
      const bytes = Buffer.from(await ico.arrayBuffer());
      expect(bytes.equals(readFileSync(join(ROOT, 'assets', 'brand', 'icons', 'portalstone.ico')))).toBe(true);
      expect(bytes.readUInt16LE(2)).toBe(1); // ICO type
      expect(bytes.readUInt16LE(4)).toBe(7); // 16 to 256 px

      const touch = await fetch(`${base}/apple-touch-icon.png`);
      expect(touch.headers.get('content-type')).toBe('image/png');
      expect(Buffer.from(await touch.arrayBuffer()).subarray(1, 4).toString()).toBe('PNG');

      const manifest = await fetch(`${base}/manifest.webmanifest`);
      expect(manifest.headers.get('content-type')).toContain('application/manifest+json');
      const m = (await manifest.json()) as { name: string; icons: { src: string; purpose: string }[] };
      expect(m.name).toBe('PortalStone');
      expect(m.icons.some((i) => i.purpose === 'maskable')).toBe(true);
      for (const i of m.icons) expect((await fetch(`${base}${i.src}`)).status).toBe(200);
    } finally {
      server.close();
      store.close?.();
    }
  });
});
