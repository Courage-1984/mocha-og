import { initWasm, Resvg } from '@resvg/resvg-wasm';
import resvgUrl from '@resvg/resvg-wasm/index_bg.wasm?url';
import fontToolUrl from 'harfbuzzjs/dist/harfbuzz-subset.wasm?url';
import { setPlatform, type Pixels } from '../../src/platform/index.js';
import { MochaError } from '../../src/util.js';
import { toJpeg, toPixels } from './decode.js';
import { encodePng } from './png.js';

/** Addresses only. A font is loaded when a card first needs it. */
const FONTS = import.meta.glob('../../templates/fonts/*.{woff,woff2}', { query: '?url', import: 'default', eager: true }) as Record<string, string>;

/** The open project's files, by path. */
export const files = new Map<string, Uint8Array>();
export const cleanPath = (path: string) => path.replaceAll('\\', '/').split('/').filter((p) => p && p !== '.').join('/');

const loaded = new Map<string, Promise<Uint8Array>>();
function load(url: string): Promise<Uint8Array> {
  let data = loaded.get(url);
  if (!data) {
    data = fetch(url).then(async (r) => (r.ok ? new Uint8Array(await r.arrayBuffer()) : Promise.reject())).catch(() => {
      throw new Error('Could not load a part of the studio. Check your connection, then change anything to try again.');
    });
    data.catch(() => loaded.delete(url));
    loaded.set(url, data);
  }
  return data;
}

function sniff(data: Uint8Array): string {
  const ascii = (from: number, to: number) => String.fromCharCode(...data.subarray(from, to));
  if (ascii(1, 4) === 'PNG') return 'png';
  if (data[0] === 0xff && data[1] === 0xd8) return 'jpeg';
  if (ascii(0, 4) === 'RIFF' && ascii(8, 12) === 'WEBP') return 'webp';
  return '';
}

type Answer = { pixels?: Pixels; data?: Uint8Array; error?: string };
const asked = new Map<number, (answer: Answer) => void>();
let asks = 0;
/** Older Safari versions have no canvas in workers, so the page does this work for them. */
function askPage(question: { decode: Blob } | { encode: Pixels }): Promise<Answer> {
  return new Promise((resolve, reject) => {
    asked.set(++asks, (answer) => (answer.error === undefined ? resolve(answer) : reject(new Error(answer.error))));
    postMessage({ ask: asks, ...question });
  });
}
export function answered({ answer, ...rest }: { answer: number } & Answer) {
  asked.get(answer)?.(rest);
  asked.delete(answer);
}
const offscreen = typeof OffscreenCanvas !== 'undefined';
const canvas = (width: number, height: number) => new OffscreenCanvas(width, height);

setPlatform({
  resolve: (_root, path) => cleanPath(path),
  async readFile(path) {
    const data = files.get(path);
    if (!data) throw new Error(`${path} is missing`);
    return data;
  },
  font: (name) => load(FONTS[`../../templates/fonts/${name}`]!),
  fontTool: async () => (await load(fontToolUrl)) as BufferSource,
  emoji: () => (name) => load(`${import.meta.env.BASE_URL}emoji/${name}.svg`).catch(() => undefined),
  render(svg) {
    const resvg = new Resvg(svg, { font: { loadSystemFonts: false } });
    const image = resvg.render();
    const result: Pixels = { data: image.pixels, width: image.width, height: image.height };
    image.free();
    resvg.free();
    return result;
  },
  async decode(data) {
    const format = sniff(data);
    if (!format) throw new MochaError('use a PNG, WebP or JPEG picture');
    const blob = new Blob([data as BlobPart], { type: `image/${format}` });
    const pixels = offscreen ? await toPixels(blob, canvas) : (await askPage({ decode: blob })).pixels!;
    return { ...pixels, format };
  },
  encode: async (pixels, as = 'png') => (as !== 'jpeg' ? encodePng(pixels, as === 'fast') : offscreen ? toJpeg(pixels, canvas) : (await askPage({ encode: pixels })).data!),
});

let drawing: Promise<void> | undefined;
/** Load what draws the pictures. After a lost connection, the next request tries again. */
export function ready(): Promise<void> {
  drawing ??= load(resvgUrl).then((wasm) => initWasm(wasm as BufferSource)).catch((e) => { drawing = undefined; throw e; });
  return drawing;
}
