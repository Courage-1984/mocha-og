import { parse, formatHex, type Oklab } from 'culori';
import type { Config } from '../config/schema.js';
import { logoPixels, type Logo } from '../logo.js';
import { platform } from '../platform/index.js';
import { MochaError, toText, type Report } from '../util.js';
import { chroma, contrast, readableOn, shades, toHex, toOklab } from './color.js';

export interface Palette {
  theme: string;
  accent: string;
  background: string;
  text: string;
}
export interface Swatch {
  name: string;
  hex: string;
}

/** Average colour of the fullest cells in a coarse colour grid. */
function commonColors(px: Uint8Array): string[] {
  const cells = new Map<number, [number, number, number, number]>();
  for (let i = 0; i < px.length; i += 4) {
    if (px[i + 3]! < 200) continue;
    const key = ((px[i]! >> 5) << 6) | ((px[i + 1]! >> 5) << 3) | (px[i + 2]! >> 5);
    const cell = cells.get(key) ?? [0, 0, 0, 0];
    cells.set(key, [cell[0] + px[i]!, cell[1] + px[i + 1]!, cell[2] + px[i + 2]!, cell[3] + 1]);
  }
  return [...cells.values()]
    .sort((a, b) => b[3] - a[3])
    .slice(0, 8)
    .map(([r, g, b, n]) => formatHex({ mode: 'rgb', r: r / n / 255, g: g / n / 255, b: b / n / 255 }));
}

