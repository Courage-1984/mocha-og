import type { Page, ParsedConfig } from '../config/schema.js';
import type { Palette } from '../palette/index.js';

/** Element tree in the shape Satori reads. */
export interface Element {
  type: string;
  props: Record<string, unknown>;
}
export type Child = Element | string | false | undefined;
export type CardStyle = ParsedConfig['social']['style'];

export interface FitOptions {
  width: number;
  /** Font sizes to try, largest first. */
  sizes: number[];
  maxLines: number;
  /** Shrink to this many lines before using more. */
  preferLines?: number;
  maxHeight?: number;
  /** Do not warn when the text has to be cut. */
  quiet?: boolean;
  bold?: boolean;
}

export interface CardContext {
  width: number;
  height: number;
  page: Page;
  site: ParsedConfig['site'];
  colors: Palette & { muted: string; onTheme: string };
  /** PNG data URI of the logo variant that is readable on the background. */
  logo: string;
  /** Logo drawn at an exact pixel size, which is sharper than scaling `logo`. */
  logoAt(size: number, on?: 'background' | 'theme'): Promise<string>;
  /** PNG data URI of page.image. */
  image?: string;
  style: CardStyle;
  /** Language of the page, such as en_ZA. */
  locale: string;
  /** True when that language is written right to left. */
  rtl: boolean;
  /** Find the largest size at which text fits. Spread `style` on the element that holds it. */
  fit(text: string, options: FitOptions): Promise<{ style: Record<string, unknown>; height: number; cut: boolean }>;
}

/** Return an element tree for Satori, or a string of HTML for Playwright. */
export type CardTemplate = (context: CardContext) => Element | string | Promise<Element | string>;

export const h = (type: string, style: Record<string, unknown>, ...children: Child[]): Element => {
  const kids = children.filter(Boolean);
  return { type, props: { style: { display: 'flex', ...style }, children: kids.length === 1 ? kids[0] : kids } };
};
export const img = (src: string, width: number, height: number, style: Record<string, unknown> = {}): Element => ({
  type: 'img',
  props: { src, width, height, style },
});
