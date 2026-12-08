/**
 * `--selfcheck`: can this build run on this machine, against this user's data?
 *
 * The updater runs it on a freshly downloaded build before touching the installed one. It works on a
 * copy of the database, so migrations run for real without changing anything, and it serves the
 * pages on a throwaway port. No scan, no game folder, no network beyond this machine.
 */
import { existsSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { createServer, type AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { listening, startServer } from './server';
import { Store } from './store';
import { initialState } from './update';

const PAGES = [
  '/',
  '/diagnostics',
  '/api/summary',
  '/api/update',
  '/assets/dashboard.js',
  '/assets/dashboard.css',
  '/vendor/gridstack/gridstack-all.js',
  '/vendor/gridstack/gridstack.min.css',
];

async function freePort(): Promise<number> {
  const probe = createServer();
  await new Promise<void>((resolve) => probe.listen(0, '127.0.0.1', resolve));
  const { port } = probe.address() as AddressInfo;
  await new Promise((resolve) => probe.close(resolve));
  return port;
}

/** Throws with the reason when this build cannot serve. */
export async function selfCheck(dbPath: string): Promise<void> {
  const dir = await mkdtemp(join(tmpdir(), 'portalstone-check-'));
  try {
    const copy = join(dir, 'portalstone.db');
    if (existsSync(dbPath)) {
      const live = new DatabaseSync(dbPath, { timeout: 5000 });
      try {
        live.prepare('VACUUM INTO ?').run(copy);
      } finally {
        live.close();
      }
    }
    const store = new Store(copy);
    try {
      const port = await freePort();
      const server = startServer(store, [], {
        port,
        dbPath: copy,
        installs: [],
        lastScan: () => ({ at: 0, entries: 0, errors: 0 }),
        update: {
          state: () => initialState('beta'),
          apply: async () => ({ ok: false }),
          setChannel: async () => {},
          recheck: async () => {},
        },
        lan: { state: () => ({ enabled: false, addresses: [] }), setEnabled: async () => {} },
      });
      try {
        await listening(server, port);
        for (const path of PAGES) {
          const res = await fetch(`http://127.0.0.1:${port}${path}`, { signal: AbortSignal.timeout(60_000) });
          await res.arrayBuffer();
          if (!res.ok) throw new Error(`${path} answered ${res.status}`);
        }
      } finally {
        server.closeAllConnections();
        server.close();
      }
    } finally {
      store.close();
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}