/** Colours declared in the SVG, ordered by how much of the picture they cover. */
export async function extractColors(logo: Pick<Logo, 'source' | 'color'>): Promise<{ hex: string; share: number }[]> {
  const found = new Set<string>();
  for (const m of logo.source.matchAll(/\b(?:fill|stroke|stop-color|color)\s*[=:]\s*["']?\s*(#[0-9a-f]{3,8}\b|(?:rgb|hsl)a?\([^)]*\)|[a-z]+)/gi)) {
    const color = /^(none|transparent|currentcolor|inherit|url)$/i.test(m[1]!) ? undefined : parse(m[1]!);
    if (color) found.add(formatHex(color));
  }
  const px = logoPixels(logo.color);
  // Shapes with no fill are black. A raster logo declares nothing, so read its pixels.
  if (logo.source) found.add('#000000');
  else for (const hex of commonColors(px)) found.add(hex);
  const candidates = [...found].map((hex) => ({ hex, lab: toOklab(hex), count: 0 }));
  let total = 0;
  for (let i = 0; i < px.length; i += 4) {
    if (px[i + 3]! < 128) continue;
    const lab = toOklab({ mode: 'rgb', r: px[i]! / 255, g: px[i + 1]! / 255, b: px[i + 2]! / 255 });
    const distance = (c: Oklab) => (c.l - lab.l) ** 2 + (c.a - lab.a) ** 2 + (c.b - lab.b) ** 2;
    candidates.reduce((best, c) => (distance(c.lab) < distance(best.lab) ? c : best)).count++;
    total++;
  }
  return candidates.map(({ hex, count }) => ({ hex, share: count / total })).filter((c) => c.share > 0).sort((a, b) => b.share - a.share);
}

/** Read swatches from a Coolors URL, or from design-token, Figma variable or plain JSON. */
export function parsePalette(input: string): Swatch[] {
  if (/^https?:\/\//.test(input)) {
    const url = new URL(input);
    const list = url.pathname.split('/').filter(Boolean).pop() ?? '';
    if (!/(^|\.)coolors\.co$/.test(url.hostname) || !/^[0-9a-f]{6}(-[0-9a-f]{6})*$/i.test(list)) {
      throw new MochaError('Only Coolors palette URLs work, such as https://coolors.co/264653-2a9d8f.');
    }
    return list.split('-').map((hex, i) => ({ name: `color-${i + 1}`, hex: `#${hex.toLowerCase()}` }));
  }
  let root: unknown;
  try {
    root = JSON.parse(input);
  } catch (e) {
    throw new MochaError(`The palette is not valid JSON: ${(e as Error).message}`);
  }
  const swatches: Swatch[] = [];
  const figma = (root as { meta?: { variables?: Record<string, { valuesByMode?: object }> } } | null)?.meta?.variables;
  const lookup = (ref: string) =>
    ref.split('.').reduce<unknown>((o, k) => (o && typeof o === 'object' ? (o as Record<string, unknown>)[k] : undefined), root);
  const toColor = (value: unknown, depth = 0): string | undefined => {
    if (depth > 10) return undefined;
    if (typeof value === 'string') {
      const alias = /^\{(.+)\}$/.exec(value);
      if (alias) return toColor(lookup(alias[1]!), depth + 1);
      const color = parse(value);
      return color && formatHex(color);
    }
    if (!value || typeof value !== 'object') return undefined;
    const v = value as Record<string, unknown>;
    if ('$value' in v) return toColor(v.$value, depth + 1);
    if ('value' in v) return toColor(v.value, depth + 1);
    if (['r', 'g', 'b'].every((k) => typeof v[k] === 'number')) {
      return formatHex({ mode: 'rgb', r: v.r as number, g: v.g as number, b: v.b as number });
    }
    if (v.type === 'VARIABLE_ALIAS') {
      const target = figma?.[String(v.id)]?.valuesByMode;
      return target && toColor(Object.values(target)[0], depth + 1);
    }
    if (typeof v.colorSpace === 'string' && Array.isArray(v.components)) {
      const [a, b, c] = v.components.map((n) => (n === 'none' ? 0 : Number(n)));
      const css = /^(hsl|hwb)$/.test(v.colorSpace)
        ? `${v.colorSpace}(${a} ${b}% ${c}%)`
        : /^(ok)?(lab|lch)$/.test(v.colorSpace)
          ? `${v.colorSpace}(${a} ${b} ${c})`
          : `color(${v.colorSpace} ${a} ${b} ${c})`;
      const color = parse(css);
      return color && formatHex(color);
    }
    return undefined;
  };
  const walk = (node: unknown, path: string[]) => {
    const hex = toColor(node);
    if (hex) return void swatches.push({ name: path.join('.'), hex });
    if (!node || typeof node !== 'object') return;
    const n = node as Record<string, unknown>;
    if (n.valuesByMode && typeof n.valuesByMode === 'object') {
      const first = toColor(Object.values(n.valuesByMode)[0]);
      if (first) swatches.push({ name: String(n.name ?? path.at(-1)), hex: first });
      return;
    }
    for (const [key, child] of Object.entries(n)) if (!key.startsWith('$')) walk(child, [...path, key]);
  };
  walk(root, []);
  if (!swatches.length) throw new MochaError('No colours found in the palette.');
  return swatches;
}

/** Colour behind app icons and shaped tab icons. */
export const iconBackground = (config: Config, palette: Palette) => (config.icons.background ? toHex(config.icons.background) : palette.background);

const ROLES: Record<keyof Palette, RegExp> = {
  theme: /\b(theme|primary|brand)\b/i,
  accent: /\b(accent|secondary)\b/i,
  background: /\b(background|bg|surface|canvas)\b/i,
  text: /\b(text|foreground|fg)\b/i,
};

export async function resolvePalette(config: Config, logo: Logo, report: Report): Promise<Palette> {
  let imported: Swatch[] = [];
  if (config.palette) {
    const isUrl = /^https?:\/\//.test(config.palette);
    const file = platform().resolve(config.root, config.palette);
    const text = isUrl ? config.palette : await platform().readFile(file).then(toText, () => { throw new MochaError(`Palette not found: ${file}`); });
    imported = parsePalette(text);
  }
  const role = (key: keyof Palette) =>
    config.colors[key] ? toHex(config.colors[key]!) : imported.find((s) => ROLES[key].test(s.name))?.hex;

  const extracted = await extractColors(logo);
  const pool = imported.length ? imported.map((s) => s.hex) : extracted.filter((c) => c.share > 0.02).map((c) => c.hex).filter((hex) => hex !== logo.backdrop);
  const vivid = pool.filter((hex) => chroma(hex) > 0.04);
  const theme = role('theme') ?? vivid[0] ?? pool[0] ?? '#000000';
  const accent = role('accent') ?? vivid.find((hex) => hex !== theme) ?? theme;
  const background = role('background') ?? logo.backdrop ?? (contrast(theme, '#0a0a0a') > contrast(theme, '#ffffff') ? '#0a0a0a' : '#ffffff');
  const text = role('text') ?? readableOn(background);
  const palette = { theme, accent, background, text };

  const check = (name: string, color: string, minimum: number) => {
    const ratio = contrast(color, background);
    if (ratio < minimum) report.warn(`Low contrast: ${name} ${color} on background ${background} is ${ratio.toFixed(2)}:1, below ${minimum}:1.`);
  };
  check('text', text, 4.5);
  check('theme', theme, 3);
  // Only a chosen accent is worth a warning. Built-in cards never put it on the background.
  if (role('accent')) check('accent', accent, 3);
  return palette;
}

export function exportTokens(palette: Palette): Record<string, string> {
  const scales = { theme: shades(palette.theme), accent: shades(palette.accent) };
  const vars: [string, string][] = [
    ...Object.entries(palette),
    ...Object.entries(scales).flatMap(([name, scale]) => Object.entries(scale).map(([k, v]): [string, string] => [`${name}-${k}`, v])),
  ];
  const css = vars.map(([k, v]) => `  --color-${k}: ${v};`).join('\n');
  const token = (hex: string) => ({ $value: hex });
  const json = {
    color: {
      $type: 'color',
      ...Object.fromEntries(Object.entries(palette).map(([k, v]) => [k, token(v)])),
      ...Object.fromEntries(
        Object.entries(scales).map(([name, scale]) => [
          `${name}-scale`,
          Object.fromEntries(Object.entries(scale).map(([k, v]) => [k, token(v)])),
        ]),
      ),
    },
  };
  return {
    'tokens/tokens.css': `:root {\n${css}\n}\n`,
    'tokens/tokens.json': `${JSON.stringify(json, null, 2)}\n`,
    'tokens/tailwind.css': `/* Tailwind CSS v4: import this after "tailwindcss". */\n@theme {\n${css}\n}\n`,
  };
}
