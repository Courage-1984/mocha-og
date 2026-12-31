import { join, resolve } from 'node:path';
import { readFile } from 'node:fs/promises';
import { pageKey } from './config/load.js';
import type { Config, Page } from './config/schema.js';
import { basePath, pageUrl } from './meta/urls.js';
import { copyAssets, injectHead, ownCanonical, scanHtml, writeHtml, type ScannedPage } from './html/index.js';
import { buildIcons } from './icons/index.js';
import { loadLogo } from './logo.js';
import { buildHead, validatePage } from './meta/head.js';
import { Output } from './output.js';
import { exportTokens, resolvePalette, type Palette } from './palette/index.js';
import { previewHtml } from './preview.js';
import { buildSocial, pageSlug } from './social/index.js';
import { MochaError, Report } from './util.js';

/** Add pages found in built HTML to the ones listed in the config. */
async function withScanned(config: Config, dir: string, report: Report): Promise<{ config: Config; scanned: ScannedPage[] }> {
  const scanned = await scanHtml(dir, config, report);
  const extra = [...new Set(scanned.map((s) => s.page))].filter((p) => !config.pages.includes(p));
  return { config: { ...config, pages: [...config.pages, ...extra] }, scanned };
}

export interface BuildResult {
  dir: string;
  files: string[];
  palette: Palette;
  warnings: string[];
}

export async function build(input: Config, report = new Report()): Promise<BuildResult> {
  const config = input.scan ? (await withScanned(input, resolve(input.root, input.scan), report)).config : input;
  if (!config.pages.length) report.warn('No pages configured, so no share cards or head tags were made.');
  const logo = await loadLogo(config, report);
  const palette = await resolvePalette(config, logo, report);
  const out = new Output(config, report);
  await buildIcons(config, logo, palette, out);
  await buildSocial(config, logo, palette, out, report);
  for (const page of config.pages) {
    validatePage(config, page, report);
    await out.write(`head/${pageSlug(page.path)}.html`, `${buildHead(config, page, palette).map((t) => t.html).join('\n')}\n`);
  }
  for (const [name, text] of Object.entries(exportTokens(palette))) await out.write(name, text);
  out.warnUnusedOverrides();
  await out.write('preview.html', previewHtml(config, palette, out.files, report.warnings));
  return { dir: out.dir, files: out.files, palette, warnings: report.warnings };
}

/** Where the assets go inside a built site, which is itself served from the site's folder. */
function publicFolder(config: Config): string {
  const base = basePath(config);
  return config.publicPath.startsWith(base) ? config.publicPath.slice(base.length) : config.publicPath;
}

export interface InjectOptions {
  dryRun?: boolean;
  replace?: boolean;
  force?: boolean;
}

export async function inject(input: Config, dir: string, options: InjectOptions = {}) {
  const report = new Report();
  const found = await withScanned({ ...input, scan: undefined }, dir, report);
  let { config, scanned } = found;
  if (!scanned.length) throw new MochaError(`No pages to change in ${dir}.`);
  for (const page of input.pages) {
    if (!scanned.some((s) => pageKey(s.page.path) === pageKey(page.path))) report.warn(`${page.path} is in the config but has no HTML file in ${dir}.`);
  }
  if (!options.replace) {
    // A canonical we leave in place must also be the URL in our own tags.
    const swaps = new Map<Page, Page>();
    for (const { file, page } of scanned) {
      const href = ownCanonical(await readFile(join(dir, file), 'utf8'));
      const url = pageUrl(config, page);
      if (href && URL.canParse(href, url) && !swaps.has(page)) swaps.set(page, { ...page, canonical: new URL(href, url).href });
    }
    const swap = (page: Page) => swaps.get(page) ?? page;
    config = { ...config, pages: config.pages.map(swap) };
    scanned = scanned.map((s) => ({ ...s, page: swap(s.page) }));
  }
  const palette = await resolvePalette(config, await loadLogo(config, new Report()), new Report());

  // Work out every edit before writing, so a bad page cannot leave the site half done.
  const edits: { file: string; html: string }[] = [];
  for (const { file, page } of scanned) {
    const source = await readFile(join(dir, file), 'utf8');
    try {
      const { html, kept } = injectHead(source, buildHead(config, page, palette), options);
      if (html !== source) edits.push({ file, html });
      const notable = kept.filter((k) => k !== 'title' && k !== 'meta:description' && k !== 'link:canonical');
      if (notable.length) report.warn(`${file}: kept existing ${notable.join(', ')}. Use --replace to swap them${kept.includes('jsonld') ? ' (JSON-LD is always kept)' : ''}.`);
    } catch (e) {
      if (!(e instanceof MochaError)) throw e;
      report.warn(`${file}: skipped, ${e.message}.`);
    }
  }
  let copied = 0;
  if (!options.dryRun) {
    const result = await build(config, report);
    const files = result.files.filter((f) => f.startsWith('public/')).map((f) => f.slice('public/'.length));
    copied = await copyAssets(join(result.dir, 'public'), files, join(dir, publicFolder(config)), options.force ?? false, report);
    for (const { file, html } of edits) await writeHtml(join(dir, file), html);
  }
  return { changed: edits.map((e) => e.file), copied, warnings: report.warnings };
}

/** Check the config and pages, plus the last build if there is one. Writes nothing. */
export async function validate(input: Config): Promise<{ errors: string[]; warnings: string[] }> {
  const report = new Report();
  const errors: string[] = [];
  const config = input.scan ? (await withScanned(input, resolve(input.root, input.scan), report)).config : input;
  const palette = await resolvePalette(config, await loadLogo(config, report), report);
  const root = resolve(config.root, config.output, 'public');
  const { default: sharp } = await import('sharp');
  const check = async (url: string, from: string, size?: string) => {
    const path = decodeURI(new URL(url, config.site.url).pathname);
    const file = join(root, path.startsWith(config.publicPath) ? path.slice(config.publicPath.length) : path);
    const data = await readFile(file).catch(() => undefined);
    if (!data) return void errors.push(`${from} refers to missing file ${path}`);
    if (!size || !file.endsWith('.png')) return;
    const meta = await sharp(data).metadata();
    if (`${meta.width}x${meta.height}` !== size) errors.push(`${path} should be ${size} but is ${meta.width}x${meta.height}`);
  };
  const manifest = await readFile(join(root, 'site.webmanifest'), 'utf8').catch(() => undefined);
  if (manifest === undefined) report.warn('Nothing built yet, so only the config was checked.');
  else for (const icon of JSON.parse(manifest).icons ?? []) await check(icon.src, 'site.webmanifest', icon.sizes);
  for (const page of config.pages) {
    validatePage(config, page, report);
    if (manifest === undefined) continue;
    for (const { key, html } of buildHead(config, page, palette)) {
      const url = /(?:href|content)="([^"]*)"/.exec(html)?.[1];
      if (url && /^(link:(icon|apple-touch-icon|manifest|mask-icon)|meta:(og:image|msapplication-config))$/.test(key)) {
        await check(url, `head of ${page.path}`, key === 'meta:og:image' ? '1200x630' : undefined);
      }
    }
  }
  return { errors: [...new Set(errors)], warnings: report.warnings };
}
