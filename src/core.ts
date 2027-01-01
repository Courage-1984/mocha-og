import { pageKey } from './config/resolve.js';
import type { Config, Page } from './config/schema.js';
import { injectHead, ownCanonical, scanHtml, type ScannedPage } from './html/index.js';
import { buildIcons } from './icons/index.js';
import { loadLogo } from './logo.js';
import { buildHead, isIconTag, validatePage } from './meta/head.js';
import { siteFiles } from './meta/sitefiles.js';
import { basePath, pageUrl } from './meta/urls.js';
import { Output, type OutputOptions } from './output.js';
import { exportTokens, resolvePalette, type Palette } from './palette/index.js';
import { imageSize } from './pixels.js';
import { platform } from './platform/index.js';
import { previewHtml } from './preview.js';
import { buildSocial, cardVersion, pageSlug } from './social/index.js';
import { decodePath, MochaError, Report, toText } from './util.js';

export type HtmlFiles = Map<string, string>;

/** Add pages found in built HTML to the ones listed in the config. */
export function withScanned(config: Config, html: HtmlFiles, report: Report): { config: Config; scanned: ScannedPage[] } {
  const scanned = scanHtml(html, config, report);
  const extra = [...new Set(scanned.filter((s) => !s.iconsOnly).map((s) => s.page))].filter((p) => !config.pages.includes(p));
  return { config: { ...config, pages: [...config.pages, ...extra] }, scanned };
}

/** Make every file in memory. The same code runs in Node and in the browser. */
export async function generate(input: Config, report: Report, options: OutputOptions = {}): Promise<{ files: Map<string, Uint8Array>; palette: Palette }> {
  if (!input.pages.length) report.warn('No pages configured, so no share cards or head tags were made.');
  const logo = await loadLogo(input, report);
  const palette = await resolvePalette(input, logo, report);
  const config = { ...input, pages: await Promise.all(input.pages.map(async (p) => ({ ...p, version: await cardVersion(input, p, logo, palette) }))) };
  const out = new Output(config, report, options);
  await buildIcons(config, logo, palette, out, report);
  await buildSocial(config, logo, palette, out, report);
  // These only work at the top of the site, which is not where the other files go when they have a folder of their own.
  const atTop = config.publicPath === basePath(config);
  for (const [name, text] of siteFiles(config)) atTop ? out.emitFile(name, () => text) : out.write(`root/${name}`, text);
  try {
    await out.run();
  } finally {
    await platform().close?.();
  }
  for (const page of config.pages) {
    validatePage(config, page, report);
    out.write(`head/${pageSlug(page.path)}.html`, `${buildHead(config, page, palette).map((t) => t.html).join('\n')}\n`);
  }
  for (const [name, text] of Object.entries(exportTokens(palette))) out.write(name, text);
  out.warnUnusedOverrides();
  out.write('preview.html', previewHtml(config, palette, [...out.files.keys()], report.warnings));
  return { files: out.files, palette };
}

/** Where the assets go inside a built site, which is itself served from the site's folder. */
export function publicFolder(config: Config): string {
  const base = basePath(config);
  return config.publicPath.startsWith(base) ? config.publicPath.slice(base.length) : config.publicPath;
}

export interface PageEdit {
  file: string;
  /** The new text, or nothing when the page stays as it is. */
  html?: string;
  /** Existing tags that were left alone. */
  kept: string[];
  /** An error or hidden page, which only gets icons. */
  iconsOnly?: boolean;
  /** Why the page was skipped. */
  skipped?: string;
}

/** Work out the new HTML of every page without writing anything. */
export async function planInject(input: Config, html: HtmlFiles, options: { replace?: boolean }, report: Report): Promise<{ config: Config; edits: PageEdit[] }> {
  let { config, scanned } = withScanned({ ...input, scan: undefined }, html, report);
  if (!options.replace) {
    // A canonical we leave in place must also be the URL in our own tags.
    const swaps = new Map<Page, Page>();
    for (const { file, page } of scanned) {
      const href = ownCanonical(html.get(file)!);
      const url = pageUrl(config, page);
      if (href && URL.canParse(href, url) && !swaps.has(page)) swaps.set(page, { ...page, canonical: new URL(href, url).href });
    }
    const swap = (page: Page) => swaps.get(page) ?? page;
    config = { ...config, pages: config.pages.map(swap) };
    scanned = scanned.map((s) => ({ ...s, page: swap(s.page) }));
  }
  const logo = await loadLogo(config, new Report());
  const palette = await resolvePalette(config, logo, new Report());
  const versions = new Map(await Promise.all(config.pages.map(async (p) => [p, await cardVersion(config, p, logo, palette)] as const)));
  const edits = scanned.map(({ file, page, iconsOnly, own }): PageEdit => {
    const source = html.get(file)!;
    try {
      const tags = buildHead(config, { ...page, version: versions.get(page) }, palette);
      const result = injectHead(source, iconsOnly ? tags.filter((t) => isIconTag(t.key)) : tags, { ...options, own });
      const kept = result.kept.filter((k) => k !== 'title' && k !== 'meta:description' && k !== 'link:canonical');
      return { file, kept, ...(iconsOnly && { iconsOnly }), ...(result.html !== source && { html: result.html }) };
    } catch (e) {
      if (!(e instanceof MochaError)) throw e;
      return { file, kept: [], skipped: e.message };
    }
  });
  return { config, edits };
}

/** Pages in the config that have no HTML file. */
export const pagesWithoutFile = (config: Config, edits: PageEdit[], html: HtmlFiles): Page[] => {
  const found = new Set(scanHtml(html, config, new Report()).map((s) => pageKey(s.page.path)));
  return edits.length ? config.pages.filter((p) => !found.has(pageKey(p.path))) : [];
};

/** Check pages, plus the files of a finished build. `read` gets paths inside public/. */
export async function check(config: Config, report: Report, read: (name: string) => Promise<Uint8Array | undefined>): Promise<string[]> {
  const errors = new Set<string>();
  const palette = await resolvePalette(config, await loadLogo(config, report), report);
  const checkFile = async (url: string, from: string, size?: string) => {
    const path = decodePath(new URL(url, config.site.url).pathname);
    const name = path.startsWith(config.publicPath) ? path.slice(config.publicPath.length) : path;
    const data = await read(name);
    if (!data) return void errors.add(`${from} refers to missing file ${path}`);
    // An SVG icon fits any size.
    if (!size || size === 'any') return;
    const real = imageSize(data);
    if (!real) errors.add(`${path} is damaged, or not a picture`);
    else if (`${real.width}x${real.height}` !== size) errors.add(`${path} should be ${size} but is ${real.width}x${real.height}`);
  };
  const manifest = await read('site.webmanifest');
  if (!manifest) report.warn('Nothing built yet, so only the config was checked.');
  else for (const icon of JSON.parse(toText(manifest)).icons ?? []) await checkFile(icon.src, 'site.webmanifest', icon.sizes);
  for (const page of config.pages) {
    validatePage(config, page, report);
    if (!manifest) continue;
    for (const { key, html } of buildHead(config, page, palette)) {
      const url = /(?:href|content)="([^"]*)"/.exec(html)?.[1];
      if (url && /^(link:(icon|apple-touch-icon|manifest|mask-icon)|meta:(og:image|msapplication-config))$/.test(key)) {
        await checkFile(url, `head of ${page.path}`, key === 'meta:og:image' ? '1200x630' : undefined);
      }
    }
  }
  return [...errors];
}
