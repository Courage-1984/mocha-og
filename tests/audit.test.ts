import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { createServer, type Server } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import sharp from 'sharp';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { auditFiles } from '../src/audit/index.js';
import { inject } from '../src/build.js';
import { checkAddress, checkFolder, describeAudit } from '../src/cli/check.js';
import { resolveConfig } from '../src/config/load.js';

const picture = (width: number, height: number) => sharp({ create: { width, height, channels: 3, background: '#336699' } }).png().toBuffer();
const html = (head: string, lang = ' lang="en"') => `<!doctype html>\n<html${lang}>\n<head>\n${head}\n</head>\n<body></body>\n</html>\n`;
const GOOD = '<title>Fine</title><meta name="description" content="A good page."><link rel="canonical" href="https://a.example/"><link rel="icon" href="/icon.png"><link rel="apple-touch-icon" href="/icon.png"><meta property="og:image" content="https://a.example/share.png"><meta name="twitter:card" content="summary_large_image">';

async function audit(pages: Record<string, string>, files: Record<string, Uint8Array | string> = {}, address?: string) {
  const all: Record<string, Uint8Array | string> = { 'icon.png': await picture(180, 180), 'share.png': await picture(1200, 630), ...files };
  return auditFiles(new Map(Object.entries(pages)), async (path) => (all[path] === undefined ? undefined : Buffer.from(all[path] as string)), address);
}
const messages = async (head: string, files?: Record<string, Uint8Array | string>) => (await audit({ 'index.html': html(head) }, files)).pages[0]!.findings.map((f) => `${f.level}: ${f.message}`);

describe('checking a page', () => {
  it('finds nothing wrong with a good page, and says what it shows', async () => {
    const { pages, findings } = await audit({ 'index.html': html(GOOD) });
    expect([...pages[0]!.findings, ...findings]).toEqual([]);
    expect(pages[0]!.facts).toMatchObject({ shareTitle: 'Fine', shareDescription: 'A good page.', image: 'https://a.example/share.png', icon: 'https://a.example/icon.png', imageSize: { width: 1200, height: 630 } });
  });

  it.each([
    ['a missing picture', GOOD.replace('share.png', 'gone.png'), 'error: The share image does not exist'],
    ['a relative picture', GOOD.replace('https://a.example/share.png', '/share.png'), 'error: The share image has no full address'],
    ['no picture', GOOD.replace(/<meta property="og:image"[^>]*>/, ''), 'warning: There is no share image'],
    ['a picture only for X', GOOD.replace('property="og:image"', 'name="twitter:image"'), 'warning: Only X gets a share image'],
    ['a small picture', GOOD.replace('share.png', 'small.png'), 'warning: The share image is only 200 pixels wide'],
    ['a strip', GOOD.replace('share.png', 'strip.png'), 'warning: The share image is more than four times as wide'],
    ['an SVG picture', GOOD.replace('share.png', 'art.svg'), 'error: The share image is an SVG'],
    ['a heavy picture', GOOD.replace('share.png', 'heavy.png'), 'warning: The share image is '],
    ['wrong dimensions', `${GOOD}<meta property="og:image:width" content="800"><meta property="og:image:height" content="600">`, 'warning: The tags say the share image is 800 by 600, but it is 1200 by 630'],
    ['two manifests', `${GOOD}<link rel="manifest" href="/a.json"><link rel="manifest" href="/b.json">`, 'warning: The page names 2 different web manifests'],
    ['a manifest with a lost icon', `${GOOD}<link rel="manifest" href="/a.json">`, 'error: The web manifest points to an icon that does not exist: lost.png'],
    ['broken structured data', `${GOOD}<script type="application/ld+json">{"a":}</script>`, 'error: The structured data is not valid JSON'],
    ['a lost icon', GOOD.replace('rel="icon" href="/icon.png"', 'rel="icon" href="/lost.ico"'), 'error: An icon points to a file that does not exist: /lost.ico'],
    ['no icon', GOOD.replace('<link rel="icon" href="/icon.png">', ''), 'warning: There is no icon'],
    ['two share titles', `${GOOD}<meta property="og:title" content="A"><meta property="og:title" content="B">`, 'warning: og:title is there 2 times'],
    ['two canonicals', `${GOOD}<link rel="canonical" href="https://a.example/b">`, 'warning: The page names more than one canonical'],
    ['og:url that differs', `${GOOD}<meta property="og:url" content="https://a.example/b">`, 'warning: og:url (https://a.example/b) and the canonical'],
    ['tags that come too late', `<style>${'a{}'.repeat(110_000)}</style>${GOOD}`, 'warning: The share tags come after the first 300 KB'],
    ['no title', GOOD.replace('<title>Fine</title>', ''), 'error: The page has no title'],
  ])('points out %s', async (_, head, message) => {
    const heavy = await sharp({ create: { width: 1200, height: 630, channels: 3, background: '#fff', noise: { type: 'gaussian', mean: 128, sigma: 60 } } }).png().toBuffer();
    const files = { 'small.png': await picture(200, 200), 'strip.png': await picture(1500, 300), 'art.svg': '<svg xmlns="http://www.w3.org/2000/svg"/>', 'heavy.png': heavy, 'a.json': '{"icons":[{"src":"lost.png"}]}', 'b.json': '{}' };
    const found = (await messages(head, files)).filter((m) => !m.startsWith('tip'));
    expect(found.some((m) => m.startsWith(message)), found.join('\n')).toBe(true);
    expect(found.length, found.join('\n')).toBeLessThanOrEqual(2);
  });

  it('asks only for icons on hidden pages, skips redirects, and compares pages', async () => {
    const { pages, findings } = await audit({
      '404.html': html('<link rel="icon" href="/icon.png">'),
      'old.html': html('<meta http-equiv="refresh" content="0;url=/">'),
      'index.html': html(GOOD),
      'about.html': html(GOOD.replace('href="https://a.example/"', 'href="https://a.example/about"')),
    });
    expect(pages.map((p) => p.name)).toEqual(['404.html', 'index.html', 'about.html']);
    expect(pages[0]!.findings.filter((f) => f.level !== 'tip')).toEqual([]);
    expect(findings.map((f) => f.message)).toEqual(['2 pages have the same title, "Fine": index.html, about.html.', '2 pages have the same description, "A good page.": index.html, about.html.']);
  });

  it('does not call a file missing when it cannot know', async () => {
    const other = GOOD.replace('https://a.example/share.png', 'https://cdn.example/share.png');
    expect(await messages(other)).toEqual([]);
    const folder = await audit({ 'index.html': html(GOOD.replaceAll('https://a.example/', 'https://u.example/repo/').replaceAll('href="/icon.png"', 'href="/repo/icon.png"')) });
    expect(folder.pages[0]!.findings).toEqual([]);
  });
});

