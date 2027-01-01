import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { createServer, type ServerResponse } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { auditFiles } from '../src/audit/index.js';
import { checkAddress, checkFolder, describeAudit } from '../src/cli/check.js';
import { flat, make } from './helpers/engine.js';

const html = (head: string, lang = ' lang="en"') => `<!doctype html>\n<html${lang}>\n<head>\n${head}\n</head>\n<body></body>\n</html>\n`;
const DESCRIPTION = '<meta name="description" content="A good page.">';
const GOOD = `<title>Fine</title>${DESCRIPTION}<link rel="canonical" href="https://a.example/"><link rel="icon" href="/icon.png"><link rel="apple-touch-icon" href="/icon.png"><meta property="og:image" content="https://a.example/share.png"><meta name="twitter:card" content="summary_large_image">`;
const audit = async (pages: Record<string, string>, files: Record<string, Uint8Array | string> = {}, address?: string) => {
  const all: Record<string, Uint8Array | string> = { 'icon.png': await flat(180, 180, '#333'), 'share.png': await flat(1200, 630, '#333'), ...files };
  return auditFiles(new Map(Object.entries(pages)), async (path) => (all[path] === undefined ? undefined : Buffer.from(all[path] as string)), address);
};
const found = async (head: string, files?: Record<string, Uint8Array | string>, lang?: string) => (await audit({ 'index.html': html(head, lang) }, files)).pages[0]!.findings.map((f) => `${f.level}: ${f.message}`);

describe('rules', () => {
  it.each([
    ['a long title', GOOD.replace('Fine', 'x'.repeat(61)), 'tip: The title has 61 characters'],
    ['two titles', `${GOOD}<title>Fine</title>`, 'warning: The page has 2 titles.'],
    ['no description', GOOD.replace(DESCRIPTION, ''), 'warning: There is no description'],
    ['a long description', GOOD.replace('A good page.', 'x'.repeat(161)), 'tip: The description has 161 characters'],
    ['an address that cannot be read', GOOD.replace('rel="icon" href="/icon.png"', 'rel="icon" href="http://["'), 'error: An icon has an address that cannot be read: http://['],
    ['no iPhone icon', GOOD.replace('<link rel="apple-touch-icon" href="/icon.png">', ''), 'tip: There is no icon for iPhone'],
    ['a lost manifest', `${GOOD}<link rel="manifest" href="/gone.json">`, 'error: The web manifest points to a file that does not exist'],
    ['a broken manifest', `${GOOD}<link rel="manifest" href="/broken.json">`, 'error: The web manifest is not valid JSON'],
    ['a manifest without icons', `${GOOD}<link rel="manifest" href="/empty.json">`, 'warning: The web manifest lists no icons'],
    ['two browser colours', `${GOOD}<meta name="theme-color" content="#111"><meta name="theme-color" content="#222">`, 'tip: The browser colour (theme-color) is set 2 times.'],
    ['two pictures with one size', `${GOOD}<meta property="og:image" content="https://a.example/icon.png"><meta property="og:image:width" content="1200">`, 'warning: There are 2 share images but one set of dimensions.'],
    ['a picture over http', GOOD.replace('content="https://a', 'content="http://a'), 'tip: The share image uses http'],
    ['no large picture for X', GOOD.replace(/<meta name="twitter:card"[^>]*>/, ''), 'tip: X is not told to show a large picture'],
    ['a picture of an odd kind', GOOD.replace('share.png', 'notes.txt'), 'error: The share image is not a PNG, JPEG, GIF or WebP file.'],
    ['a fairly small picture', GOOD.replace('share.png', 'medium.png'), 'tip: The share image is 400 pixels wide'],
    ['no canonical', GOOD.replace(/<link rel="canonical"[^>]*>/, '<meta property="og:url" content="https://a.example/">'), 'tip: There is no canonical address.'],
  ])('points out %s', async (_, head, message) => {
    const list = await found(head, { 'broken.json': '{', 'empty.json': '{"icons":{}}', 'notes.txt': 'hello', 'medium.png': await flat(400, 210, '#333') });
    expect(list.some((m) => m.startsWith(message)), list.join('\n')).toBe(true);
    expect(list.length, list.join('\n')).toBeLessThanOrEqual(2);
  });

  it('asks for a language, and shortens very long addresses in its messages', async () => {
    expect(await found(GOOD, {}, '')).toEqual(['tip: The page does not say which language it is in.']);
    const long = (await found(GOOD.replace('/icon.png', `/${'a'.repeat(200)}.png`)))[0]!;
    expect(long).toMatch(/a{80,}\.\.\.$/);
    expect(long.length).toBeLessThan(160);
  });

  it('accepts a plain favicon.ico, two colours with their own themes, and a canonical without an address', async () => {
    expect(await found(GOOD.replace('<link rel="icon" href="/icon.png">', ''), { 'favicon.ico': 'x' })).toEqual([]);
    expect(await found(`${GOOD}<meta name="theme-color" media="(prefers-color-scheme: light)" content="#111"><meta name="theme-color" media="(prefers-color-scheme: dark)" content="#222">`)).toEqual([]);
    expect(await found(`<link rel="canonical"><link rel="icon"><link rel="manifest"><link rel="apple-touch-icon">${GOOD}<link rel="manifest" href="/fine.json">`, { 'fine.json': '{"icons":[{"src":"http://["},{"src":"icon.png"},{}]}' })).toEqual([]);
  });

  it('lists the first pages that share a text, and counts the others', async () => {
    const text = 'The same long title on every page of this whole site, all over';
    const { findings } = await audit(Object.fromEntries(['a', 'b', 'c', 'd', 'e'].map((n) => [`${n}.html`, html(`<title>${text}</title>`)])));
    expect(findings[0]!.message).toBe(`5 pages have the same title, "${text.slice(0, 57)}...": a.html, b.html, c.html and 2 more.`);
  });

  it('works out the address of a site from its pages', async () => {
    const url = async (head: string, name = 'about.html') => (await audit({ [name]: html(head) })).pages[0]!.url;
    expect(await url('<link rel="canonical" href="https://a.example/shop/about/">')).toBe('https://a.example/shop/about');
    expect(await url('<meta property="og:url" content="https://b.example/about">')).toBe('https://b.example/about');
    expect(await url('<link rel="canonical" href="https://c.example/other-name">')).toBe('https://c.example/about');
    for (const odd of ['<link rel="canonical" href="/about">', '<link rel="canonical" href="https://[">', '']) expect(await url(odd)).toBe('https://your-site.example/about');
  });

  it('copes with addresses that hold broken codes', async () => {
    expect(await found(GOOD.replace('share.png', '%E0%A4%A.png'))).toEqual(['error: The share image does not exist: https://a.example/%E0%A4%A.png']);
    expect((await audit({ 'index.html': html('<link rel="canonical" href="https://a.example/%E0%A4%A">') })).pages[0]!.url).toBe('https://a.example/%E0%A4%A/');
    const made = await make({ site: { name: 'S', url: 'https://a.example/%E0%A4%A' }, social: { banners: false, square: false }, pages: [{ path: '/', title: 'T' }] }, 'og/index.png');
    expect(made.file('og/index.png').length).toBeGreaterThan(1000);
  });

  it('does not judge files outside the folder of the site', async () => {
    expect((await audit({ 'index.html': html(GOOD.replaceAll('https://a.example/', 'https://a.example/repo/')) })).pages[0]!.findings).toEqual([]);
  });
});

