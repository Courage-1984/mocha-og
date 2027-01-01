import type { Config } from '../config/schema.js';
import { toBytes, toText } from '../util.js';
import { basePath, pageUrl } from './urls.js';

const MARK = '<!-- Made by mocha-og from the pages it knows. -->';
const xml = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const line = (s: string) => s.replace(/\s+/g, ' ').trim();

/** Addresses for search engines: each page once, by its canonical address, and only on this site. */
export function sitemap(config: Config): string | undefined {
  const { origin } = new URL(config.site.url);
  const pages = new Map(config.pages.map((page) => [pageUrl(config, page), page.dateModified ?? page.datePublished]));
  const rows = [...pages].filter(([url]) => new URL(url).origin === origin).map(([url, date]) => `  <url><loc>${xml(url)}</loc>${date ? `<lastmod>${xml(date)}</lastmod>` : ''}</url>`);
  if (!rows.length) return undefined;
  return `<?xml version="1.0" encoding="UTF-8"?>\n${MARK}\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${rows.join('\n')}\n</urlset>\n`;
}

/** Lets every crawler in and tells it where the sitemap is. */
const robots = (address?: string) => `User-agent: *\nAllow: /\n${address ? `\nSitemap: ${address}\n` : ''}`;

/** A short overview for language models, in the format proposed at llmstxt.org. */
function llms(config: Config): string {
  const { name, description } = config.site;
  const pages = config.pages.map((p) => `- [${line(p.title).replace(/[[\]]/g, '')}](${pageUrl(config, p)})${p.description ? `: ${line(p.description)}` : ''}`);
  return `# ${line(name)}\n${description ? `\n> ${line(description)}\n` : ''}\n## Pages\n\n${pages.join('\n')}\n`;
}

/** Files that belong at the top of the site, by name. */
export function siteFiles(config: Config): Map<string, string> {
  const files = new Map<string, string>();
  const wanted = config.siteFiles;
  if (!config.pages.length) return files;
  const map = wanted.sitemap ? sitemap(config) : undefined;
  if (map) files.set('sitemap.xml', map);
  // Crawlers only read robots.txt at the top of a domain, so a site in a folder cannot have one.
  if (wanted.robots && basePath(config) === '/') files.set('robots.txt', robots(map && `${config.site.url}sitemap.xml`));
  if (wanted.llms) files.set('llms.txt', llms(config));
  return files;
}

/** Recognise our own files when there is no record of them. A robots.txt with even one line added is not ours any more. */
export const looksOurs = (name: string, data: Uint8Array) =>
  name === 'robots.txt' ? /^User-agent: \*\nAllow: \/\n(\nSitemap: \S+\n)?$/.test(toText(data)) : name === 'sitemap.xml' && toText(data).includes(MARK);

/**
 * Fit our files around what a site already has. A robots.txt of the site is never replaced, as that could show crawlers what it hides.
 * A site with a sitemap of its own keeps it, and our robots.txt then points there.
 */
export function fitSiteFiles(made: Map<string, string>, existing: Map<string, Uint8Array>, isOurs: (name: string, data: Uint8Array) => boolean, config: Config): { files: Map<string, Uint8Array>; notes: string[] } {
  const files = new Map([...made].map(([name, text]) => [name, toBytes(text)]));
  const notes: string[] = [];
  const theirs = [...existing].filter(([name, data]) => /^sitemap[\w.-]*\.xml$/i.test(name) && !isOurs(name, data)).map(([name]) => name);
  const main = theirs.find((name) => /index/i.test(name)) ?? theirs[0];
  if (main && files.delete('sitemap.xml')) {
    notes.push(`Kept the site's own ${main}, so no other sitemap was added.`);
    if (files.has('robots.txt')) files.set('robots.txt', toBytes(robots(config.site.url + main)));
  }
  const own = existing.get('robots.txt');
  if (own && !isOurs('robots.txt', own)) {
    files.delete('robots.txt');
    const address = main ?? (files.has('sitemap.xml') ? 'sitemap.xml' : undefined);
    if (address && !/^\s*sitemap\s*:/im.test(toText(own))) notes.push(`Kept the site's own robots.txt. Add this line to it: Sitemap: ${config.site.url}${address}`);
  }
  return { files, notes };
}
