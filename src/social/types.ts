import type { Page, ParsedConfig } from '../config/schema.js';
import type { Palette } from '../palette/index.js';

/** Element tree in the shape Satori reads. */
export interface Element {
  type: string;
  props: Record<string, unknown>;
}
export type Child = Element | string | false | undefined;

export interface FitOptions {
  width: number;
  /** Font sizes to try, largest first. */
  sizes: number[];
  maxLines: number;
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
  /** PNG data URI of page.image. */
  image?: string;
  /** Style for text that has been shrunk to fit its box. */
  fit(text: string, options: FitOptions): Promise<Record<string, unknown>>;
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
