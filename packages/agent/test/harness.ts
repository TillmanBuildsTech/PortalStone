/** A real server on a free port, for tests that exercise routes end to end. */
import { createServer, type AddressInfo } from 'node:net';
import type { InstallInfo } from '../src/discover';
import { listening, startServer, type ServerOptions } from '../src/server';
import type { Store } from '../src/store';
import { initialState } from '../src/update';

export interface TestServer {
  base: string;
  get(path: string): Promise<string>;
  post(path: string, form: Record<string, string | string[]>): Promise<Response>;
  postJson(path: string, body: unknown): Promise<Response>;
  close(): void;
}

export async function startTestServer(store: Store, installs: InstallInfo[]): Promise<TestServer> {
  const probe = createServer();
  await new Promise<void>((done) => probe.listen(0, '127.0.0.1', done));
  const { port } = probe.address() as AddressInfo;
  await new Promise((done) => probe.close(done));
  const server = startServer(store, installs, {
    port,
    dbPath: ':memory:',
    installs,
    lastScan: () => ({ at: 0, errors: 0 }) as ReturnType<ServerOptions['lastScan']>,
    update: { state: () => initialState('beta', false), apply: async () => ({ ok: true }), setChannel: async () => {}, recheck: async () => {} },
    lan: { state: () => ({ enabled: false, addresses: [] }), setEnabled: async () => {} },
  });
  await listening(server, port);
  const base = `http://127.0.0.1:${port}`;
  return {
    base,
    get: async (path) => (await fetch(`${base}${path}`)).text(),
    post: (path, form) => {
      const body = new URLSearchParams();
      for (const [k, v] of Object.entries(form)) for (const one of Array.isArray(v) ? v : [v]) body.append(k, one);
      return fetch(`${base}${path}`, { method: 'POST', body, redirect: 'manual' });
    },
    postJson: (path, json) =>
      fetch(`${base}${path}`, { method: 'POST', body: JSON.stringify(json), headers: { 'content-type': 'application/json' }, redirect: 'manual' }),
    close: () => {
      server.closeAllConnections();
      server.close();
    },
  };
}
