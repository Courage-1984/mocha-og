import type { Config } from './config/schema.js';
import { contrast } from './palette/color.js';
import { shrinkTo } from './pixels.js';
import { platform } from './platform/index.js';
import { compose, drawPixels, mono, parseSvg, pngAsSvg, type Svg } from './svg.js';
import { dataUri, MochaError, toBytes, toText, type Report } from './util.js';

export interface Logo {
  color: Svg;
  black: Svg;
  white: Svg;
  /** Variant for dark browser tabs, when the normal logo is hard to see there. */
  dark?: Svg;
  /** False for PNG, WebP and JPEG logos, which get no SVG outputs. */
  vector: boolean;
  /** The logo brings its own background, so one-colour versions of it would be blank blocks. */
  solid: boolean;
  /** One-colour versions would lose the detail inside the logo. */
  detailed: boolean;
  /** Colour of the logo's own background, when it has an even one. */
  backdrop?: string;
  /** SVG text, or nothing for a raster logo. */
  source: string;
}

/** Background of a dark browser tab. */
const DARK_TAB = '#202124';

const logoSpec = (config: Config): { src: string; black?: string; white?: string; dark?: string } =>
  typeof config.logo === 'string' ? { src: config.logo } : config.logo;
export const isVectorLogo = (config: Config) => logoSpec(config).src.toLowerCase().endsWith('.svg');

/** Straight RGBA pixels of the logo, on a transparent square. */
export const logoPixels = (svg: Svg, size = 96): Uint8Array => drawPixels(svg, { width: size }).data;

const hexAt = (px: Uint8Array, i: number) =>
  `#${((1 << 24) | (px[i]! << 16) | (px[i + 1]! << 8) | px[i + 2]!).toString(16).slice(1)}`;

/** Share of visible pixels that border a clearly different one inside the logo. */
function innerDetail(px: Uint8Array): number {
  const row = Math.sqrt(px.length / 4) * 4;
  let visible = 0;
  let edges = 0;
  for (let i = 0; i < px.length; i += 4) {
    if (px[i + 3]! < 250) continue;
    visible++;
    for (const j of [i + 4, i + row]) {
      if (j < px.length && px[j + 3]! >= 250 && contrast(hexAt(px, i), hexAt(px, j)) >= 1.6) edges++;
    }
  }
  return visible ? edges / visible : 0;
}

/** The colour shared by the middle of all four edges, if there is one. */
function edgeColor(px: Uint8Array): string | undefined {
  const size = Math.sqrt(px.length / 4);
  const half = size >> 1;
  const at = (x: number, y: number) => (y * size + x) * 4;
  const spots = [at(half, 1), at(half, size - 2), at(1, half), at(size - 2, half)];
  if (spots.some((i) => px[i + 3]! < 250)) return undefined;
  const [first, ...rest] = spots.map((i) => hexAt(px, i));
  return rest.every((hex) => contrast(hex, first!) < 1.1) ? first : undefined;
}

export async function loadLogo(config: Config, report: Report): Promise<Logo> {
  const spec = logoSpec(config);
  const vector = isVectorLogo(config);
  const read = async (path: string): Promise<{ svg: Svg; text: string }> => {
    const file = platform().resolve(config.root, path);
    const data = await platform().readFile(file).catch(() => { throw new MochaError(`Logo not found: ${file}`); });
    try {
      if (path.toLowerCase().endsWith('.svg')) {
        const text = toText(data).replace(/^\uFEFF/, '');
        const svg = parseSvg(text);
        platform().render(compose(svg, { width: 16 })); // Fails here if the markup is broken.
        return { svg, text };
      }
      const picture = shrinkTo(await platform().decode(data), 1024);
      const { width, height } = picture;
      if (Math.max(width, height) < 512) report.warn(`${path} is only ${width}x${height}, so large images will look soft. An SVG logo is best.`);
      return { svg: pngAsSvg(await platform().encode(picture), width, height), text: '' };
    } catch (e) {
      throw new MochaError(`Cannot read logo ${file}: ${(e as Error).message}`);
    }
  };
  const optional = async (path?: string) => (path ? (await read(path)).svg : undefined);
  const { svg: color, text: source } = await read(spec.src);
  const black = await optional(spec.black);
  const white = await optional(spec.white);
  let dark = await optional(spec.dark);
  if (/<text\b/.test(source)) report.warn('The logo contains live text, which looks different where its font is missing. Convert it to outlines.');

  const px = logoPixels(color);
  let visible = 0;
  for (let i = 3; i < px.length; i += 4) if (px[i]! > 128) visible++;
  if (!visible) throw new MochaError(`The logo ${spec.src} renders as an empty picture.`);
  const [, , w, h] = color.box;
  const solid = visible / ((px.length / 4) * (Math.min(w, h) / Math.max(w, h))) > 0.97;
  const blank = solid && !(black && white);
  if (blank) {
    report.warn('The logo fills its whole canvas, so its black and white variants are blank blocks and the coloured one is used everywhere. Remove its background or set logo.black and logo.white.');
  }
  const detailed = !solid && !(black && white) && innerDetail(px) > 0.01;
  if (detailed) report.warn('The black and white logo variants lose the detail inside the logo. Set logo.black and logo.white for better ones.');
  const backdrop = solid ? edgeColor(px) : undefined;
  const logo: Logo = { color, black: black ?? mono(color, '#000000'), white: white ?? mono(color, '#ffffff'), vector, solid: blank, detailed, ...(backdrop && { backdrop }), source };
  if (!dark && (await logoFor(logo, DARK_TAB)) !== color) dark = logo.white;
  return dark ? { ...logo, dark } : logo;
}

/** Use the coloured logo where it is visible on the background, else black or white. */
export async function logoFor(logo: Logo, background: string): Promise<Svg> {
  if (logo.solid) return logo.color;
  const px = logoPixels(logo.color, 48);
  let total = 0;
  let readable = 0;
  for (let i = 0; i < px.length; i += 4) {
    if (px[i + 3]! < 128) continue;
    total++;
    if (contrast(hexAt(px, i), background) >= 2) readable++;
  }
  // For a detailed logo a little contrast beats a blank silhouette.
  if (!total || readable / total >= (logo.detailed ? 0.05 : 0.6)) return logo.color;
  return contrast('#000000', background) > contrast('#ffffff', background) ? logo.black : logo.white;
}

/** SVG favicon that swaps to the dark variant when the browser theme is dark. */
export function themedFavicon(logo: Logo): string {
  const light = compose(logo.color, { width: 512 });
  if (!logo.dark) return light;
  // As an image, the second logo cannot clash with ids or styles in the first.
  const dark = dataUri(toBytes(compose(logo.dark, { width: 512 })), 'image/svg+xml');
  const style = '<style>#mocha-dark{display:none}@media (prefers-color-scheme:dark){#mocha-light{display:none}#mocha-dark{display:inline}}</style>';
  const inner = light.slice(light.indexOf('>') + 1, light.lastIndexOf('</svg>'));
  return `${light.slice(0, light.indexOf('>') + 1)}${style}<g id="mocha-light">${inner}</g><image id="mocha-dark" href="${dark}" width="512" height="512"/></svg>`;
}