describe('folders and addresses', () => {
  let dir: string;
  let base: string;
  const answers: Record<string, (response: ServerResponse) => void> = {};
  const say = (type: string, body: string | Buffer, status = 200) => (response: ServerResponse) => void response.writeHead(status, { 'content-type': type }).end(body);
  const server = createServer((request, response) => (answers[request.url!] ?? say('text/html', 'no', 404))(response));
  const home = process.cwd();
  beforeAll(async () => {
    dir = await mkdtemp(join(tmpdir(), 'mocha-og-'));
    await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
    base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  });
  afterEach(() => { process.chdir(home); vi.restoreAllMocks(); for (const key of Object.keys(answers)) delete answers[key]; });
  afterAll(async () => { server.close(); await rm(dir, { recursive: true, force: true }); });

  it('uses the address in the config, and reports pages it cannot read', async () => {
    const at = join(dir, 'site');
    await mkdir(at);
    await writeFile(join(at, 'index.html'), html('<title>Home</title><link rel="icon" href="../secret.png">'));
    await writeFile(join(at, 'old.html'), Buffer.from('<title>caf\xe9</title>', 'latin1'));
    await writeFile(join(dir, 'mine.json'), JSON.stringify({ site: { name: 'S', url: 'https://mine.example' }, logo: 'l.svg' }));
    const result = await checkFolder(at, join(dir, 'mine.json'));
    expect(result.pages[0]!.url).toBe('https://mine.example/');
    expect(result.findings.map((f) => f.message)).toEqual(['old.html: skipped, it is not saved as UTF-8.']);
    await mkdir(join(dir, 'none'));
    await expect(checkFolder(join(dir, 'none'))).rejects.toThrow('No HTML pages in');
  });

  it('never reads a file outside the folder, whatever a page asks for', async () => {
    const at = join(dir, 'guarded');
    await mkdir(at);
    await writeFile(join(dir, 'secret.json'), '{"icons":"secret"}');
    await writeFile(join(at, 'index.html'), html(`${GOOD}<link rel="manifest" href="..%2Fsecret.json">`));
    const messages = (await checkFolder(at)).pages[0]!.findings.map((f) => f.message);
    expect(messages).toContain('The web manifest points to a file that does not exist: ..%2Fsecret.json');
  });

  it('knows a lost file from one it may not see', async () => {
    const page = (icon: string) => say('text/html', html(GOOD.replaceAll('/icon.png', icon).replaceAll('https://a.example', base)));
    answers['/share.png'] = say('image/png', Buffer.from(await flat(1200, 630, '#333')));
    answers['/page'] = say('text/html', 'the home page again');
    answers['/broken'] = say('text/plain', 'oops', 500);
    const problems = async (icon: string) => { answers['/'] = page(icon); return (await checkAddress(`${base}/`)).pages[0]!.findings.filter((f) => f.level === 'error').length; };
    expect([await problems('/gone'), await problems('/page')]).toEqual([2, 2]);
    answers['/refused'] = say('text/html', 'no', 400);
    expect(await problems('/refused')).toBe(0);
    expect([await problems('/broken'), await problems('data:image/png;base64,AA'), await problems('http://127.0.0.1:9/x.png')]).toEqual([0, 0, 0]);
  });

  it('reads older pages, empty answers and sitemaps with odd entries', async () => {
    answers['/'] = (response) => void response.writeHead(200, { 'content-type': 'text/html' }).end(Buffer.from('<title>caf\xe9</title>', 'latin1'));
    answers['/none'] = (response) => void response.writeHead(200, { 'content-type': 'text/html' }).end();
    answers['/robots.txt'] = say('text/plain', `Sitemap: not an address\nSitemap: https://elsewhere.example/s.xml\nSitemap: ${base}/s.xml`);
    answers['/s.xml'] = say('application/xml', `<urlset><url><loc>nonsense</loc></url><url><loc><![CDATA[${base}/none?a=1&amp;b=2]]></loc></url></urlset>`);
    answers['/none?a=1&b=2'] = answers['/none'];
    const all = await checkAddress(`${base}/`, { all: true });
    expect(all.pages.map((p) => [p.facts.title, p.url.replace(base, '')])).toEqual([['café', '/'], [undefined, '/none?a=1&b=2']]);
    answers['/robots.txt'] = (response) => void response.destroy();
    expect((await checkAddress(`${base}/`, { all: true })).findings.map((f) => f.message)).toContain('No sitemap was found, so only one page was checked.');
  });

  it('follows an answer without a body, and gives up on a site that is too slow', async () => {
    await expect(checkAddress('http://')).rejects.toThrow('is not an address');
    const closed = createServer();
    await new Promise<void>((done) => closed.listen(0, '127.0.0.1', done));
    const { port } = closed.address() as { port: number };
    await new Promise((done) => closed.close(done));
    await expect(checkAddress(`http://127.0.0.1:${port}/`)).rejects.toThrow('could not be reached (ECONNREFUSED)');
    answers['/'] = (response) => void response.writeHead(204).end();
    await expect(checkAddress(`${base}/`)).rejects.toThrow('is not a web page');
    vi.spyOn(AbortSignal, 'timeout').mockReturnValue(AbortSignal.abort(new DOMException('slow', 'TimeoutError')));
    await expect(checkAddress(`${base}/`)).rejects.toThrow('took longer than 20 seconds');
    vi.restoreAllMocks();
    vi.spyOn(globalThis, 'fetch').mockRejectedValue(new TypeError('no reason given'));
    await expect(checkAddress(`${base}/`)).rejects.toThrow(/could not be reached\.$/);
  });

  it('prints one page in full, and shared problems once', async () => {
    const one = describeAudit(await audit({ 'index.html': html(GOOD.replace('share.png', 'gone.png').replace(DESCRIPTION, '')) }));
    expect(one).toContain('Picture      https://a.example/gone.png\n');
    expect(one).toContain('Description  (none)');
    const many = describeAudit(await audit(Object.fromEntries(['a', 'b', 'c', 'd', 'e'].map((n) => [`${n}.html`, html(`<title>${n}</title>`)]))));
    expect(many.match(/There is no share image/g)).toHaveLength(1);
    expect(many).toContain('  on a.html, b.html, c.html and 2 more');
    expect(describeAudit(await audit(Object.fromEntries(['a', 'b'].map((n) => [`${n}.html`, html(`<title>${n}</title>`)]))))).toContain('  on a.html, b.html\n');
    const two = describeAudit({ pages: [], findings: [{ level: 'tip', message: 'x', fix: 'y' }] });
    expect(two).toBe('tip: x\n  y\n\nChecked 0 pages: 0 errors, 0 warnings, 1 tip.');
  });
});
