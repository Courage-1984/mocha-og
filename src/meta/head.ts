import type { Config, Page } from '../config/schema.js';
import { isVectorIcon } from '../logo.js';
import { iconBackground, type Palette } from '../palette/index.js';
import { CARD } from '../social/sizes.js';
import { escapeHtml, type Report } from '../util.js';
import { buildGraph, validateGraph } from './jsonld.js';
import { cardUrl, pageUrl } from './urls.js';

/** The key identifies what a tag sets, so it can be matched to tags already on a page. */
export interface HeadTag {
  key: string;
  html: string;
}

/** Tags every page needs, even error pages. */
export const isIconTag = (key: string) => /^(link:(icon|mask-icon|apple-touch-icon|manifest)|meta:(theme-color|msapplication-.*))$/.test(key);

export function buildHead(config: Config, page: Page, palette: Palette): HeadTag[] {
  const { site, publicPath } = config;
  const url = pageUrl(config, page);
  const image = cardUrl(config, page);
  const shareTitle = page.shareTitle ?? page.title;
  const shareDescription = page.shareDescription ?? page.description;
  const priced = page.type === 'product' && page.price !== undefined && page.currency;
  const tags: HeadTag[] = [];
  const e = escapeHtml;
  const meta = (kind: 'name' | 'property', name: string, content?: string) => {
    if (content) tags.push({ key: `meta:${name}`, html: `<meta ${kind}="${name}" content="${e(content)}">` });
  };
  const link = (rel: string, href: string, extra = '') =>
    tags.push({ key: `link:${rel}`, html: `<link rel="${rel}" href="${e(href)}"${extra}>` });

  tags.push({ key: 'title', html: `<title>${e(page.title)}</title>` });
  meta('name', 'description', page.description);
  if (page.type === 'article') meta('name', 'author', page.author);
  link('canonical', url);

  link('icon', `${publicPath}favicon.ico`, ' sizes="32x32"');
  const vector = isVectorIcon(config);
  if (vector) link('icon', `${publicPath}favicon.svg`, ' type="image/svg+xml"');
  else link('icon', `${publicPath}icon-192.png`, ' type="image/png" sizes="192x192"');
  link('apple-touch-icon', `${publicPath}apple-touch-icon.png`);
  link('manifest', `${publicPath}site.webmanifest`);
  meta('name', 'theme-color', palette.theme);
  if (config.icons.preset === 'full') {
    if (vector) link('mask-icon', `${publicPath}safari-pinned-tab.svg`, ` color="${palette.theme}"`);
    meta('name', 'msapplication-config', `${publicPath}browserconfig.xml`);
    meta('name', 'msapplication-TileColor', iconBackground(config, palette));
  }

  meta('property', 'og:type', page.type === 'article' ? 'article' : priced ? 'product' : 'website');
  meta('property', 'og:site_name', site.name);
  meta('property', 'og:locale', page.locale ?? site.locale);
  meta('property', 'og:url', url);
  meta('property', 'og:title', shareTitle);
  meta('property', 'og:description', shareDescription);
  meta('property', 'og:image', image);
  meta('property', 'og:image:type', page.image ? 'image/jpeg' : 'image/png');
  meta('property', 'og:image:width', String(CARD.width));
  meta('property', 'og:image:height', String(CARD.height));
  meta('property', 'og:image:alt', shareTitle);
  if (page.type === 'article') {
    meta('property', 'article:published_time', page.datePublished);
    meta('property', 'article:modified_time', page.dateModified);
    meta('property', 'article:section', page.tag);
  }
  if (priced) {
    meta('property', 'product:price:amount', String(page.price));
    meta('property', 'product:price:currency', page.currency);
  }
  meta('name', 'twitter:card', 'summary_large_image');
  meta('name', 'twitter:site', site.twitter);
  meta('name', 'twitter:title', shareTitle);
  meta('name', 'twitter:description', shareDescription);
  meta('name', 'twitter:image', image);
  meta('name', 'twitter:image:alt', shareTitle);

  // Escaping "<" keeps text such as "</script>" from ending the block early.
  const json = JSON.stringify(buildGraph(config, page), null, 2).replace(/</g, '\\u003c');
  tags.push({ key: 'jsonld', html: `<script type="application/ld+json">\n${json}\n</script>` });
  return tags;
}

export function validatePage(config: Config, page: Page, report: Report) {
  if (page.title.length > 60) report.warn(`${page.path}: title is ${page.title.length} characters. Search results cut off near 60.`);
  if (!page.description) report.warn(`${page.path}: no description.`);
  else if (page.description.length > 160) report.warn(`${page.path}: description is ${page.description.length} characters. Search results cut off near 160.`);
  if ((page.price === undefined) !== (page.currency === undefined)) report.warn(`${page.path}: price and currency only work together.`);
  if (new URL(pageUrl(config, page)).origin !== new URL(config.site.url).origin) report.warn(`${page.path}: canonical points to another site.`);
  validateGraph(buildGraph(config, page), page.path, report);
}
