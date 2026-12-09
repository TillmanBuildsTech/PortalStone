/**
 * One query worker, kept alive between runs (so its parsed-file cache is warm), killed and
 * replaced when a query overruns its time limit or exhausts its memory. Runs are serial: one query
 * at a time, so a slow one cannot starve the scan loop with parallel work.
 *
 * The worker's file is `worker.ts` beside this one when running from source (through tsx), and
 * `query-worker.mjs` beside the bundle in a release build.
 */
import { Worker } from 'node:worker_threads';
import type { DocsRequest, DocsResponse, EvalRequest, EvalResponse, QueryError } from './engine';

export const INTERACTIVE_MS = 1500;
export const BACKGROUND_MS = 4000;

const RESOURCE_LIMITS = { maxOldGenerationSizeMb: 256, maxYoungGenerationSizeMb: 32, stackSizeMb: 4 };

function workerUrl(): { url: URL; execArgv: string[] } {
  const fromSource = import.meta.url.endsWith('.ts');
  return fromSource
    ? { url: new URL('./worker.ts', import.meta.url), execArgv: ['--import', 'tsx'] }
    : { url: new URL('./query-worker.mjs', import.meta.url), execArgv: [] };
}

interface Job {
  req: EvalRequest | DocsRequest;
  timeoutMs: number;
  /** background work (scorecard grading) waits behind anything a person is waiting on */
  background: boolean;
  resolve: (res: EvalResponse | DocsResponse) => void;
}

export class QueryPool {
  private worker: Worker | null = null;
  private queue: Job[] = [];
  private busy = false;
  private nextId = 1;
  /** how many times a worker had to be replaced; for diagnostics and tests */
  restarts = 0;

  run(req: EvalRequest, opts: { timeoutMs?: number } = {}): Promise<EvalResponse> {
    return new Promise((resolve) => {
      this.enqueue({ req, timeoutMs: opts.timeoutMs ?? INTERACTIVE_MS, background: (opts.timeoutMs ?? 0) > INTERACTIVE_MS, resolve: resolve as Job['resolve'] });
    });
  }

  /** Checks over documents (scorecards). Background batches queue behind interactive work. */
  runDocs(req: Omit<DocsRequest, 'kind'>, opts: { timeoutMs?: number; background?: boolean } = {}): Promise<DocsResponse> {
    return new Promise((resolve) => {
      this.enqueue({
        req: { ...req, kind: 'docs' },
        timeoutMs: opts.timeoutMs ?? (opts.background ? BACKGROUND_MS : INTERACTIVE_MS),
        background: opts.background ?? false,
        resolve: resolve as Job['resolve'],
      });
    });
  }

  private enqueue(job: Job): void {
    if (job.background) this.queue.push(job);
    else {
      // Ahead of every waiting background job, behind other interactive ones.
      const i = this.queue.findIndex((j) => j.background);
      if (i < 0) this.queue.push(job);
      else this.queue.splice(i, 0, job);
    }
    this.pump();
  }

  close(): Promise<void> {
    const w = this.worker;
    this.worker = null;
    return w ? w.terminate().then(() => undefined) : Promise.resolve();
  }

  private spawn(): Worker {
    const { url, execArgv } = workerUrl();
    const w = new Worker(url, { execArgv, resourceLimits: RESOURCE_LIMITS });
    w.unref();
    return w;
  }

  private pump(): void {
    if (this.busy) return;
    const job = this.queue.shift();
    if (!job) return;
    this.busy = true;
    const worker = (this.worker ??= this.spawn());
    const id = this.nextId++;
    let settled = false;

    const finish = (res: { ok: false; error: QueryError; elapsedMs: number } | EvalResponse | DocsResponse, replace: boolean): void => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      worker.off('message', onMessage);
      worker.off('error', onError);
      worker.off('exit', onExit);
      if (replace) {
        this.restarts++;
        if (this.worker === worker) this.worker = null;
        void worker.terminate();
      }
      this.busy = false;
      job.resolve(res);
      this.pump();
    };
    const onMessage = (msg: { id: number; res: EvalResponse | DocsResponse }): void => {
      if (msg.id === id) finish(msg.res, false);
    };
    const onError = (err: Error): void => {
      const memory = /memory|heap/i.test(err.message) || (err as { code?: string }).code === 'ERR_WORKER_OUT_OF_MEMORY';
      finish(
        {
          ok: false,
          error: {
            code: 'crashed',
            message: memory ? 'The query used too much memory and was stopped.' : `The query stopped: ${err.message}`,
          },
          elapsedMs: 0,
        },
        true,
      );
    };
    const onExit = (): void =>
      finish({ ok: false, error: { code: 'crashed', message: 'The query stopped unexpectedly.' }, elapsedMs: 0 }, true);
    const timer = setTimeout(
      () =>
        finish(
          {
            ok: false,
            error: { code: 'timeout', message: `The query took longer than ${(job.timeoutMs / 1000).toFixed(1)} s and was stopped.` },
            elapsedMs: job.timeoutMs,
          },
          true,
        ),
      job.timeoutMs,
    );
    worker.on('message', onMessage);
    worker.once('error', onError);
    worker.once('exit', onExit);
    worker.postMessage({ id, req: job.req });
  }
}

let shared: QueryPool | null = null;
/** The app's one pool. */
export function queryPool(): QueryPool {
  return (shared ??= new QueryPool());
}
