import { parse, type DefaultTreeAdapterTypes as T } from 'parse5';
import { pageKey } from '../config/key.js';
import { isIsoDate, type Config, type Page } from '../config/schema.js';
import type { HeadTag } from '../meta/head.js';
import { MochaError, type Report } from '../util.js';

const START = '<!-- mocha-og:start -->';
const END = '<!-- mocha-og:end -->';
/** Never reaches over a second start, as that would take the site's own tags with it when an end was removed by hand. */
const BLOCK = new RegExp(`${START}(?:(?!${START})[\\s\\S])*?${END}\\r?\\n?`, 'g');

function* elements(node: T.Node): Generator<T.Element> {
  if ('tagName' in node) yield node;
  if ('childNodes' in node) for (const child of node.childNodes) yield* elements(child);
}
export const attr = (el: T.Element | undefined, name: string) => el?.attrs.find((a) => a.name === name)?.value;
/** Text of a title or script, which hold nothing else. */
export const textOf = (el: T.Element) => (el.childNodes as T.TextNode[]).map((n) => n.value).join('').trim();

/** A byte order mark counts as text to the parser, which would end the head before it starts. */
const withoutBom = (html: string) => html.replace(/^\uFEFF/, '');

/** The parser adds a head to pages that have none, so there always is one. */
const headOf = (all: T.Element[]) => all.find((el) => el.tagName === 'head')!;

