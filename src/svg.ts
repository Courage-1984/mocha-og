import { place, premultiply, resize, unpremultiply } from './pixels.js';
import { platform, type PictureKind, type Pixels } from './platform/index.js';
import { MochaError } from './util.js';

export interface Svg {
  /** Attributes to keep on the nested element, such as fill="none" and namespaces. */
  attrs: string;
  inner: string;
  box: [x: number, y: number, width: number, height: number];
  /** The picture itself, for PNG, WebP and JPEG logos. Premultiplied alpha. */
  bitmap?: Pixels;
}

const UNITS: Record<string, number> = { '': 1, px: 1, pt: 4 / 3, pc: 16, mm: 96 / 25.4, cm: 96 / 2.54, in: 96 };
const toPx = (value = '') => {
  const m = /^\s*([\d.]+)\s*(px|pt|pc|mm|cm|in)?\s*$/i.exec(value);
  return m ? Number(m[1]) * UNITS[m[2]?.toLowerCase() ?? '']! : NaN;
};

export function parseSvg(input: string): Svg {
  // XML does not allow these, and the program that draws the logo stops altogether on some of them.
  if (/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/.test(input)) throw new MochaError('The logo is not an SVG document, as it holds characters that are not text.');
  let source = input.replace(/<!--[\s\S]*?-->/g, '');
  // Older Illustrator files name their namespaces through entities.
  for (const [, name, value] of source.matchAll(/<!ENTITY\s+([\w.-]+)\s+"([^"<&]*)"\s*>/g)) source = source.replaceAll(`&${name};`, value!);
  const open = /<svg\b((?:[^>"']|"[^"]*"|'[^']*')*)>/i.exec(source);
  const end = source.lastIndexOf('</svg>');
  if (!open || end < 0) throw new MochaError('The logo is not an SVG document.');
  const raw = open[1]!;
  const attr = (name: string) => new RegExp(`(?:^|\\s)${name}\\s*=\\s*(["'])(.*?)\\1`, 's').exec(raw)?.[2];
  const box = attr('viewBox')?.trim().split(/[\s,]+/).map(Number) ?? [0, 0, toPx(attr('width')), toPx(attr('height'))];
  if (box.length !== 4 || !box.every(Number.isFinite) || box[2]! <= 0 || box[3]! <= 0) {
    throw new MochaError('The logo SVG needs a viewBox, or a width and height in fixed units.');
  }
  let attrs = raw
    .replace(/(^|\s)(width|height|viewBox|x|y|preserveAspectRatio)\s*=\s*("[^"]*"|'[^']*')/g, '')
    .replace(/\/\s*$/, '')
    .trim();
  const inner = source.slice(open.index + open[0].length, end);
  if (/\bxlink:/.test(inner) && !/xmlns:xlink/.test(source)) attrs += ' xmlns:xlink="http://www.w3.org/1999/xlink"';
  return { attrs, inner, box: box as Svg['box'] };
}

/** Wrap a picture so it can be used like an SVG logo. It is only ever resized, never drawn as an SVG. */
export const bitmapLogo = (pixels: Pixels): Svg => ({ attrs: '', inner: '', box: [0, 0, pixels.width, pixels.height], bitmap: premultiply(pixels) });

export interface ComposeOptions {
  width: number;
  height?: number;
  background?: string;
  /** Corner radius of the background, in pixels. */
  radius?: number;
  /** Share of the canvas the logo may fill, 0-1. */
  scale?: number;
}

/** Centre a logo on a canvas. The result is a standalone SVG. */
export function compose(svg: Svg, { width, height = width, background, radius, scale = 1 }: ComposeOptions): string {
  const w = width * scale;
  const h = height * scale;
  const xmlns = /\bxmlns\s*=/.test(svg.attrs) ? '' : ' xmlns="http://www.w3.org/2000/svg"';
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">` +
    (background ? `<rect width="${width}" height="${height}"${radius ? ` rx="${radius}"` : ''} fill="${background}"/>` : '') +
    `<svg ${svg.attrs}${xmlns} x="${(width - w) / 2}" y="${(height - h) / 2}" width="${w}" height="${h}" viewBox="${svg.box.join(' ')}">` +
    `${svg.inner}</svg></svg>`
  );
}

/** One-colour silhouette. An alpha mask copes with gradients and strokes alike. */
export function mono(svg: Svg, color: string): Svg {
  const [x, y, w, h] = svg.box;
  if (svg.bitmap) {
    const rgb = [1, 3, 5].map((i) => parseInt(color.slice(i, i + 2), 16));
    const data = svg.bitmap.data.slice();
    for (let i = 0; i < data.length; i += 4) for (let c = 0; c < 3; c++) data[i + c] = Math.round((rgb[c]! * data[i + 3]!) / 255);
    return { ...svg, bitmap: { ...svg.bitmap, data } };
  }
  return {
    attrs: svg.attrs,
    box: svg.box,
    inner:
      `<mask id="mocha-mono" maskUnits="userSpaceOnUse" x="${x}" y="${y}" width="${w}" height="${h}" mask-type="alpha">${svg.inner}</mask>` +
      `<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="${color}" mask="url(#mocha-mono)"/>`,
  };
}

export const rasterize = async (svg: string, as?: PictureKind): Promise<Uint8Array> => platform().encode(unpremultiply(platform().render(svg)), as);

/** Resize a bitmap logo and centre it on its canvas. */
function drawBitmap(svg: Svg, bitmap: Pixels, options: ComposeOptions): Pixels {
  const { width, height = width, scale = 1, background } = options;
  const shown = Math.min((width * scale) / svg.box[2], (height * scale) / svg.box[3]);
  const [w, h] = [bitmap.width, bitmap.height].map((n) => Math.max(1, Math.round(n * shown))) as [number, number];
  const canvas = background ? platform().render(compose({ attrs: '', inner: '', box: [0, 0, 1, 1] }, options)) : { data: new Uint8Array(width * height * 4), width, height };
  place(canvas, resize(bitmap, w, h), Math.floor((width - w) / 2), Math.floor((height - h) / 2));
  return canvas;
}

/** Bitmaps are drawn large and scaled down, as resvg shrinks them roughly. */
function oversized(svg: Svg, options: ComposeOptions): string | undefined {
  const { width, height = width, scale = 1 } = options;
  const shown = Math.min((width * scale) / svg.box[2], (height * scale) / svg.box[3]);
  if (!svg.inner.includes('<image') || shown >= 1) return undefined;
  const factor = Math.min(1 / shown, 4096 / Math.max(width, height));
  return compose(svg, { ...options, width: Math.round(width * factor), height: Math.round(height * factor), ...(options.radius && { radius: options.radius * factor }) });
}

const drawn = new WeakMap<Svg, Map<string, Pixels>>();

/** Straight RGBA pixels of a logo at an exact size. Kept, as builds ask for the same ones often. */
export function drawPixels(svg: Svg, options: ComposeOptions): Pixels {
  const { width, height = width } = options;
  const known = drawn.get(svg) ?? new Map<string, Pixels>();
  drawn.set(svg, known);
  const key = JSON.stringify(options);
  const pixels = known.get(key) ?? unpremultiply(svg.bitmap ? drawBitmap(svg, svg.bitmap, options) : resize(platform().render(oversized(svg, options) ?? compose(svg, options)), width, height));
  if (width * height <= 512 * 512) known.set(key, pixels);
  return pixels;
}

/** Draw a logo at an exact size as PNG. */
export async function draw(svg: Svg, options: ComposeOptions, as?: PictureKind): Promise<Uint8Array> {
  return svg.bitmap || oversized(svg, options) ? platform().encode(drawPixels(svg, options), as) : rasterize(compose(svg, options), as);
}
