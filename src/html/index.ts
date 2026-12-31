import { cp, mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join, relative, sep } from 'node:path';
import { parse, type DefaultTreeAdapterTypes as T } from 'parse5';
import { pageKey } from '../config/load.js';
import { isIsoDate, type Config, type Page } from '../config/schema.js';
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
    const name = (attr(el, 'property') ?? attr(el, 'name'))?.trim().toLowerCase();
    return name && `meta:${name}`;
  }
  if (el.tagName === 'link') {
    const rel = attr(el, 'rel')?.toLowerCase().split(/\s+/).filter(Boolean) ?? [];
    if (rel.some((r) => r.startsWith('apple-touch-icon'))) return 'link:apple-touch-icon';
    if (rel.includes('icon')) return 'link:icon';
    return rel.length ? `link:${rel.join(' ')}` : undefined;
  }
  if (el.tagName === 'script' && attr(el, 'type')?.toLowerCase() === 'application/ld+json') return 'jsonld';
  return undefined;
}

/** Tags that only make sense together, so they are kept or replaced as one. */
function groupOf(key: string): string {
  if (/^meta:og:image(:|$)/.test(key)) return 'og:image';
  if (/^meta:twitter:image(:|$)/.test(key)) return 'twitter:image';
  return key.toLowerCase();
}
const isIcon = (key: string) => /^(link:(icon|mask-icon|apple-touch-icon)|meta:msapplication-(config|tilecolor|tileimage))$/i.test(key);

/** Canonical URL written by the site itself, not by an earlier run. */
export function ownCanonical(html: string): string | undefined {
  const head = headOf(html.replace(BLOCK, ''));
  for (const el of head ? elements(head) : []) if (tagKey(el) === 'link:canonical') return attr(el, 'href');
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
    const known = found.find((f) => pageKey(f.page.path) === pageKey(path));
    if (known) {
      found.push({ file, page: known.page });
      continue;
    }
    const tags = new Map<string, T.Element>();
    const head = headOf(await readFile(join(dir, file), 'utf8'));
    let redirect = false;
    for (const el of head ? elements(head) : []) {
      if (el.tagName === 'meta' && attr(el, 'http-equiv')?.toLowerCase() === 'refresh') redirect = true;
      const key = tagKey(el);
      if (key && !tags.has(key)) tags.set(key, el);
    }
    if (redirect) continue;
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
        ...(published && isIsoDate(published) && { datePublished: published }),
        ...(modified && isIsoDate(modified) && { dateModified: modified }),
        ...(content('meta:article:section') && { tag: content('meta:article:section') }),
      },
    });
  }
  return found;
}

/** Just before </head>, or where the head ends when that tag is left out. */
function insertionPoint(html: string): number {
  if (!/<(!doctype|html|head|title)\b/i.test(html)) throw new MochaError('not a full HTML page, no head');
  const doc = parse(html, { sourceCodeLocationInfo: true });
  const all = [...elements(doc)];
  const head = all.find((el) => el.tagName === 'head');
  const at = head?.sourceCodeLocation;
  if (at?.endTag) return at.endTag.startOffset;
  const inside = head?.childNodes.map((n) => n.sourceCodeLocation?.endOffset ?? 0) ?? [];
  const before = [at?.startTag?.endOffset, all.find((el) => el.tagName === 'html')?.sourceCodeLocation?.startTag?.endOffset];
  const doctype = doc.childNodes.find((n) => n.nodeName === '#documentType')?.sourceCodeLocation?.endOffset;
  return Math.max(0, doctype ?? 0, ...inside, ...before.map((n) => n ?? 0));
}

/**
 * Put tags before </head>. A second run gives the same result.
 * Tags already on the page are kept and ours left out, unless `replace` is set.
 */
export function injectHead(source: string, tags: HeadTag[], { replace = false } = {}): { html: string; kept: string[] } {
  let html = source.replace(BLOCK, '');
  const ours = new Set(tags.map((t) => groupOf(t.key)));
  const kept = new Set<string>();
  const cuts: [number, number][] = [];
  const head = headOf(html);
  for (const el of head ? elements(head) : []) {
    const key = tagKey(el);
    const at = el.sourceCodeLocation;
    if (!key || !at) continue;
    const known = ours.has(groupOf(key));
    // Hand-written structured data is never deleted.
    if (replace && key !== 'jsonld' && (known || (isIcon(key) && ours.has('link:icon')))) cuts.push([at.startOffset, at.endOffset]);
    else if (known) kept.add(/^(og|twitter):image$/.test(groupOf(key)) ? `meta:${groupOf(key)}` : key);
  }
  for (const [from, to] of cuts.reverse()) {
    const before = html.slice(0, from).replace(/[ \t]+$/, '');
    const after = html.slice(to);
    const ownLine = /(^|\n)$/.test(before) && /^[ \t]*\r?\n/.test(after);
    html = ownLine ? before + after.replace(/^[ \t]*\r?\n/, '') : html.slice(0, from) + after;
  }
  let at = insertionPoint(html);
  const indent = /(?:^|\n)([ \t]*)$/.exec(html.slice(0, at))?.[1] ?? '';
  at -= indent.length;
  const eol = html.includes('\r\n') ? '\r\n' : '\n';
  const skip = new Set([...kept].map(groupOf));
  // Apps fall back to og:image, so a page's own one needs no Twitter copy of ours.
  if (skip.has('og:image')) skip.add('twitter:image');
  const lines = tags.filter((t) => !skip.has(groupOf(t.key))).map((t) => t.html.replaceAll('\n', eol));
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
