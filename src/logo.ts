import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import sharp from 'sharp';
import type { Config } from './config/schema.js';
import { contrast } from './palette/color.js';
import { compose, mono, parseSvg, rasterize, type Svg } from './svg.js';
import { MochaError, type Report } from './util.js';

export interface Logo {
  color: Svg;
  black: Svg;
  white: Svg;
  source: string;
}

/** Straight RGBA pixels of the logo, on a transparent square. */
export async function logoPixels(svg: Svg, size = 96): Promise<Buffer> {
  return sharp(rasterize(compose(svg, { width: size }))).ensureAlpha().raw().toBuffer();
}

export async function loadLogo(config: Config, report: Report): Promise<Logo> {
  const spec = typeof config.logo === 'string' ? { src: config.logo } : config.logo;
  const read = async (path: string) => {
    const file = resolve(config.root, path);
    try {
      return await readFile(file, 'utf8');
    } catch {
      throw new MochaError(`Logo not found: ${file}`);
    }
  };
  const source = await read(spec.src);
  const color = parseSvg(source);
  if (/<text\b/.test(source)) report.warn('The logo contains live text, which looks different where its font is missing. Convert it to outlines.');
  const black = 'black' in spec && spec.black ? parseSvg(await read(spec.black)) : undefined;
  const white = 'white' in spec && spec.white ? parseSvg(await read(spec.white)) : undefined;

  const px = await logoPixels(color);
  let visible = 0;
  for (let i = 3; i < px.length; i += 4) if (px[i]! > 128) visible++;
  if (!visible) throw new MochaError(`The logo ${spec.src} renders as an empty picture.`);
  if (visible / (px.length / 4) > 0.97 && !(black && white)) {
    report.warn('The logo fills its whole canvas, so the black and white variants are solid blocks. Remove its background or set logo.black and logo.white.');
  }
  return { color, black: black ?? mono(color, '#000000'), white: white ?? mono(color, '#ffffff'), source };
}

/** Use the coloured logo where it is visible on the background, else black or white. */
export async function logoFor(logo: Logo, background: string): Promise<Svg> {
  const px = await logoPixels(logo.color, 48);
  let total = 0;
  let readable = 0;
  for (let i = 0; i < px.length; i += 4) {
    if (px[i + 3]! < 128) continue;
    total++;
    const hex = `#${px.subarray(i, i + 3).toString('hex')}`;
    if (contrast(hex, background) >= 2) readable++;
  }
  if (readable / total >= 0.6) return logo.color;
  return contrast('#000000', background) > contrast('#ffffff', background) ? logo.black : logo.white;
}
