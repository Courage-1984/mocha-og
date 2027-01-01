import { toJpeg, toPixels } from './decode.js';
import type { Pixels } from '../../src/platform/index.js';
import type { Files, Kind, Message, Reply, Requests } from './protocol.js';

const waiting = new Map<number, { resolve(v: any): void; reject(e: Error): void; partial?: (v: any) => void }>();
let next = 1;

const pageCanvas = (width: number, height: number) => Object.assign(document.createElement('canvas'), { width, height });

let worker: Worker | undefined;
function start(): Worker {
  const next = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' });
  next.onmessage = (message) => receive(next, message);
  next.onerror = () => stop(next);
  return next;
}
/** Give up on a broken worker. The next request starts a new one. */
function stop(broken: Worker) {
  broken.terminate();
  /* istanbul ignore else -- a last message from a worker that was given up on already */
  if (worker === broken) worker = undefined;
  for (const call of waiting.values()) call.reject(new Error('The drawing engine stopped. Change anything to try again, or reload the page; your project is saved.'));
  waiting.clear();
}

function receive(worker: Worker, { data }: MessageEvent<Reply & { ask?: number; decode?: Blob; encode?: Pixels }>) {
  if (data.ask) {
    const answer = data.ask;
    const work = data.decode ? toPixels(data.decode, pageCanvas).then((pixels) => ({ pixels })) : toJpeg(data.encode!, pageCanvas).then((made) => ({ data: made }));
    work.then((result) => worker.postMessage({ answer, ...result }), (e: Error) => worker.postMessage({ answer, error: e.message }));
    return;
  }
  const call = waiting.get(data.id);
  /* istanbul ignore if -- an answer that was on its way when its worker was given up on */
  if (!call) return;
  if (data.partial) return call.partial?.(data.result);
  waiting.delete(data.id);
  if (data.error === undefined) call.resolve(data.result);
  else call.reject(new Error(data.error));
  if (data.broken) stop(worker);
}

export function call<K extends Kind>(kind: K, payload: Requests[K]['in'], partial?: (v: Requests[K]['out']) => void): Promise<Requests[K]['out']> {
  const fresh = !worker;
  const target = (worker ??= start());
  // A new worker knows nothing yet, so give it the open project first.
  if (fresh && sent && kind !== 'files') void call('files', { files: sent }).catch(() => undefined);
  const id = next++;
  return new Promise((resolve, reject) => {
    waiting.set(id, { resolve, reject, partial });
    target.postMessage({ id, kind, payload } satisfies Message);
  });
}

let sent: Files | undefined;
/** Give the worker the project's files, only when they changed. */
export function syncFiles(files: Files) {
  if (files === sent) return;
  sent = files;
  void call('files', { files }).catch(() => undefined);
}
