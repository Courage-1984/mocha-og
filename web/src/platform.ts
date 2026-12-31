import { initWasm, Resvg } from '@resvg/resvg-wasm';
import resvgUrl from '@resvg/resvg-wasm/index_bg.wasm?url';
import latin400 from '../../templates/fonts/inter-latin-400-normal.woff?url';
import latin700 from '../../templates/fonts/inter-latin-700-normal.woff?url';
import ext400 from '../../templates/fonts/inter-latin-ext-400-normal.woff?url';
import ext700 from '../../templates/fonts/inter-latin-ext-700-normal.woff?url';
import { unpremultiply } from '../../src/pixels.js';
import { setPlatform, type Pixels } from '../../src/platform/index.js';
import { toPixels } from './decode.js';
import { encodePng } from './png.js';

const FONTS: Record<string, string> = {
  'inter-latin-400-normal.woff': latin400,
  'inter-latin-700-normal.woff': latin700,
  'inter-latin-ext-400-normal.woff': ext400,
  'inter-latin-ext-700-normal.woff': ext700,
};

/** The open project's files, by path. */
export const files = new Map<string, Uint8Array>();
export const cleanPath = (path: string) => path.replaceAll('\\', '/').split('/').filter((p) => p && p !== '.').join('/');

const loaded = new Map<string, Promise<Uint8Array>>();
function load(url: string): Promise<Uint8Array> {
  let data = loaded.get(url);
  if (!data) {
    data = fetch(url).then(async (r) => {
      if (!r.ok) throw new Error(`Could not load ${url}. Check your connection and try again.`);
      return new Uint8Array(await r.arrayBuffer());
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

const asked = new Map<number, { resolve(p: Pixels): void; reject(e: Error): void }>();
let asks = 0;
function decodeOnPage(blob: Blob): Promise<Pixels> {
  return new Promise((resolve, reject) => {
    asked.set(++asks, { resolve, reject });
    postMessage({ decode: asks, blob });
  });
}
export function decoded({ decoded: id, pixels, error }: { decoded: number; pixels?: Pixels; error?: string }) {
  if (pixels) asked.get(id)?.resolve(pixels);
  else asked.get(id)?.reject(new Error(error));
  asked.delete(id);
}

setPlatform({
  resolve: (_root, path) => cleanPath(path),
  async readFile(path) {
    const data = files.get(path);
    if (!data) throw new Error(`${path} is missing`);
    return data;
  },
  font: (name) => load(FONTS[name]!),
  emoji: () => (name) => load(`${import.meta.env.BASE_URL}emoji/${name}.svg`).catch(() => undefined),
  render(svg) {
    const resvg = new Resvg(svg, { font: { loadSystemFonts: false } });
    const image = resvg.render();
    const result: Pixels & { png(): Promise<Uint8Array> } = { data: image.pixels, width: image.width, height: image.height, png: () => encodePng(unpremultiply(result)) };
    image.free();
    resvg.free();
    return result;
  },
  async decode(data) {
    const format = sniff(data);
    if (!format) throw new Error('use a PNG, WebP or JPEG picture');
    const blob = new Blob([data as BlobPart], { type: `image/${format}` });
    // Older Safari versions have no canvas in workers, so the page does it for them.
    const pixels = await (typeof OffscreenCanvas === 'undefined' ? decodeOnPage(blob) : toPixels(blob, (w, h) => new OffscreenCanvas(w, h)));
    return { ...pixels, format };
  },
  encode: encodePng,
  optimize: async (png) => png,
});

export const ready = load(resvgUrl).then((wasm) => initWasm(wasm as BufferSource));
