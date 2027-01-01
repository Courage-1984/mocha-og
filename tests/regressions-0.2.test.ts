import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import sharp from 'sharp';
import { describe, expect, it } from 'vitest';
import { build, inject } from '../src/build.js';
import { resolveConfig } from '../src/config/load.js';
import { planInject } from '../src/core.js';
import { loadLogo, lostOn, themedFavicon } from '../src/logo.js';
import { buildHead } from '../src/meta/head.js';
import { BANNERS, shownAddress } from '../src/social/sizes.js';
import { compose, drawPixels, parseSvg, rasterize } from '../src/svg.js';
import { Report } from '../src/util.js';

const palette = { theme: '#112233', accent: '#445566', background: '#ffffff', text: '#0a0a0a' };
const site = { name: 'S', url: 'https://a.example' };
const setup = async (extra: object = {}) => {
  const config = await resolveConfig({ site, logo: 'l.svg', pages: [{ path: '/about', title: 'T', description: 'D' }], ...extra }, '.');
  return { config, tags: buildHead(config, config.pages[0]!, palette) };
};
const LOGO = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><circle cx="5" cy="5" r="4" fill="#7c4a2d"/></svg>';
async function sandbox(run: (dir: string) => Promise<void>) {
  const dir = await mkdtemp(join(tmpdir(), 'mocha-og-'));
  try {
    await writeFile(join(dir, 'l.svg'), LOGO);
    await run(dir);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}
const page = (head: string) => `<!doctype html>\n<html>\n<head>\n${head}\n</head>\n<body></body>\n</html>\n`;

describe('version 0.2 audit', () => {
  const plan = async (html: Record<string, string>, extra: object = {}, options: { replace?: boolean } = {}) =>
    sandboxed(async (dir) => {
      const config = await resolveConfig({ site, logo: 'l.svg', social: { banners: false, square: false }, ...extra }, dir);
      const { config: used, edits } = await planInject(config, new Map(Object.entries(html)), options, new Report());
      return { pages: used.pages, edits, html: Object.fromEntries(edits.map((e) => [e.file, e.html ?? html[e.file]!])) };
    });
  async function sandboxed<T>(run: (dir: string) => Promise<T>): Promise<T> {
    let result: T;
    await sandbox(async (dir) => { result = await run(dir); });
    return result!;
  }

  it('leaves its own output and hidden folders out of a site that is its own project folder', () =>
    sandbox(async (dir) => {
      const config = await resolveConfig({ site, logo: 'l.svg', social: { banners: false, square: false }, pages: [{ path: '/', title: 'Home', description: 'D' }] }, dir);
      await writeFile(join(dir, 'index.html'), page('<title>Home</title>'));
      await mkdir(join(dir, '.cache'));
      await writeFile(join(dir, '.cache/old.html'), page('<title>Old</title>'));
      await build(config);
      const before = await readFile(join(dir, 'mocha-og-output/preview.html'), 'utf8');
      expect((await inject(config, dir)).changed).toEqual(['index.html']);
      expect((await inject(config, dir)).changed).toEqual([]);
      expect(before).not.toContain('mocha-og:start');
      expect(await readFile(join(dir, 'mocha-og-output/preview.html'), 'utf8')).not.toContain('mocha-og:start');
    }));

  it('updates files it made earlier, even after a separate build, but never yours', () =>
    sandbox(async (dir) => {
      const config = (title: string) => resolveConfig({ site, logo: 'l.svg', social: { banners: false, square: false }, pages: [{ path: '/', title, description: 'D' }] }, dir);
      await mkdir(join(dir, 'dist'));
      await writeFile(join(dir, 'dist/index.html'), page('<title>x</title>'));
      await writeFile(join(dir, 'dist/favicon.ico'), 'mine');
      await inject(await config('First'), join(dir, 'dist'));
      const first = await readFile(join(dir, 'dist/og/index.png'));
      await build(await config('Second'));
      const { warnings } = await inject(await config('Second'), join(dir, 'dist'));
      expect(await readFile(join(dir, 'dist/og/index.png'))).not.toEqual(first);
      expect(await readFile(join(dir, 'dist/favicon.ico'), 'utf8')).toBe('mine');
      expect(warnings.filter((w) => w.startsWith('Kept existing'))).toEqual(['Kept existing favicon.ico. Use --force to overwrite it.']);
      await writeFile(join(dir, 'dist/og/index.png'), 'retouched by hand');
      await inject(await config('Third'), join(dir, 'dist'));
      expect(await readFile(join(dir, 'dist/og/index.png'), 'utf8')).toBe('retouched by hand');
    }));

  it('keeps a separate share title when replacing, and on the second run too', async () => {
    const source = page('<title>About us | S</title><meta property="og:title" content="Meet the roasters"><meta property="og:image" content="/old.jpg">');
    const first = await plan({ 'about.html': source }, {}, { replace: true });
    expect(first.html['about.html']).toContain('og:title" content="Meet the roasters"');
    expect(first.html['about.html']).toContain('twitter:title" content="Meet the roasters"');
    expect(first.html['about.html']).not.toContain('old.jpg');
    expect(first.pages[0]).toMatchObject({ title: 'About us | S', shareTitle: 'Meet the roasters' });
    expect((await plan(first.html, {}, { replace: true })).html).toEqual(first.html);
  });

  it('leaves the site name out of scanned share titles, as it has its own tag', async () => {
    const { html } = await plan({ 'about.html': page('<title>About us | S</title>') });
    expect(html['about.html']).toContain('og:title" content="About us"');
  });

  it('takes the language of a page from its html tag', async () => {
    const french = page('<title>Bonjour</title>').replace('<html>', '<html lang="fr">');
    expect((await plan({ 'fr.html': french })).html['fr.html']).toMatch(/og:locale" content="fr_FR"[\s\S]*"inLanguage": "fr-FR"/);
    const english = page('<title>Hi</title>').replace('<html>', '<html lang="en">');
    expect((await plan({ 'a.html': english }, { site: { ...site, locale: 'en_ZA' } })).html['a.html']).toContain('og:locale" content="en_ZA"');
  });

  it('counts tags that ended up in the body, without touching the body', async () => {
    const stray = '<!doctype html>\n<html><head><title>A</title><div>x</div><meta property="og:title" content="Mine"></head><body><script type="application/ld+json">{"mine":1}</script></body></html>\n';
    for (const replace of [false, true]) {
      const { html } = await plan({ 'a.html': stray }, {}, { replace });
      expect(html['a.html']!.match(/property="og:title"/g)).toHaveLength(1);
      expect(html['a.html']!.match(/ld\+json/g)).toHaveLength(1);
      expect(html['a.html']).toContain('<div>x</div><meta property="og:title" content="Mine">');
    }
  });

  it('gives error and hidden pages their icons and nothing else', async () => {
    const { html, pages } = await plan({ 'index.html': page('<title>Home</title>'), '404.html': page('<title>Gone</title>'), 'hidden.html': page('<title>Hidden</title><meta name="robots" content="noindex">') });
    for (const file of ['404.html', 'hidden.html']) {
      expect(html[file]).toContain('rel="icon"');
      expect(html[file]).toContain('rel="manifest"');
      expect(html[file]).not.toMatch(/"og:|canonical|ld\+json/);
    }
    expect(pages.map((p) => p.path)).toEqual(['/']);
  });

  it('names the page field that is wrong', async () => {
    await expect(setup({ pages: [{ path: '/', title: 'x' }, { path: '/b' }] })).rejects.toThrow(/pages\[1\]\.title/);
  });

  it('changes the address of a share image only when the card changes', async () => {
    const image = async (title: string, extra: object = {}) =>
      /og:image" content="([^"]*)"/.exec((await plan({ 'index.html': page('<title>x</title>') }, { pages: [{ path: '/', title, description: 'D', ...extra }] })).html['index.html']!)![1];
    const first = await image('One');
    expect(first).toMatch(/og\/index\.png\?v=\w+$/);
    expect(await image('One', { canonical: 'https://a.example/x' })).toBe(first);
    expect(await image('Two')).not.toBe(first);
  });

  it('adds the author and the price for apps that read them', async () => {
    const { tags } = await setup({ pages: [{ path: '/a', type: 'product', title: 'T', description: 'D', price: 12.5, currency: 'ZAR' }] });
    expect(tags.map((t) => t.html).join('\n')).toMatch(/product:price:amount" content="12.5"[\s\S]*product:price:currency" content="ZAR"/);
    const article = await setup({ pages: [{ path: '/a', type: 'article', title: 'T', description: 'D', author: 'Sam', datePublished: '2026-01-01' }] });
    expect(article.tags.map((t) => t.html)).toContain('<meta name="author" content="Sam">');
  });

  it('puts a logo on a tile where part of it would vanish', () =>
    sandbox(async (dir) => {
      await cp('web/logo.svg', join(dir, 'l.svg'));
      const colors = { theme: '#7a3f22', background: '#fff6ea' };
      const logo = await loadLogo(await resolveConfig({ site, logo: 'l.svg', colors }, dir), new Report());
      expect(lostOn(logo, '#7a3f22')).toBeGreaterThan(0.25);
      expect(lostOn(logo, '#fff6ea')).toBeLessThan(0.25);
      await build(await resolveConfig({ site, logo: 'l.svg', colors, social: { style: 'split', banners: false, square: false }, pages: [{ path: '/', title: 'T', description: 'D' }] }, dir));
      const { data, info } = await sharp(join(dir, 'mocha-og-output/public/og/index.png')).extract({ left: 744, top: 0, width: 456, height: 630 }).raw().toBuffer({ resolveWithObject: true });
      let tile = 0;
      for (let i = 0; i < data.length; i += info.channels) if (data[i] === 0xff && data[i + 1] === 0xf6 && data[i + 2] === 0xea) tile++;
      expect(tile / (info.width * info.height)).toBeGreaterThan(0.08);
    }));

  it('shows a white logo in light browser tabs too', () =>
    sandbox(async (dir) => {
      await writeFile(join(dir, 'l.svg'), LOGO.replace('#7c4a2d', '#ffffff'));
      const svg = themedFavicon(await loadLogo(await resolveConfig({ site, logo: 'l.svg' }, dir), new Report()));
      expect(svg).toContain('prefers-color-scheme:dark');
      const { data } = await sharp(await rasterize(compose(parseSvg(svg.replace(/<style>.*?<\/style>/, '').replace(/<image id="mocha-dark".*?\/>/, '')), { width: 32 }))).raw().toBuffer({ resolveWithObject: true });
      expect([...data.subarray((16 * 32 + 16) * 4, (16 * 32 + 16) * 4 + 4)]).toEqual([0, 0, 0, 255]);
    }));

  it('uses the cover size LinkedIn asks for, and shows the folder of a site that has one', () => {
    expect(BANNERS['linkedin-company']).toMatchObject({ width: 1512, height: 256 });
    expect([shownAddress('https://www.a.example/'), shownAddress('https://u.example/repo/')]).toEqual(['a.example', 'u.example/repo']);
  });

  it('resizes a PNG logo onto a background without specks along its edges', () =>
    sandbox(async (dir) => {
      const cream = [0xf0, 0xe6, 0xd6];
      await writeFile(join(dir, 'l.png'), await sharp(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="900" height="700"><path d="M450 0 900 350 450 700 0 350z" fill="#f0e6d6"/></svg>')).png().toBuffer());
      const logo = await loadLogo(await resolveConfig({ site, logo: 'l.png' }, dir), new Report());
      for (const width of [1024, 180]) {
        const { data } = drawPixels(logo.color, { width, background: '#ffffff', scale: 0.8 });
        // Every pixel is the logo, the white behind it, or a blend of the two.
        for (let i = 0; i < data.length; i++) if (i % 4 < 3 && data[i]! < cream[i % 4]! - 2) throw new Error(`speck ${data[i]} at ${i} of ${width}`);
      }
    }));
});
