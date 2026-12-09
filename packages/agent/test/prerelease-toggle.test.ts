import { createServer, type AddressInfo } from 'node:net';
import { describe, expect, it } from 'vitest';
import { listening, startServer, type ServerOptions } from '../src/server';
import { Store } from '../src/store';
import { initialState, type Channel } from '../src/update';

async function freePort(): Promise<number> {
  const probe = createServer();
  await new Promise<void>((done) => probe.listen(0, '127.0.0.1', done));
  const { port } = probe.address() as AddressInfo;
  await new Promise((done) => probe.close(done));
  return port;
}

describe('the "Include pre-releases" checkbox', () => {
  it('saves what was ticked and returns to the page it was on', async () => {
    const store = new Store(':memory:');
    const port = await freePort();
    let channel: Channel = 'beta';
    const server = startServer(store, [], {
      port,
      dbPath: ':memory:',
      installs: [],
      lastScan: () => ({ at: 0, errors: 0 }) as ReturnType<ServerOptions['lastScan']>,
      update: {
        state: () => initialState(channel, true),
        apply: async () => ({ ok: true }),
        setChannel: async (c) => void (channel = c),
        recheck: async () => {},
      },
      lan: { state: () => ({ enabled: false, addresses: [] }), setEnabled: async () => {} },
    });
    await listening(server, port);
    const base = `http://127.0.0.1:${port}`;
    const box = async () =>
      (await (await fetch(`${base}/diagnostics`)).text()).match(/<input type="checkbox" name="channel"[^>]*>/)![0];
    // What a browser sends: the hidden field, then the box only when it is ticked.
    const send = (body: string) =>
      fetch(`${base}/api/update/channel`, {
        method: 'POST',
        redirect: 'manual',
        headers: { 'content-type': 'application/x-www-form-urlencoded', referer: `${base}/runs` },
        body,
      });
    try {
      expect(await box()).toContain('checked');

      const off = await send('channel=stable');
      expect(off.headers.get('location')).toBe('/runs');
      expect(channel).toBe('stable');
      expect(await box()).not.toContain('checked');

      await send('channel=stable&channel=beta');
      expect(channel).toBe('beta');
    } finally {
      server.closeAllConnections();
      server.close();
    }
  });
});