function tagKey(el: T.Element): string | undefined {
  if (el.tagName === 'html' || el.tagName === 'title') return el.tagName;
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

/** Tags that count wherever they are. Browsers and apps read these even when a stray element has pushed them out of the head. */
const ANYWHERE = /^(html|jsonld|link:(icon|apple-touch-icon|manifest)|meta:.*)$/;

/** Every tag we know on a page, those in the head first. */
export function tagsOf(html: string): { key: string; el: T.Element; inHead: boolean }[] {
  const all = [...elements(parse(html, { sourceCodeLocationInfo: true }))];
  const inside = new Set(elements(headOf(all)));
  return all
    .map((el) => ({ key: tagKey(el) ?? '', el, inHead: inside.has(el) }))
    .filter(({ key, inHead }) => key && (inHead || ANYWHERE.test(key)));
}

/** Pages that send visitors straight on to another one. */
export const redirects = (html: string) =>
  /http-equiv/i.test(html) && [...elements(parse(html))].some((el) => el.tagName === 'meta' && attr(el, 'http-equiv')?.toLowerCase() === 'refresh');

/** Files that belong to the site. Leaves out our own output folder and hidden folders, for projects served from their own folder. */
export const isSiteFile = (file: string, output?: string) =>
  !(output && file.startsWith(`${output}/`)) && !file.split('/').slice(0, -1).some((part) => part === 'node_modules' || (part.startsWith('.') && part !== '.well-known'));

/** Tells which share images an earlier run put on the site: those our own block points at. They can be replaced safely. */
export function ourCards(pages: Iterable<string>): (name: string) => boolean {
  const blocks = [...pages].flatMap((html) => html.match(BLOCK) ?? []).join('\n');
  return (name) => /(^|\/)og\/.+\.(png|jpg)$/.test(name) && blocks.includes(`/${encodeURI(name.replace(/-square(\.\w+)$/, '$1'))}`);
}

/** "fr" -> "fr_FR". A bare language that matches the site's own keeps the site's country. */
function localeOf(lang: string, site: string): string | undefined {
  try {
    const { language, region } = new Intl.Locale(lang);
    if (!region && site.startsWith(`${language}_`)) return site;
    const found = `${language}_${region ?? new Intl.Locale(lang).maximize().region}`;
    return /^[a-z]{2,3}_[A-Z]{2}$/.test(found) ? found : undefined;
  } catch {
    return undefined;
  }
}

/** Canonical URL written by the site itself, not by an earlier run. */
export function ownCanonical(html: string): string | undefined {
  const head = headOf([...elements(parse(withoutBom(html).replace(BLOCK, '')))]);
  return attr([...elements(head)].find((el) => tagKey(el) === 'link:canonical'), 'href');
}

/** "about/index.html" -> "/about/", "about.html" -> "/about". */
export const fileToPath = (file: string) => `/${file.replace(/(^|\/)index\.html?$/i, '$1').replace(/\.html?$/i, '')}`;

export interface ScannedPage {
  file: string;
  page: Page;
  /** An error page or one hidden from search engines. It gets icons, but no share tags or card. */
  iconsOnly?: boolean;
  /** Share texts the site wrote itself, which are kept even when other tags are replaced. */
  own?: string[];
}

/** Read pages from built HTML, given as file name and text. Pages listed in the config win over what is found. */
export function scanHtml(html: Map<string, string>, config: Config, report: Report): ScannedPage[] {
  const found: ScannedPage[] = [];
  for (const [file, source] of html) {
    const path = fileToPath(file);
    const listed = config.pages.find((p) => pageKey(p.path) === pageKey(path));
    if (listed) {
      found.push({ file, page: listed });
      continue;
    }
    const known = found.find((f) => pageKey(f.page.path) === pageKey(path));
    if (known) {
      found.push({ ...known, file });
      continue;
    }
    const text = withoutBom(source);
    if (redirects(text)) continue;
    const first = (list: ReturnType<typeof tagsOf>) => {
      const tags = new Map<string, T.Element>();
      for (const { key, el } of list) if (!tags.has(key)) tags.set(key, el);
      return tags;
    };
    const tags = first(tagsOf(text));
    const read = (from: Map<string, T.Element>, key: string) => (from.has(key) ? attr(from.get(key)!, 'content')?.trim() || undefined : undefined);
    const content = (key: string) => read(tags, key);
    const title = (tags.has('title') && textOf(tags.get('title')!)) || content('meta:og:title');
    if (!title) {
      report.warn(`${file}: skipped, it has no title.`);
      continue;
    }
    if (/noindex/i.test(content('meta:robots') ?? '') || /^\/(404|500)$/.test(pageKey(path))) {
      found.push({ file, page: { path, title, description: '', type: 'website' }, iconsOnly: true });
      continue;
    }
    // Share texts from an earlier run of ours are not the site's own.
    const before = source.includes(START) ? first(tagsOf(text.replace(BLOCK, ''))) : tags;
    const own = [...before.keys()].filter((key) => /^meta:(og|twitter):(title|description)$/.test(key) && read(before, key));
    const suffix = [' | ', ' - ', ' \u2013 ', ' \u2014 ', ' \u00b7 '].map((s) => s + config.site.name).find((s) => title.endsWith(s) && title.length > s.length);
    const shareTitle = read(before, 'meta:og:title') ?? (suffix && title.slice(0, -suffix.length).trim());
    const shareDescription = read(before, 'meta:og:description');
    const description = content('meta:description') ?? content('meta:og:description') ?? '';
    const lang = attr(tags.get('html'), 'lang');
    const locale = lang && localeOf(lang, config.site.locale);
    const href = tags.has('link:canonical') ? attr(tags.get('link:canonical')!, 'href') : undefined;
    const canonical = href && URL.canParse(href, config.site.url) ? new URL(href, config.site.url).href : undefined;
    const published = content('meta:article:published_time');
    const modified = content('meta:article:modified_time');
    found.push({
      file,
      own,
      page: {
        path, title, description,
        ...(shareTitle && shareTitle !== title && { shareTitle }),
        ...(shareDescription && shareDescription !== description && { shareDescription }),
        ...(locale && locale !== config.site.locale && { locale }),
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
  const head = headOf(all);
  const at = head.sourceCodeLocation;
  if (at?.endTag) return at.endTag.startOffset;
  const inside = head.childNodes.map((n) => n.sourceCodeLocation!.endOffset);
  const before = [at?.startTag?.endOffset, all.find((el) => el.tagName === 'html')?.sourceCodeLocation?.startTag?.endOffset];
  const doctype = doc.childNodes.find((n) => n.nodeName === '#documentType')?.sourceCodeLocation?.endOffset;
  return Math.max(0, doctype ?? 0, ...inside, ...before.map((n) => n ?? 0));
}

/**
 * Put tags before </head>. A second run gives the same result.
 * Tags already on the page are kept and ours left out, unless `replace` is set. Those in `own` are always kept.
 * Tags in the body count as existing, but the body itself is never changed.
 */
export function injectHead(source: string, tags: HeadTag[], { replace = false, own = [] }: { replace?: boolean; own?: string[] } = {}): { html: string; kept: string[] } {
  const bom = source.slice(0, source.length - withoutBom(source).length);
  let html = withoutBom(source).replace(BLOCK, '');
  const ours = new Set(tags.map((t) => groupOf(t.key)));
  const kept = new Set<string>();
  const cuts: [number, number][] = [];
  for (const { key, el, inHead } of tagsOf(html)) {
    const at = el.sourceCodeLocation;
    if (!at) continue;
    const known = ours.has(groupOf(key));
    // Hand-written structured data is never deleted.
    if (replace && inHead && key !== 'jsonld' && !own.includes(key) && (known || (isIcon(key) && ours.has('link:icon')))) cuts.push([at.startOffset, at.endOffset]);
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
  return { html: bom + html.slice(0, at) + [START, ...lines, END, ''].join(eol) + html.slice(at), kept: [...kept] };
}
