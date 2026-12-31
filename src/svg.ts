import { Resvg } from '@resvg/resvg-js';
import sharp from 'sharp';
import { MochaError } from './util.js';

export interface Svg {
  /** Attributes to keep on the nested element, such as fill="none" and namespaces. */
  attrs: string;
  inner: string;
  box: [x: number, y: number, width: number, height: number];
}

export function parseSvg(source: string): Svg {
  const open = /<svg\b((?:[^>"']|"[^"]*"|'[^']*')*)>/i.exec(source);
  const end = source.lastIndexOf('</svg>');
  if (!open || end < 0) throw new MochaError('The logo is not an SVG document.');
  const raw = open[1]!;
  const attr = (name: string) => new RegExp(`(?:^|\\s)${name}\\s*=\\s*(["'])(.*?)\\1`, 's').exec(raw)?.[2];
  let box = attr('viewBox')?.trim().split(/[\s,]+/).map(Number);
  if (!box) box = [0, 0, parseFloat(attr('width') ?? ''), parseFloat(attr('height') ?? '')];
  if (box.length !== 4 || !box.every(Number.isFinite) || box[2]! <= 0 || box[3]! <= 0) {
    throw new MochaError('The logo SVG needs a viewBox, or a width and height.');
  }
  const attrs = raw
    .replace(/(^|\s)(width|height|viewBox|x|y|preserveAspectRatio)\s*=\s*("[^"]*"|'[^']*')/g, '')
    .replace(/\/\s*$/, '')
    .trim();
  return { attrs, inner: source.slice(open.index + open[0].length, end), box: box as Svg['box'] };
}

export interface ComposeOptions {
  width: number;
  height?: number;
  background?: string;
  /** Share of the canvas the logo may fill, 0-1. */
  scale?: number;
}

/** Centre a logo on a canvas. The result is a standalone SVG. */
export function compose(svg: Svg, { width, height = width, background, scale = 1 }: ComposeOptions): string {
  const w = width * scale;
  const h = height * scale;
  const xmlns = /\bxmlns\s*=/.test(svg.attrs) ? '' : ' xmlns="http://www.w3.org/2000/svg"';
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">` +
    (background ? `<rect width="${width}" height="${height}" fill="${background}"/>` : '') +
    `<svg ${svg.attrs}${xmlns} x="${(width - w) / 2}" y="${(height - h) / 2}" width="${w}" height="${h}" viewBox="${svg.box.join(' ')}">` +
    `${svg.inner}</svg></svg>`
  );
}

/** One-colour silhouette. An alpha mask copes with gradients and strokes alike. */
export function mono(svg: Svg, color: string): Svg {
  const [x, y, w, h] = svg.box;
  return {
    attrs: svg.attrs,
    box: svg.box,
    inner:
      `<mask id="mocha-mono" maskUnits="userSpaceOnUse" x="${x}" y="${y}" width="${w}" height="${h}" mask-type="alpha">${svg.inner}</mask>` +
      `<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="${color}" mask="url(#mocha-mono)"/>`,
  };
}

export const rasterize = (svg: string, width?: number): Buffer =>
  new Resvg(svg, {
    // Loading system fonts takes over half a second, so only do it when there is text to draw.
    font: { loadSystemFonts: /<text\b/.test(svg) },
    ...(width && { fitTo: { mode: 'width', value: width } }),
  })
    .render()
    .asPng();

export const optimizePng = (png: Buffer): Promise<Buffer> => sharp(png).png({ compressionLevel: 9 }).toBuffer();
