/**
 * The query worker. Runs in its own thread with memory limits set by `pool.ts`, which also kills
 * and replaces it when a query runs past its time limit. It reads addon files itself (paths come
 * from the server, never the browser) and never touches the database.
 */
import { parentPort } from 'node:worker_threads';
import { evaluateDocs, evaluateQuery, type DocsRequest, type EvalRequest } from './engine';

if (!parentPort) throw new Error('worker.ts must run as a worker thread');
const port = parentPort;

port.on('message', (msg: { id: number; req: EvalRequest | DocsRequest }) => {
  const run = 'kind' in msg.req && msg.req.kind === 'docs' ? evaluateDocs(msg.req) : evaluateQuery(msg.req as EvalRequest);
  (run as Promise<unknown>).then(
    (res) => port.postMessage({ id: msg.id, res }),
    (err: unknown) =>
      port.postMessage({ id: msg.id, res: { ok: false, error: { code: 'crashed', message: String((err as Error)?.message ?? err) }, elapsedMs: 0 } }),
  );
});
