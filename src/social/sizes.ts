import { decodePath } from '../util.js';
import { pageKey } from '../config/key.js';
import type { Page } from '../config/schema.js';

export const CARD = { width: 1200, height: 630 };
export const SQUARE = { width: 1200, height: 1200 };

/** Cover sizes, with the part that stays visible after cropping. */
export const BANNERS: Record<string, { width: number; height: number; safe: { width: number; height: number } }> = {
  'linkedin-personal': { width: 1584, height: 396, safe: { width: 900, height: 340 } },
  // LinkedIn help, "Image specifications for your LinkedIn Pages", read on 1 January 2027.
  'linkedin-company': { width: 1512, height: 256, safe: { width: 936, height: 205 } },
  // Twice the 851x315 display size. Phones crop the sides.
  facebook: { width: 1702, height: 630, safe: { width: 1200, height: 560 } },
  x: { width: 1500, height: 500, safe: { width: 1200, height: 340 } },
  // YouTube documents 1235x338 at 2048 wide, which is this at 2560.
  youtube: { width: 2560, height: 1440, safe: { width: 1544, height: 423 } },
  'google-business': { width: 1024, height: 576, safe: { width: 820, height: 460 } },
};

/** Web address as people would say it, with the folder when the site lives in one. */
export function shownAddress(url: string): string {
  const { host, pathname } = new URL(url);
  return decodePath(host.replace(/^www\./, '') + pathname.replace(/\/$/, ''));
}

/** "/blog/hello" -> "blog/hello", "/" -> "index". */
export function pageSlug(path: string): string {
  const parts = pageKey(path).split('/').filter(Boolean);
  const clean = parts.map((p) => p.replace(/\.html?$/, '').replace(/[^\p{L}\p{N}_-]+/gu, '-').replace(/^-+|-+$/g, '') || '-');
  return clean.join('/') || 'index';
}
/** Cards with a picture are JPEG files. As PNG they are often too large for chat apps. */
export const cardPath = (page: Pick<Page, 'path' | 'image'>, suffix = '') => `og/${pageSlug(page.path)}${suffix}.${page.image ? 'jpg' : 'png'}`;
