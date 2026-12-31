import { cp, mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join, relative, sep } from 'node:path';
import { parse, type DefaultTreeAdapterTypes as T } from 'parse5';
import { pageKey } from '../config/load.js';
import type { Config, Page } from '../config/schema.js';
import type { HeadTag } from '../meta/head.js';
import { MochaError, type Report } from '../util.js';

const START = '<!-- mocha-og:start -->';
const END = '<!-- mocha-og:end -->';
const BLOCK = new RegExp(`${START}[\\s\\S]*?${END}\\r?\\n?`, 'g');

function* elements(node: T.Node): Generator<T.Element> {
  if ('tagName' in node) yield node;
  if ('childNodes' in node) for (const child of node.childNodes) yield* elements(child);
}
const attr = (el: T.Element, name: string) => el.attrs.find((a) => a.name === name)?.value;
const textOf = (el: T.Element) => el.childNodes.map((n) => ('value' in n ? n.value : '')).join('').trim();

function headOf(html: string) {
  const doc = parse(html, { sourceCodeLocationInfo: true });
  return [...elements(doc)].find((el) => el.tagName === 'head');
}

function tagKey(el: T.Element): string | undefined {
  if (el.tagName === 'title') return 'title';
  if (el.tagName === 'meta') {
    const name = attr(el, 'property') ?? attr(el, 'name');
    return name && `meta:${name}`;
  }
  if (el.tagName === 'link') {
    const rel = attr(el, 'rel')?.toLowerCase().trim();
    return rel && `link:${rel === 'shortcut icon' ? 'icon' : rel}`;
  }
  if (el.tagName === 'script' && attr(el, 'type')?.toLowerCase() === 'application/ld+json') return 'jsonld';
  return undefined;
}

export async function htmlFiles(dir: string): Promise<string[]> {
  const entries = await readdir(dir, { recursive: true, withFileTypes: true }).catch(() => { throw new MochaError(`HTML folder not found: ${dir}`); });
  return entries
    .filter((f) => f.isFile() && /\.html?$/i.test(f.name))
    .map((f) => relative(dir, join(f.parentPath, f.name)).split(sep).join('/'))
    .filter((f) => !f.split('/').includes('node_modules'))
    .sort();
}

/** "about/index.html" -> "/about/", "about.html" -> "/about". */
export const fileToPath = (file: string) => `/${file.replace(/(^|\/)index\.html?$/i, '$1').replace(/\.html?$/i, '')}`;

export interface ScannedPage {
  file: string;
  page: Page;
}

/** Read pages from built HTML. Pages listed in the config win over what is found. */
export async function scanHtml(dir: string, config: Config, report: Report): Promise<ScannedPage[]> {
  const found: ScannedPage[] = [];
  for (const file of await htmlFiles(dir)) {
    const path = fileToPath(file);
    const listed = config.pages.find((p) => pageKey(p.path) === pageKey(path));
    if (listed) {
      found.push({ file, page: listed });
      continue;
    }
    const tags = new Map<string, T.Element>();
    const head = headOf(await readFile(join(dir, file), 'utf8'));
    for (const el of head ? elements(head) : []) {
      const key = tagKey(el);
      if (key && !tags.has(key)) tags.set(key, el);
    }
    const content = (key: string) => (tags.has(key) ? attr(tags.get(key)!, 'content')?.trim() : undefined);
    if (/noindex/i.test(content('meta:robots') ?? '') || /^\/(404|500)$/.test(pageKey(path))) continue;
    const title = (tags.has('title') && textOf(tags.get('title')!)) || content('meta:og:title');
    if (!title) {
      report.warn(`${file}: skipped, it has no title.`);
      continue;
    }
    const href = tags.has('link:canonical') ? attr(tags.get('link:canonical')!, 'href') : undefined;
    const canonical = href && URL.canParse(href, config.site.url) ? new URL(href, config.site.url).href : undefined;
    const published = content('meta:article:published_time');
    const modified = content('meta:article:modified_time');
    found.push({
      file,
      page: {
        path, title,
        description: content('meta:description') ?? content('meta:og:description') ?? '',
        type: content('meta:og:type') === 'article' ? 'article' : 'website',
        ...(canonical && { canonical }),
        ...(content('meta:author') && { author: content('meta:author') }),
        ...(published && !Number.isNaN(Date.parse(published)) && { datePublished: published }),
        ...(modified && !Number.isNaN(Date.parse(modified)) && { dateModified: modified }),
        ...(content('meta:article:section') && { tag: content('meta:article:section') }),
      },
    });
  }
  return found;
}

/**
 * Put tags before </head>. A second run gives the same result.
 * Tags already on the page are kept and ours left out, unless `replace` is set.
 */
export function injectHead(source: string, tags: HeadTag[], { replace = false } = {}): { html: string; kept: string[] } {
  let html = source.replace(BLOCK, '');
  const ours = new Set(tags.map((t) => t.key));
  const kept = new Set<string>();
  const cuts: [number, number][] = [];
  const head = headOf(html);
  for (const el of head ? elements(head) : []) {
    const key = tagKey(el);
    const at = el.sourceCodeLocation;
    if (!key || !ours.has(key) || !at) continue;
    // Hand-written structured data is never deleted.
    if (replace && key !== 'jsonld') cuts.push([at.startOffset, at.endOffset]);
    else kept.add(key);
  }
  for (const [from, to] of cuts.reverse()) {
    const before = html.slice(0, from).replace(/[ \t]+$/, '');
    const after = html.slice(to);
    const ownLine = /(^|\n)$/.test(before) && /^[ \t]*\r?\n/.test(after);
    html = ownLine ? before + after.replace(/^[ \t]*\r?\n/, '') : html.slice(0, from) + after;
  }
  let at = headOf(html)?.sourceCodeLocation?.endTag?.startOffset;
  if (at === undefined) throw new MochaError('no </head> tag');
  const indent = /(?:^|\n)([ \t]*)$/.exec(html.slice(0, at))?.[1] ?? '';
  at -= indent.length;
  const eol = html.includes('\r\n') ? '\r\n' : '\n';
  const lines = tags.filter((t) => !kept.has(t.key)).map((t) => t.html.replaceAll('\n', eol));
  return { html: html.slice(0, at) + [START, ...lines, END, ''].join(eol) + html.slice(at), kept: [...kept] };
}

/** Copy generated files into the site. Different files already there are kept unless forced. */
export async function copyAssets(from: string, files: string[], to: string, force: boolean, report: Report): Promise<number> {
  let copied = 0;
  for (const file of files) {
    const target = join(to, file);
    const current = await readFile(target).catch(() => undefined);
    if (current) {
      if (current.equals(await readFile(join(from, file)))) continue;
      if (!force) {
        report.warn(`Kept existing ${file}. Use --force to overwrite it.`);
        continue;
      }
    }
    await mkdir(dirname(target), { recursive: true });
    await cp(join(from, file), target);
    copied++;
  }
  return copied;
}

export const writeHtml = (file: string, html: string) => writeFile(file, html);
