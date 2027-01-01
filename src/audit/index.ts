import { attr, fileToPath, redirects, tagsOf, textOf } from '../html/index.js';
import { imageSize } from '../pixels.js';
import { decodePath, toText } from '../util.js';

/** An error is broken. A warning costs something. A tip is a chance to do better. */
export type Level = 'error' | 'warning' | 'tip';
export interface Finding {
  level: Level;
  /** What is wrong, in plain words. */
  message: string;
  /** What to do about it. */
  fix: string;
}

/** What a page says about itself today. */
export interface Facts {
  title?: string;
  description?: string;
  shareTitle?: string;
  shareDescription?: string;
  /** Full address of the share image. */
  image?: string;
  imageSize?: { width: number; height: number; bytes: number };
  /** Full address of the icon a browser tab would use. */
  icon?: string;
  language?: string;
  canonical?: string;
  /** Kept out of search engines, so only icons matter. */
  hidden?: boolean;
}
export interface PageAudit {
  /** File name or address, as it was given. */
  name: string;
  url: string;
  facts: Facts;
  findings: Finding[];
}
export interface SiteAudit {
  pages: PageAudit[];
  /** Problems between pages, such as a title used twice. */
  findings: Finding[];
}

/** Get a file by its full address. "unknown" means it could not be looked up, which is not the same as missing. */
export type Lookup = (url: string) => Promise<Uint8Array | 'missing' | 'unknown'>;

/** WhatsApp's own limits: developers.facebook.com, "Link previews", read on 1 January 2027. */
const LIMITS = { bytes: 600_000, width: 300, ratio: 4, head: 300 * 1024 };

const short = (url: string) => (url.length > 90 ? `${url.slice(0, 87)}...` : url);
const kb = (bytes: number) => `${Math.round(bytes / 1000)} KB`;

