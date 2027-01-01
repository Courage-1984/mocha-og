import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { join, resolve, sep } from 'node:path';
import { auditFiles, auditSite, type Finding, type Level, type Lookup, type SiteAudit } from '../audit/index.js';
import { readHtml } from '../build.js';
import { CONFIG_NAMES, loadConfig } from '../config/load.js';
import { decodeHtml, MochaError, Report, toText } from '../util.js';

export async function checkFolder(dir: string, configFile?: string): Promise<SiteAudit> {
  // A config is not needed, but it knows the address of the site.
  const config = configFile || CONFIG_NAMES.some((n) => existsSync(n)) ? await loadConfig(configFile) : undefined;
  const report = new Report();
  const pages = await readHtml(dir, report, config ?? { root: dir, output: 'mocha-og-output' });
  if (!pages.size) throw new MochaError(`No HTML pages in ${dir}.`);
  const inside = resolve(dir) + sep;
  const read = async (path: string) => {
    const file = resolve(dir, path);
    return file.startsWith(inside) ? readFile(file).catch(() => undefined) : undefined;
  };
  const audit = await auditFiles(pages, read, config?.site.url);
  for (const message of report.warnings) audit.findings.push({ level: 'warning', message, fix: 'Save the page as UTF-8.' });
  return audit;
}

const HTML_LIMIT = 10 * 1024 * 1024;
const FILE_LIMIT = 20 * 1024 * 1024;
const HEADERS = { 'user-agent': 'Mozilla/5.0 (compatible; mocha-og)', accept: '*/*' };

/** Download a file, but never more than a limit and never for long. */
async function load(url: string, limit: number): Promise<{ status: number; url: string; type: string; data: Uint8Array }> {
  const response = await fetch(url, { headers: HEADERS, redirect: 'follow', signal: AbortSignal.timeout(20_000) });
  const parts: Uint8Array[] = [];
  let size = 0;
  for await (const part of (response.body ?? []) as AsyncIterable<Uint8Array>) {
    if ((size += part.length) > limit) throw new MochaError(`${url} is larger than ${limit / 1024 / 1024} MB.`);
    parts.push(part);
  }
  return { status: response.status, url: response.url || url, type: response.headers.get('content-type') ?? '', data: Buffer.concat(parts) };
}

const lookup: Lookup = async (url) => {
  if (!/^https?:/.test(url)) return 'unknown';
  try {
    const { status, type, data } = await load(url, FILE_LIMIT);
    if (status === 404 || status === 410) return 'missing';
    // Many sites answer every unknown address with their home page.
    if (status >= 400) return 'unknown';
    return /text\/html/i.test(type) ? 'missing' : data;
  } catch {
    return 'unknown';
  }
};