describe('the check command', () => {
  let dir: string;
  let server: Server;
  let base: string;
  beforeAll(async () => {
    dir = await mkdtemp(join(tmpdir(), 'mocha-og-'));
    await writeFile(join(dir, 'l.svg'), '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><circle cx="5" cy="5" r="4" fill="#7c4a2d"/></svg>');
    const share = await picture(1200, 630);
    server = createServer((request, response) => {
      const send = (type: string, body: string | Buffer, status = 200) => { response.writeHead(status, { 'content-type': type }); response.end(body); };
      const page = (title: string) => send('text/html', html(`<title>${title}</title><meta property="og:image" content="${base}/share.png"><link rel="icon" href="/nope.ico">`));
      if (request.url === '/') page('Home');
      else if (request.url === '/two') page('Two');
      else if (request.url === '/share.png') send('image/png', share);
      else if (request.url === '/robots.txt') send('text/plain', `User-agent: *\nSitemap: ${base}/index.xml\n`);
      else if (request.url === '/index.xml') send('application/xml', `<sitemapindex><sitemap><loc>${base}/pages.xml</loc></sitemap><sitemap><loc>https://elsewhere.example/x.xml</loc></sitemap></sitemapindex>`);
      else if (request.url === '/pages.xml') send('application/xml', `<urlset><url><loc>${base}/</loc></url><url><loc>${base}/two</loc></url><url><loc>${base}/broken</loc></url><url><loc>https://elsewhere.example/</loc></url></urlset>`);
      else if (request.url === '/big') { response.writeHead(200, { 'content-type': 'text/html' }); const part = Buffer.alloc(1024 * 1024, 'a'); const more = (n: number): void => void (n && !response.destroyed ? response.write(part, () => more(n - 1)) : response.end()); more(12); }
      else if (request.url === '/file') send('application/pdf', 'x');
      else send('text/html', 'Not here', 404);
    });
    await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
    base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  });
  afterAll(async () => { server.close(); await rm(dir, { recursive: true, force: true }); });

  it('is happy with a site that inject has just been over', async () => {
    const site = join(dir, 'site');
    await mkdir(join(site, 'about'), { recursive: true });
    for (const [file, title] of [['index.html', 'Home'], ['about/index.html', 'About'], ['404.html', 'Gone']]) await writeFile(join(site, file!), html(`<title>${title}</title><meta name="description" content="About ${title}.">`));
    const config = await resolveConfig({ site: { name: 'S', url: 'https://u.example/repo/' }, logo: 'l.svg', social: { banners: false } }, dir);
    await inject(config, site);
    const result = await checkFolder(site);
    expect([...result.pages.flatMap((p) => p.findings), ...result.findings]).toEqual([]);
    expect(describeAudit(result)).toBe('Checked 3 pages: 0 errors, 0 warnings, 0 tips.');
  });

  it('checks a live page, or every page in the sitemap of that site only', async () => {
    const one = await checkAddress(base);
    expect(one.pages).toHaveLength(1);
    expect(one.pages[0]!.facts.imageSize).toMatchObject({ width: 1200, height: 630 });
    const text = describeAudit(one);
    expect(text).toContain('Title        Home');
    expect(text).toContain('error: An icon points to a file that does not exist: /nope.ico');
    const all = await checkAddress(base, { all: true });
    expect(all.pages.map((p) => p.facts.title)).toEqual(['Home', 'Two']);
    expect(all.findings.map((f) => f.message)).toEqual([`${base}/broken answers with error 404.`]);
    expect((await checkAddress(base, { all: true, max: 1 })).pages).toHaveLength(1);
  });

  it('prints nothing that could mislead a terminal', async () => {
    const { pages, findings } = await audit({ 'index.html': html(GOOD.replace('Fine', 'Nice\u001b[2J\u001b]0;x\u0007 \u202egnp')) });
    const text = describeAudit({ pages, findings });
    expect(text).toContain('Title        Nice [2J ]0;x');
    expect(text).not.toMatch(/[\u0000-\u0009\u000b-\u001f\u007f-\u009f\u202e]/);
  });

  it('gives up politely on what it cannot read', async () => {
    await expect(checkAddress(`${base}/gone`)).rejects.toThrow(/error 404/);
    await expect(checkAddress(`${base}/file`)).rejects.toThrow(/not a web page/);
    await expect(checkAddress(`${base}/big`)).rejects.toThrow(/larger than 10 MB/);
    await expect(checkAddress('http://127.0.0.1:9/')).rejects.toThrow(/could not be reached/);
    await expect(checkFolder(join(dir, 'nothing'))).rejects.toThrow(/not found/);
  });
});