export async function auditPage(name: string, source: string, url: string, lookup: Lookup): Promise<PageAudit> {
  const html = source.replace(/^\uFEFF/, '');
  const findings: Finding[] = [];
  const add = (level: Level, message: string, fix: string) => void findings.push({ level, message, fix });
  const tags = tagsOf(html);
  const all = (key: string) => tags.filter((t) => t.key === key);
  const content = (key: string) => all(key).map((t) => attr(t.el, 'content')?.trim()).find(Boolean);
  const full = (href: string | undefined) => (href && URL.canParse(href, url) ? new URL(href, url).href : undefined);
  const exists = async (href: string, what: string) => {
    const address = full(href);
    if (!address) return void add('error', `${what} has an address that cannot be read: ${short(href)}`, 'Correct the address.');
    const data = await lookup(address);
    if (data === 'missing') add('error', `${what} points to a file that does not exist: ${short(href)}`, 'Add the file, or correct the address.');
    return typeof data === 'string' ? undefined : data;
  };

  const title = all('title').map((t) => textOf(t.el)).find(Boolean);
  const description = content('meta:description');
  const hidden = /noindex/i.test(content('meta:robots') ?? '') || /(^|\/)(404|500)$/.test(new URL(url).pathname);
  const canonicals = all('link:canonical').map((t) => attr(t.el, 'href')).filter((h): h is string => Boolean(h));
  const icons = all('link:icon').map((t) => ({ href: attr(t.el, 'href') ?? '', type: attr(t.el, 'type') ?? '' })).filter((i) => i.href);
  const facts: Facts = {
    title, description,
    shareTitle: content('meta:og:title') ?? content('meta:twitter:title') ?? title,
    shareDescription: content('meta:og:description') ?? content('meta:twitter:description') ?? description,
    image: full(content('meta:og:image') ?? content('meta:og:image:url') ?? content('meta:twitter:image') ?? content('meta:twitter:image:src')),
    icon: full((icons.find((i) => /svg/.test(i.type) || /\.svg(\?|$)/.test(i.href)) ?? icons.at(-1))?.href) ?? full('/favicon.ico'),
    language: attr(tags.find((t) => t.key === 'html')?.el, 'lang'),
    canonical: full(canonicals[0]),
    ...(hidden && { hidden }),
  };

  // Icons and the manifest matter on every page.
  for (const href of new Set(icons.map((i) => i.href))) await exists(href, 'An icon');
  if (!icons.length) {
    const fallback = await lookup(new URL('/favicon.ico', url).href);
    if (typeof fallback === 'string') add('warning', 'There is no icon for browser tabs and search results.', 'Add a favicon and link to it.');
  }
  const apple = all('link:apple-touch-icon').map((t) => attr(t.el, 'href')).filter((h): h is string => Boolean(h));
  for (const href of new Set(apple)) await exists(href, 'The iPhone icon');
  if (!apple.length) add('tip', 'There is no icon for iPhone home screens.', 'Add an apple-touch-icon of 180 by 180 pixels.');
  const manifests = [...new Set(all('link:manifest').map((t) => attr(t.el, 'href')).filter((h): h is string => Boolean(h)))];
  if (manifests.length > 1) add('warning', `The page names ${manifests.length} different web manifests, and browsers use only the first.`, `Keep one of ${manifests.join(', ')}.`);
  if (manifests[0]) {
    const data = await exists(manifests[0], 'The web manifest');
    if (data) await auditManifest(toText(data), new URL(manifests[0], url).href, lookup, add);
  }
  const colours = all('meta:theme-color').filter((t) => !attr(t.el, 'media'));
  if (colours.length > 1) add('tip', `The browser colour (theme-color) is set ${colours.length} times.`, 'Keep one, or give each a media attribute for light and dark.');
  for (const { el } of all('jsonld')) {
    try {
      JSON.parse(textOf(el));
    } catch (e) {
      add('error', `The structured data is not valid JSON, so search engines skip it: ${(e as Error).message}`, 'Correct the JSON-LD block.');
    }
  }
  if (hidden) return { name, url, facts, findings };

  if (!title) add('error', 'The page has no title.', 'Add a <title>.');
  else if (title.length > 60) add('tip', `The title has ${title.length} characters, and search results cut off near 60.`, 'Put the important words first, or shorten it.');
  if (all('title').length > 1) add('warning', `The page has ${all('title').length} titles.`, 'Keep one <title>.');
  if (!description) add('warning', 'There is no description, so search engines and apps pick their own text.', 'Add a meta description of one or two sentences.');
  else if (description.length > 160) add('tip', `The description has ${description.length} characters, and search results cut off near 160.`, 'Shorten it, or put the important part first.');
  if (!facts.language) add('tip', 'The page does not say which language it is in.', 'Add lang to the <html> tag, such as <html lang="en">.');

  if (new Set(canonicals).size > 1) add('warning', 'The page names more than one canonical address, so search engines may ignore them all.', 'Keep one canonical link.');
  else if (!canonicals.length) add('tip', 'There is no canonical address.', 'Add one, so that copies of the page with other addresses count as this page.');
  const shared = content('meta:og:url');
  if (shared && facts.canonical && full(shared) !== facts.canonical) add('warning', `og:url (${short(shared)}) and the canonical address (${short(facts.canonical)}) differ.`, 'Make them the same.');

  for (const key of new Set(tags.map((t) => t.key).filter((k) => /^meta:(og:(title|description|type|url|image)|twitter:(card|title|description|image)|description)$/.test(k)))) {
    const values = new Set(all(key).map((t) => attr(t.el, 'content')?.trim()));
    // Several pictures are allowed. Several of anything else is a mistake.
    if (values.size > 1 && key !== 'meta:og:image') add('warning', `${key.slice(5)} is there ${all(key).length} times with different text.`, 'Keep one of them.');
  }
  const pictures = all('meta:og:image').length;
  if (pictures > 1 && all('meta:og:image:width').length === 1) add('warning', `There are ${pictures} share images but one set of dimensions.`, 'Put the width and height straight after the picture they belong to, or keep one picture.');

  const last = Math.max(0, ...tags.filter((t) => /^meta:og:(title|description|image|url)$/.test(t.key)).map((t) => t.el.sourceCodeLocation!.endOffset));
  if (new TextEncoder().encode(html.slice(0, last)).length > LIMITS.head) add('warning', 'The share tags come after the first 300 KB of the page, where WhatsApp stops reading.', 'Move them to the top of the <head>.');

  await auditImage({ content, full, facts, lookup, add });
  return { name, url, facts, findings };
}

type Add = (level: Level, message: string, fix: string) => void;

async function auditManifest(text: string, url: string, lookup: Lookup, add: Add) {
  let manifest: { icons?: { src?: string }[] };
  try {
    manifest = JSON.parse(text);
  } catch {
    return add('error', 'The web manifest is not valid JSON, so browsers ignore it.', 'Correct the file.');
  }
  const icons = (Array.isArray(manifest?.icons) ? manifest.icons : []).map((i) => i?.src).filter((s): s is string => Boolean(s));
  if (!icons.length) add('warning', 'The web manifest lists no icons, so Android has none for the home screen.', 'Add icons of 192 and 512 pixels to it.');
  for (const src of new Set(icons)) if (URL.canParse(src, url) && (await lookup(new URL(src, url).href)) === 'missing') add('error', `The web manifest points to an icon that does not exist: ${short(src)}`, 'Add the file, or correct the address.');
}

