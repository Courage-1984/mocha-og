import { toPixels } from './decode.js';
import type { Files, Kind, Message, Reply, Requests } from './protocol.js';

const worker = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' });
const waiting = new Map<number, { resolve(v: any): void; reject(e: Error): void; partial?: (v: any) => void }>();
let next = 1;

const pageCanvas = (width: number, height: number) => Object.assign(document.createElement('canvas'), { width, height });

worker.onmessage = ({ data }: MessageEvent<Reply & { decode?: number; blob: Blob }>) => {
  if (data.decode) {
    const decoded = data.decode;
    toPixels(data.blob, pageCanvas).then((pixels) => worker.postMessage({ decoded, pixels }), (e: Error) => worker.postMessage({ decoded, error: e.message }));
    return;
  }
  const call = waiting.get(data.id);
  if (!call) return;
  if (data.partial) return call.partial?.(data.result);
  waiting.delete(data.id);
  if (data.error === undefined) call.resolve(data.result);
  else call.reject(new Error(data.error));
};
worker.onerror = () => {
  for (const call of waiting.values()) call.reject(new Error('The drawing engine stopped. Reload the page; your project is saved.'));
  waiting.clear();
};

export function call<K extends Kind>(kind: K, payload: Requests[K]['in'], partial?: (v: Requests[K]['out']) => void): Promise<Requests[K]['out']> {
  const id = next++;
  return new Promise((resolve, reject) => {
    waiting.set(id, { resolve, reject, partial });
    worker.postMessage({ id, kind, payload } satisfies Message);
  });
}

let sent: Files | undefined;
/** Give the worker the project's files, only when they changed. */
export function syncFiles(files: Files) {
  if (files === sent) return;
  sent = files;
  void call('files', { files });
}
