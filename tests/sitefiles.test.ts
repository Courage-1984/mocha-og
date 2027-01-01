import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { build, inject } from '../src/build.js';
import { resolveConfig } from '../src/config/load.js';
import { looksOurs, siteFiles } from '../src/meta/sitefiles.js';
import { toBytes } from '../src/util.js';

let dir: string;
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'mocha-og-'));
  await mkdir(join(dir, 'dist'));
  await writeFile(join(dir, 'l.svg'), '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><circle cx="5" cy="5" r="4" fill="#7c4a2d"/></svg>');
});
afterEach(() => rm(dir, { recursive: true, force: true }));

const page = (head: string) => `<!doctype html>\n<html>\n<head>\n${head}\n</head>\n<body></body>\n</html>\n`;
const config = (extra: object = {}) => resolveConfig({ site: { name: 'S', url: 'https://a.example', description: 'About S.' }, logo: 'l.svg', social: { banners: false, square: false }, ...extra }, dir);
const put = (files: Record<string, string>) => Promise.all(Object.entries(files).map(([name, text]) => writeFile(join(dir, 'dist', name), text)));
const read = (name: string) => readFile(join(dir, 'dist', name), 'utf8').catch(() => undefined);

describe('sitemap, robots.txt and llms.txt', () => {
  it('lists each page once by its canonical address, with real dates only', async () => {
    const files = siteFiles(await config({
      siteFiles: { llms: true },
      pages: [
        { path: '/', title: 'Home', description: 'Hi\nthere' },
        { path: '/a', title: 'A & [B]', canonical: 'https://a.example/a?x=1&y=2', datePublished: '2026-01-02', dateModified: '2026-02-03' },
        { path: '/copy', title: 'Copy', canonical: 'https://a.example/' },
        { path: '/away', title: 'Away', canonical: 'https://b.example/' },
      ],
    }));
    const map = files.get('sitemap.xml')!;
    expect([...map.matchAll(/<loc>(.*?)<\/loc>/g)].map((m) => m[1])).toEqual(['https://a.example/', 'https://a.example/a?x=1&#38;y=2']);
    expect(map.match(/<lastmod>/g)).toHaveLength(1);
    expect(map).toContain('<lastmod>2026-02-03</lastmod>');
    expect(files.get('robots.txt')).toBe('User-agent: *\nAllow: /\n\nSitemap: https://a.example/sitemap.xml\n');
    expect(files.get('llms.txt')).toContain('- [A & B](https://a.example/a?x=1&y=2)');
    expect(files.get('llms.txt')).toContain('- [Home](https://a.example/): Hi there');
  });

  it('leaves out robots.txt for a site in a folder, and whatever is switched off', async () => {
    const pages = [{ path: '/', title: 'Home' }];
    const folder = siteFiles(await config({ site: { name: 'S', url: 'https://u.example/repo/' }, pages }));
    expect([...folder.keys()]).toEqual(['sitemap.xml']);
    expect([...siteFiles(await config({ siteFiles: { sitemap: false }, pages })).entries()]).toEqual([['robots.txt', 'User-agent: *\nAllow: /\n']]);
    expect(siteFiles(await config()).size).toBe(0);
  });

  it('puts them at the top of the site even when other files are served from a folder', async () => {
    const c = await config({ publicPath: '/static/', pages: [{ path: '/', title: 'Home' }] });
    const { files } = await build(c);
    expect(files).toEqual(expect.arrayContaining(['root/sitemap.xml', 'root/robots.txt', 'public/favicon.ico']));
    await put({ 'index.html': page('<title>Home</title>') });
    await inject(c, join(dir, 'dist'));
    expect(await read('sitemap.xml')).toContain('https://a.example/');
    expect(await read('static/favicon.ico')).toBeDefined();
    expect(await read('static/sitemap.xml')).toBeUndefined();
  });

  it('leaves hidden and error pages out, and adds new pages on the next run', async () => {
    await put({ 'index.html': page('<title>Home</title>'), '404.html': page('<title>Gone</title>'), 'secret.html': page('<title>S</title><meta name="robots" content="noindex">') });
    await inject(await config(), join(dir, 'dist'));
    expect((await read('sitemap.xml'))!.match(/<loc>/g)).toHaveLength(1);
    await put({ 'new.html': page('<title>New</title>') });
    await inject(await config(), join(dir, 'dist'));
    expect(await read('sitemap.xml')).toContain('https://a.example/new');
  });

  it('never replaces a robots.txt of the site, even with --force, and says what to add', async () => {
    const own = 'User-agent: *\nDisallow: /private/\n';
    await put({ 'index.html': page('<title>Home</title>'), 'robots.txt': own });
    const { warnings } = await inject(await config(), join(dir, 'dist'), { force: true });
    expect(await read('robots.txt')).toBe(own);
    expect(warnings.join('\n')).toContain('Add this line to it: Sitemap: https://a.example/sitemap.xml');
    await put({ 'robots.txt': `${own}Sitemap: https://a.example/sitemap.xml\n` });
    expect((await inject(await config(), join(dir, 'dist'))).warnings.join()).not.toContain('Add this line');
  });

  it('does not overwrite its own robots.txt after someone added a rule', async () => {
    await put({ 'index.html': page('<title>Home</title>') });
    await inject(await config(), join(dir, 'dist'));
    const edited = `${await read('robots.txt')}Disallow: /private/\n`;
    await put({ 'robots.txt': edited });
    await inject(await config(), join(dir, 'dist'), { force: true });
    expect(await read('robots.txt')).toBe(edited);
    expect([looksOurs('robots.txt', toBytes(edited)), looksOurs('robots.txt', toBytes('User-agent: *\nAllow: /\n'))]).toEqual([false, true]);
  });

  it('keeps a sitemap the site already has and points to it', async () => {
    await put({ 'index.html': page('<title>Home</title>'), 'sitemap-0.xml': '<urlset/>', 'sitemap-index.xml': '<sitemapindex/>' });
    const { warnings } = await inject(await config(), join(dir, 'dist'));
    expect(await read('sitemap.xml')).toBeUndefined();
    expect(await read('robots.txt')).toContain('Sitemap: https://a.example/sitemap-index.xml');
    expect(warnings.join('\n')).toContain("Kept the site's own sitemap-index.xml");
  });
});
