import { clampChroma, converter, formatHex, interpolate, parse, wcagContrast, type Color, type Oklab } from 'culori';
import { MochaError } from '../util.js';

const oklch = converter('oklch');
const oklab = converter('oklab');
export const toOklab = (color: string | Color): Oklab => oklab(color)!;

export function toHex(value: string): string {
  const parsed = parse(value);
  if (!parsed) throw new MochaError(`"${value}" is not a colour.`);
  return formatHex(parsed);
}

export const contrast = (a: string, b: string): number => wcagContrast(a, b);
export const chroma = (hex: string): number => oklch(hex)?.c ?? 0;
export const mix = (a: string, b: string, amount: number): string => formatHex(interpolate([a, b], 'oklab')(amount));
export const readableOn = (background: string): string =>
  contrast('#000000', background) > contrast('#ffffff', background) ? '#0a0a0a' : '#ffffff';

const STEPS: Record<string, number> = {
  50: 0.975, 100: 0.945, 200: 0.89, 300: 0.82, 400: 0.73, 500: 0.64, 600: 0.55, 700: 0.47, 800: 0.39, 900: 0.32, 950: 0.23,
};

/** Tints and shades that keep the hue, reduced in chroma where sRGB runs out. */
export function shades(hex: string): Record<string, string> {
  const base = oklch(hex)!;
  return Object.fromEntries(
    Object.entries(STEPS).map(([step, l]) => [
      step,
      formatHex(clampChroma({ ...base, l, c: base.c * (l > 0.9 ? 0.4 : l > 0.8 ? 0.75 : 1) }, 'oklch')),
    ]),
  );
}
