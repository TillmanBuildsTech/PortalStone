import type { AddressInfo } from 'node:net';
import { createServer } from 'node:net';
import { describe, expect, it } from 'vitest';
import { listening, startServer, type ServerOptions } from '../src/server';
import { Store } from '../src/store';
import { initialState } from '../src/update';

async function freePort(): Promise<number> {
  const probe = createServer();
  await new Promise<void>((resolve) => probe.listen(0, '127.0.0.1', resolve));
  const { port } = probe.address() as AddressInfo;
  await new Promise((resolve) => probe.close(resolve));
  return port;
}

describe('POST /api/update/apply', () => {
  it('sends a browser back to its page and still answers JSON to everything else', async () => {
    const store = new Store(':memory:');
    const port = await freePort();
    const options: ServerOptions = {
      port,
      dbPath: ':memory:',
      installs: [],
      lastScan: () => ({ at: 0, errors: 0 }) as ReturnType<ServerOptions['lastScan']>,
      update: {
        state: () => initialState('beta', true),
        apply: async () => ({ ok: true }),
        setChannel: async () => {},
        recheck: async () => {},
      },
      lan: { state: () => ({ enabled: false, addresses: [] }), setEnabled: async () => {} },
    };
    const server = startServer(store, [], options);
    await listening(server, port);
    const url = `http://127.0.0.1:${port}/api/update/apply`;
    try {
      const browser = await fetch(url, {
        method: 'POST',
        redirect: 'manual',
        headers: { accept: 'text/html,*/*', referer: `http://127.0.0.1:${port}/runs?kind=raid` },
      });
      expect(browser.status).toBe(303);
      expect(browser.headers.get('location')).toBe('/runs?kind=raid');

      const script = await fetch(url, { method: 'POST' });
      expect(script.status).toBe(202);
      expect(await script.json()).toEqual({ ok: true });
    } finally {
      server.closeAllConnections();
      server.close();
    }
  });
});