/** Page addresses in a sitemap, including those in the sitemaps it lists. Only from the same site. */
async function sitemapPages(start: string, max: number): Promise<string[]> {
  const { origin } = new URL(start);
  const text = async (url: string) => load(url, HTML_LIMIT).then((r) => (r.status < 400 ? toText(r.data) : ''), () => '');
  const named = [...(await text(`${origin}/robots.txt`)).matchAll(/^\s*sitemap:\s*(\S+)/gim)].map((m) => m[1]!);
  const queue = [...new Set([...named, new URL('sitemap.xml', start).href, `${origin}/sitemap.xml`])];
  const pages = new Set<string>();
  for (let i = 0; i < Math.min(queue.length, 20) && pages.size < max; i++) {
    if (!URL.canParse(queue[i]!) || new URL(queue[i]!).origin !== origin) continue;
    const xml = await text(queue[i]!);
    const found = [...xml.matchAll(/<loc>\s*(?:<!\[CDATA\[)?\s*([^<\]\s]+)/gi)].map((m) => m[1]!.replaceAll('&amp;', '&')).filter((u) => URL.canParse(u) && new URL(u).origin === origin);
    if (/<sitemapindex/i.test(xml)) queue.push(...found.filter((u) => !queue.includes(u)));
    else for (const u of found) pages.add(new URL(u).href);
  }
  return [...pages];
}

export async function checkAddress(address: string, { all = false, max = 50 }: { all?: boolean; max?: number } = {}): Promise<SiteAudit> {
  if (!URL.canParse(address)) throw new MochaError(`${address} is not an address.`);
  const notes: Finding[] = [];
  const pages = new Map<string, string>();
  const fetchPage = async (url: string, must: boolean) => {
    try {
      const page = await load(url, HTML_LIMIT);
      if (page.status >= 400) throw new MochaError(`${url} answers with error ${page.status}.`);
      if (!/html/i.test(page.type)) throw new MochaError(`${url} is not a web page.`);
      const html = decodeHtml(page.data) ?? new TextDecoder('windows-1252').decode(page.data);
      pages.set(page.url, html);
    } catch (e) {
      const error = e as Error & { cause?: { code?: string } };
      const message = e instanceof MochaError ? e.message : error.name === 'TimeoutError' ? `${url} took longer than 20 seconds.` : `${url} could not be reached${error.cause?.code ? ` (${error.cause.code})` : ''}.`;
      if (must) throw new MochaError(message);
      notes.push({ level: 'error', message, fix: 'Correct the page, or take it out of the sitemap.' });
    }
  };
  await fetchPage(address, true);
  if (all) {
    const first = [...pages.keys()][0]!;
    const listed = await sitemapPages(first, max);
    if (!listed.length) notes.push({ level: 'warning', message: 'No sitemap was found, so only one page was checked.', fix: 'Add a sitemap.xml.' });
    const rest = listed.filter((u) => u !== first && u !== address);
    if (rest.length >= max) notes.push({ level: 'tip', message: `Only the first ${max} pages were checked.`, fix: 'Use --max to check more.' });
    const queue = rest.slice(0, max - 1);
    await Promise.all(Array.from({ length: 4 }, async () => {
      for (let url = queue.shift(); url; url = queue.shift()) await fetchPage(url, false);
    }));
  }
  const audit = await auditSite(pages, lookup, (name) => name);
  return { ...audit, findings: [...notes, ...audit.findings] };
}

const WORDS: Record<Level, string> = { error: 'error', warning: 'warning', tip: 'tip' };

/** Text from a website may hold codes that move the cursor or hide lines in a terminal. */
const printable = (text: string) => text.replace(/[\u0000-\u001f\u007f-\u009f\u200e\u200f\u202a-\u202e\u2066-\u2069]+/g, ' ');

/** The result as text. Problems that many pages share are listed once. */
export function describeAudit({ pages, findings }: SiteAudit): string {
  const lines: string[] = [];
  const row = (name: string, value?: string) => lines.push(`  ${name.padEnd(12)} ${value || '(none)'}`);
  if (pages.length === 1) {
    const { name, facts } = pages[0]!;
    lines.push(name);
    row('Title', facts.shareTitle);
    row('Description', facts.shareDescription);
    row('Picture', facts.image && `${facts.image}${facts.imageSize ? ` (${facts.imageSize.width} x ${facts.imageSize.height}, ${Math.round(facts.imageSize.bytes / 1000)} KB)` : ''}`);
    row('Icon', facts.icon);
    lines.push('');
  }
  const groups = new Map<string, { finding: Finding; where: string[] }>();
  for (const finding of findings) groups.set(finding.message, { finding, where: [] });
  for (const { name, findings: own } of pages) {
    for (const finding of own) {
      const group = groups.get(finding.message) ?? { finding, where: [] };
      group.where.push(name);
      groups.set(finding.message, group);
    }
  }
  const order: Level[] = ['error', 'warning', 'tip'];
  const sorted = [...groups.values()].sort((a, b) => order.indexOf(a.finding.level) - order.indexOf(b.finding.level));
  for (const { finding, where } of sorted) {
    lines.push(`${WORDS[finding.level]}: ${finding.message}`);
    if (pages.length > 1 && where.length) lines.push(`  on ${where.slice(0, 3).join(', ')}${where.length > 3 ? ` and ${where.length - 3} more` : ''}`);
    lines.push(`  ${finding.fix}`);
  }
  const count = (level: Level) => sorted.filter((g) => g.finding.level === level).length;
  const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;
  lines.push(`${sorted.length ? '\n' : ''}Checked ${plural(pages.length, 'page')}: ${order.map((level) => plural(count(level), level)).join(', ')}.`);
  return lines.map((line) => line.split('\n').map(printable).join('\n')).join('\n');
}