async function auditImage({ content, full, facts, lookup, add }: { content(key: string): string | undefined; full(href?: string): string | undefined; facts: Facts; lookup: Lookup; add: Add }) {
  const given = content('meta:og:image') ?? content('meta:og:image:url');
  if (!given) {
    add('warning', facts.image ? 'Only X gets a share image. Other apps read og:image, which is missing.' : 'There is no share image, so links to this page look bare.', 'Add an og:image of 1200 by 630 pixels.');
    if (!facts.image) return;
  } else if (!/^https?:\/\//i.test(given)) {
    add('error', `The share image has no full address (${short(given)}), and many apps cannot find it.`, 'Write the whole address, starting with https://.');
  } else if (/^http:/i.test(given)) add('tip', 'The share image uses http, which some apps refuse.', 'Use https.');
  if (given && !content('meta:twitter:card')) add('tip', 'X is not told to show a large picture.', 'Add twitter:card with the value summary_large_image.');

  const data = await lookup(facts.image!);
  if (data === 'missing') return add('error', `The share image does not exist: ${short(facts.image!)}`, 'Add the file, or correct the address.');
  if (data === 'unknown') return;
  const size = imageSize(data);
  if (!size) {
    const svg = /^\s*(<\?xml|<svg|<!doctype svg)/i.test(toText(data.subarray(0, 300)));
    return add('error', svg ? 'The share image is an SVG, which apps do not show.' : 'The share image is not a PNG, JPEG, GIF or WebP file.', 'Use a PNG or JPEG.');
  }
  const { width, height } = size;
  facts.imageSize = { width, height, bytes: data.length };
  if (data.length > LIMITS.bytes) add('warning', `The share image is ${kb(data.length)}. WhatsApp asks for less than 600 KB.`, 'Save it as a JPEG, or make it smaller.');
  if (width < LIMITS.width) add('warning', `The share image is only ${width} pixels wide. WhatsApp asks for 300 or more.`, 'Use a picture of 1200 by 630 pixels.');
  else if (width < 600) add('tip', `The share image is ${width} pixels wide, so most apps show it small.`, 'Use a picture of 1200 by 630 pixels.');
  if (width / height > LIMITS.ratio) add('warning', 'The share image is more than four times as wide as it is tall, which WhatsApp does not accept.', 'Use a picture of 1200 by 630 pixels.');
  const [w, h] = [Number(content('meta:og:image:width')), Number(content('meta:og:image:height'))];
  if (w && h && (w !== width || h !== height)) add('warning', `The tags say the share image is ${w} by ${h}, but it is ${width} by ${height}.`, 'Correct og:image:width and og:image:height.');
}

/** The address of a site that is only known from its files: from the config, or from what its pages say. */
function addressOf(pages: Map<string, string>): string {
  for (const [name, html] of pages) {
    for (const { key, el } of tagsOf(html)) {
      const href = key === 'link:canonical' ? attr(el, 'href') : key === 'meta:og:url' ? attr(el, 'content') : undefined;
      if (!href || !/^https?:\/\//.test(href) || !URL.canParse(href)) continue;
      // The page's own path comes off the end, which leaves the folder the site lives in.
      const { origin, pathname } = new URL(href);
      const path = fileToPath(name).replace(/\/$/, '');
      const shown = decodePath(pathname).replace(/(index)?(\.html?)?\/?$/i, '');
      return origin + (shown.endsWith(path) ? shown.slice(0, shown.length - path.length) : '') + '/';
    }
  }
  return 'https://your-site.example/';
}

/** Check pages that belong together. Redirect pages are left out, as nobody sees them. */
export async function auditSite(pages: Map<string, string>, lookup: Lookup, urlOf: (name: string) => string): Promise<SiteAudit> {
  const audits: PageAudit[] = [];
  const known = new Map<string, ReturnType<Lookup>>();
  // Pages share most of their files, so each is looked up once.
  const once: Lookup = (url) => {
    const address = url.replace(/#.*$/, '');
    if (!known.has(address)) known.set(address, lookup(address));
    return known.get(address)!;
  };
  for (const [name, html] of pages) if (!redirects(html)) audits.push(await auditPage(name, html, urlOf(name), once));
  const findings: Finding[] = [];
  for (const [field, what] of [['title', 'title'], ['description', 'description']] as const) {
    const groups = new Map<string, string[]>();
    for (const { name, facts } of audits) if (facts[field] && !facts.hidden) groups.set(facts[field], [...(groups.get(facts[field]) ?? []), name]);
    for (const [text, names] of groups) {
      if (names.length > 1) findings.push({ level: 'warning', message: `${names.length} pages have the same ${what}, "${text.length > 60 ? `${text.slice(0, 57)}...` : text}": ${names.slice(0, 3).join(', ')}${names.length > 3 ? ` and ${names.length - 3} more` : ''}.`, fix: `Give each page its own ${what}.` });
    }
  }
  return { pages: audits, findings };
}

/** Check a site from its files. `read` gets paths inside the site and returns nothing for files that are not there. */
export async function auditFiles(pages: Map<string, string>, read: (path: string) => Promise<Uint8Array | undefined>, address?: string): Promise<SiteAudit> {
  const base = address ?? addressOf(pages);
  const root = new URL(base);
  const lookup: Lookup = async (url) => {
    const at = new URL(url);
    if (at.origin !== root.origin) return 'unknown';
    const path = decodePath(at.pathname);
    // Files outside the site's folder belong to another site on the same host.
    if (!path.startsWith(root.pathname)) return 'unknown';
    return (await read(path.slice(root.pathname.length))) ?? 'missing';
  };
  return auditSite(pages, lookup, (name) => base + encodeURI(fileToPath(name).slice(1)));
}
