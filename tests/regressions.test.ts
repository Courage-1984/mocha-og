import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import sharp from 'sharp';
import { describe, expect, it } from 'vitest';
import { build, inject, validate } from '../src/build.js';
import { resolveConfig } from '../src/config/load.js';
import { injectHead } from '../src/html/index.js';
import { loadLogo, logoFor, themedFavicon } from '../src/logo.js';
import { buildHead } from '../src/meta/head.js';
import { extractColors, parsePalette } from '../src/palette/index.js';
import { compose, parseSvg, rasterize } from '../src/svg.js';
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

describe('sites in a subfolder', () => {
  it('keeps the folder in every URL', async () => {
    for (const url of ['https://u.example/repo', 'https://u.example/repo/']) {
      const { config, tags } = await setup({ site: { ...site, url } });
      expect(config.publicPath).toBe('/repo/');
      const html = tags.map((t) => t.html).join('\n');
      expect(html).toContain('rel="canonical" href="https://u.example/repo/about"');
      expect(html).toContain('https://u.example/repo/og/about.png');
      expect(html).toContain('"@id": "https://u.example/repo/#organization"');
      expect(html).not.toMatch(/u\.example\/(?!repo\/)/);
    }
  });

  it('copies assets to the root of the built folder and scopes the manifest', () =>
    sandbox(async (dir) => {
      await mkdir(join(dir, 'dist'));
      await writeFile(join(dir, 'dist/index.html'), '<!doctype html><html><head><title>Hi</title></head><body></body></html>');
      const config = await resolveConfig({ site: { ...site, url: 'https://u.example/repo/' }, logo: 'l.svg', social: { banners: false } }, dir);
      await inject(config, join(dir, 'dist'));
      const manifest = JSON.parse(await readFile(join(dir, 'dist/site.webmanifest'), 'utf8'));
      expect([manifest.id, manifest.start_url, manifest.scope]).toEqual(['/repo/', '/repo/', '/repo/']);
      expect(manifest.icons[0].src).toBe('/repo/icon-192.png');
    }));
});

const page = (head: string) => `<!doctype html>\n<html>\n<head>\n${head}\n</head>\n<body></body>\n</html>\n`;

describe('existing tags', () => {
  it('never describes the page image with our details', async () => {
    const { tags } = await setup();
    const { html } = injectHead(page('<meta property="og:image" content="/mine.jpg">'), tags);
    expect(html.match(/og:image|twitter:image/g)).toHaveLength(1);
  });

  it('still adds og:image when only the Twitter image exists', async () => {
    const { tags } = await setup();
    const { html } = injectHead(page('<meta name="twitter:image" content="/mine.jpg">'), tags);
    expect(html).toContain('og/about.png');
    expect(html.match(/name="twitter:image/g)).toHaveLength(1);
  });

  it('replaces whole groups, including tags we do not write ourselves', async () => {
    const { tags } = await setup();
    const old = ['<meta property="og:image" content="/old.jpg">', '<meta property="og:image:secure_url" content="/old.jpg">', '<meta name="twitter:image:src" content="/old.jpg">', '<link rel="mask-icon" href="/old.svg">'];
    expect(injectHead(page(old.join('\n')), tags, { replace: true }).html).not.toContain('old');
  });

  it('recognises capitals, split rel values and name/property swaps', async () => {
    const { tags } = await setup();
    const { kept, html } = injectHead(page('<META NAME="Description" CONTENT="x"><link rel="ICON shortcut" href="x"><link rel="apple-touch-icon-precomposed" href="x"><meta name="og:title" content="x">'), tags);
    expect(kept).toEqual(expect.arrayContaining(['meta:description', 'link:icon', 'link:apple-touch-icon', 'meta:og:title']));
    expect(html.match(/og:title/g)).toHaveLength(1);
  });

  it.each([
    ['no head tags', '<!doctype html><title>x</title><p>hi'],
    ['open head only', '<!doctype html><html><head><title>x</title><body><p>hi</p></body></html>'],
    ['empty document', '<!doctype html><html lang="en"><body><p>hi</p></body></html>'],
  ])('injects with %s and can be undone', async (_, source) => {
    const { tags } = await setup();
    const once = injectHead(source, tags).html;
    expect(once).toContain('og:title');
    expect(once.indexOf('og:title')).toBeLessThan(once.indexOf('<p>'));
    expect(injectHead(once, tags).html).toBe(once);
    expect(injectHead(once, []).html.replace(/<!-- mocha-og:(start|end) -->\n/g, '')).toBe(source);
  });

  it('uses a kept canonical for og:url and JSON-LD too', () =>
    sandbox(async (dir) => {
      await mkdir(join(dir, 'dist'));
      await writeFile(join(dir, 'dist/about.html'), page('<title>A</title><link rel="canonical" href="https://a.example/the-real-one">'));
      const config = await resolveConfig({ site, logo: 'l.svg', social: { banners: false, square: false }, pages: [{ path: '/about', title: 'A' }] }, dir);
      for (let i = 0; i < 2; i++) await inject(config, join(dir, 'dist'));
      const html = await readFile(join(dir, 'dist/about.html'), 'utf8');
      expect(html).toContain('og:url" content="https://a.example/the-real-one"');
      expect(html).not.toContain('a.example/about');
    }));

  it('skips redirect pages and merges about.html with about/index.html', () =>
    sandbox(async (dir) => {
      await mkdir(join(dir, 'dist/about'), { recursive: true });
      await writeFile(join(dir, 'dist/about.html'), page('<title>A</title>'));
      await writeFile(join(dir, 'dist/about/index.html'), page('<title>A</title>'));
      await writeFile(join(dir, 'dist/old.html'), page('<title>Moved</title><meta http-equiv="refresh" content="0;url=/about">'));
      const config = await resolveConfig({ site, logo: 'l.svg', social: { banners: false, square: false } }, dir);
      expect((await inject(config, join(dir, 'dist'))).changed).toEqual(['about.html', 'about/index.html']);
    }));
});

describe('files in other encodings', () => {
  it('leaves a page alone when it is not UTF-8, and keeps a byte order mark', () =>
    sandbox(async (dir) => {
      await mkdir(join(dir, 'dist'));
      const latin = Buffer.from(page('<title>Caf\u00e9</title>'), 'latin1');
      await writeFile(join(dir, 'dist/old.html'), latin);
      await writeFile(join(dir, 'dist/index.html'), `\ufeff${page('<title>Caf\u00e9</title>')}`);
      const config = await resolveConfig({ site, logo: 'l.svg', social: { banners: false, square: false } }, dir);
      const { changed, warnings } = await inject(config, join(dir, 'dist'));
      expect(changed).toEqual(['index.html']);
      expect(warnings.join()).toContain('old.html: skipped, it is not saved as UTF-8');
      expect(await readFile(join(dir, 'dist/old.html'))).toEqual(latin);
      expect(await readFile(join(dir, 'dist/index.html'), 'utf8')).toMatch(/^\ufeff<!doctype html>/);
    }));
});

describe('svg input', () => {
  it('ignores commented-out markup', () => {
    expect(parseSvg('<!-- <svg viewBox="0 0 1 1"> --><svg viewBox="0 0 9 9"><g/></svg>').box).toEqual([0, 0, 9, 9]);
  });
  it('converts units and refuses percentages', () => {
    expect(parseSvg('<svg width="1in" height="72pt"><g/></svg>').box).toEqual([0, 0, 96, 96]);
    expect(() => parseSvg('<svg width="100%" height="100%"><g/></svg>')).toThrow(/viewBox/);
  });
  it('copes with an undeclared xlink prefix and Illustrator entities', async () => {
    const svg = '<svg viewBox="0 0 9 9"><defs><g id="q"><path d="M0 0h9v9z"/></g></defs><use xlink:href="#q"/></svg>';
    await expect(rasterize(compose(parseSvg(svg), { width: 9 }))).resolves.toBeTruthy();
    const ai = '<!DOCTYPE svg [ <!ENTITY ns_svg "http://www.w3.org/2000/svg"> ]><svg xmlns="&ns_svg;" viewBox="0 0 9 9"><path d="M0 0h9v9z"/></svg>';
    await expect(rasterize(compose(parseSvg(ai), { width: 9 }))).resolves.toBeTruthy();
  });
});

describe('palette input', () => {
  it('counts shapes that are black by default', async () => {
    const source = '<svg viewBox="0 0 9 9"><rect width="9" height="8"/><rect y="8" width="9" height="1" fill="red"/></svg>';
    expect((await extractColors({ source, color: parseSvg(source) })).map((c) => c.hex)).toEqual(['#000000', '#ff0000']);
  });
  it('accepts a trailing slash, colour-space tokens and Figma aliases', () => {
    expect(parsePalette('https://coolors.co/264653-2a9d8f/')).toHaveLength(2);
    const token = (value: object) => parsePalette(JSON.stringify({ a: { $value: value } }))[0]!.hex;
    expect(token({ colorSpace: 'srgb', components: [1, 0, 0] })).toBe('#ff0000');
    expect(token({ colorSpace: 'hsl', components: [120, 100, 50] })).toBe('#00ff00');
    expect(token({ colorSpace: 'oklch', components: [0.628, 0.2577, 29.23] })).toMatch(/^#f[ef]0[0-3]0[0-3]$/);
    const variables = {
      '1': { name: 'base', valuesByMode: { m: { r: 1, g: 0, b: 0 } } },
      '2': { name: 'primary', valuesByMode: { m: { type: 'VARIABLE_ALIAS', id: '1' } } },
    };
    expect(parsePalette(JSON.stringify({ meta: { variables } })).map((s) => s.hex)).toEqual(['#ff0000', '#ff0000']);
  });
});

describe('config values', () => {
  it.each(['2026-02-31', 'March 4 2026', '2026-13-01'])('rejects the date %s', async (datePublished) => {
    await expect(setup({ pages: [{ path: '/', title: 'x', datePublished }] })).rejects.toThrow(/date/);
  });
  it.each(['2026-02-28', '2026-02-28T10:00:00Z', '2026-02-28T10:00:00+02:00'])('accepts the date %s', async (datePublished) => {
    await expect(setup({ pages: [{ path: '/', title: 'x', datePublished }] })).resolves.toBeTruthy();
  });
  it('rejects unknown and see-through colours early', async () => {
    await expect(setup({ colors: { theme: 'blurple' } })).rejects.toThrow(/theme/);
    await expect(setup({ colors: { theme: 'transparent' } })).rejects.toThrow(/theme/);
  });
});

describe('cards', () => {
  it('fits a long tagged article without cutting it needlessly', () =>
    sandbox(async (dir) => {
      const page = { path: '/', type: 'article' as const, tag: 'Brewing', author: 'A', title: 'A fairly long headline that needs a good two lines or more to fit on a card', description: 'A description that is long enough to need two lines when it is set at the normal size on a card, like this one is.' };
      const { warnings } = await build(await resolveConfig({ site, logo: 'l.svg', social: { banners: false }, pages: [page] }, dir));
      expect(warnings.join()).not.toContain('text was cut');
    }));
});

describe('logos', () => {
  const setupLogo = async (dir: string, svg: string, extra: object = {}) => {
    await writeFile(join(dir, 'l.svg'), svg);
    const config = await resolveConfig({ site, logo: 'l.svg', ...extra }, dir);
    return loadLogo(config, new Report());
  };
  const black = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><circle cx="5" cy="5" r="4"/></svg>';

  it('never swaps a logo that has its own background for a blank block', () =>
    sandbox(async (dir) => {
      const logo = await setupLogo(dir, '<svg viewBox="0 0 10 10"><rect width="10" height="10" fill="#263238"/><circle cx="5" cy="5" r="3" fill="#ffca28"/></svg>');
      for (const background of ['#0a0a0a', '#263238', '#ffffff']) expect(await logoFor(logo, background)).toBe(logo.color);
      expect(themedFavicon(logo)).not.toContain('mocha-dark');
    }));

  it('keeps a detailed logo and matches the background a logo brings along', () =>
    sandbox(async (dir) => {
      const badge = await setupLogo(dir, '<svg viewBox="0 0 10 10"><circle cx="5" cy="5" r="5" fill="#f0e6d6"/><path d="M2 4h6v1H2zM2 6h6v1H2z"/></svg>');
      expect(badge.detailed).toBe(true);
      expect(await logoFor(badge, '#ffffff')).toBe(badge.color);
      await writeFile(join(dir, 'l.svg'), '<svg viewBox="0 0 10 10"><rect width="10" height="10" fill="#fff"/><circle cx="5" cy="5" r="3" fill="#e87a10"/></svg>');
      const { palette: found } = await build(await resolveConfig({ site, logo: 'l.svg', social: { banners: false } }, dir));
      expect(found).toMatchObject({ theme: '#e87a10', background: '#ffffff' });
    }));

  it('keeps a detailed bitmap logo on a background of its own colour', () =>
    sandbox(async (dir) => {
      const lines = Array.from({ length: 9 }, (_, i) => `<path d="M200 ${240 + i * 40}h400v6h-400z"/>`).join('');
      await writeFile(join(dir, 'l.png'), await sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="800" height="800"><path d="M400 0 800 400 400 800 0 400z" fill="#f0e6d6"/>${lines}</svg>`)).png().toBuffer());
      const logo = await loadLogo(await resolveConfig({ site, logo: 'l.png' }, dir), new Report());
      expect(logo.detailed).toBe(true);
      expect(await logoFor(logo, '#f0e6d6')).toBe(logo.color);
    }));

  it('adds a dark favicon only where the logo needs one', () =>
    sandbox(async (dir) => {
      expect(themedFavicon(await setupLogo(dir, LOGO.replace('#7c4a2d', '#00ffff')))).not.toContain('prefers-color-scheme');
      expect(themedFavicon(await setupLogo(dir, black))).toContain('prefers-color-scheme:dark');
    }));

  it('accepts a PNG logo and leaves out the SVG files', () =>
    sandbox(async (dir) => {
      await writeFile(join(dir, 'l.png'), await sharp({ create: { width: 600, height: 600, channels: 4, background: '#00000000' } }).composite([{ input: Buffer.from('<svg width="600" height="600"><circle cx="300" cy="300" r="200" fill="#c2185b"/></svg>') }]).png().toBuffer());
      const config = await resolveConfig({ site, logo: 'l.png', icons: { preset: 'full' }, social: { banners: false }, pages: [{ path: '/', title: 'T', description: 'D' }] }, dir);
      const { files, palette: found } = await build(config);
      expect(found.theme).toBe('#c2185b');
      expect(files.filter((f) => f.endsWith('.svg'))).toEqual([]);
      expect((await validate(config)).errors).toEqual([]);
    }));
});

describe('emoji and scripts', () => {
  it('draws emoji from a local folder and warns without one', () =>
    sandbox(async (dir) => {
      await mkdir(join(dir, 'emoji'));
      await writeFile(join(dir, 'emoji/2764.svg'), '<svg xmlns="http://www.w3.org/2000/svg" width="36" height="36"><rect width="36" height="36" fill="#00ff00"/></svg>');
      const run = async (emoji?: string) => {
        const social = { banners: false, square: false, ...(emoji && { emoji }) };
        const { warnings } = await build(await resolveConfig({ site, logo: 'l.svg', social, pages: [{ path: '/', title: 'We \u2764\ufe0f it', description: 'D' }] }, dir));
        const { data } = await sharp(join(dir, 'mocha-og-output/public/og/index.png')).raw().toBuffer({ resolveWithObject: true });
        return { warnings: warnings.join(), green: data.includes(Buffer.from([0, 255, 0, 255, 0, 255, 0, 255])) || data.includes(Buffer.from([0, 255, 0, 0, 255, 0])) };
      };
      expect(await run()).toMatchObject({ green: false, warnings: expect.stringContaining('@twemoji/svg') });
      expect(await run('emoji')).toEqual({ green: true, warnings: '' });
    }));

  it('reads WOFF2 fallback fonts, lays Hebrew out from the right and flags Noto Sans Arabic', () =>
    sandbox(async (dir) => {
      await cp('node_modules/@fontsource/noto-sans-hebrew/files/noto-sans-hebrew-hebrew-400-normal.woff2', join(dir, 'he.woff2'));
      const run = async (font: string) =>
        (await build(await resolveConfig({ site: { ...site, locale: 'he_IL' }, logo: 'l.svg', social: { banners: false, square: false, fallbackFonts: [font] }, pages: [{ path: '/', title: '\u05e9\u05dc\u05d5\u05dd', description: '\u05e9\u05dc\u05d5\u05dd' }] }, dir))).warnings;
      expect(await run('he.woff2')).toEqual([]);
      // The title is short, so its ink must sit in the right half only.
      const { data, info } = await sharp(join(dir, 'mocha-og-output/public/og/index.png')).extract({ left: 0, top: 160, width: 1200, height: 380 }).greyscale().raw().toBuffer({ resolveWithObject: true });
      let left = info.width;
      for (let i = 0; i < data.length; i += info.channels) if (data[i]! < 128) left = Math.min(left, (i / info.channels) % info.width);
      expect(left).toBeGreaterThan(600);
      expect(left).toBeLessThan(1200);
      await cp(join(dir, 'he.woff2'), join(dir, 'noto-sans-arabic.woff2'));
      expect((await run('noto-sans-arabic.woff2')).join()).toContain('Cairo');
    }));
});

describe('found with random input', () => {
  it('keeps your tags when the end of our own block was removed by hand', async () => {
    const { tags } = await setup();
    const page = '<!doctype html><html><head>\n<!-- mocha-og:start -->\n<meta name="mine" content="1">\n</head><body></body></html>';
    const once = injectHead(page, tags).html;
    const twice = injectHead(once, tags).html;
    expect(twice).toBe(once);
    expect(twice).toContain('<meta name="mine" content="1">');
  });

  it('refuses a logo with a zero byte, which used to end the whole program', () => {
    expect(() => parseSvg('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1 1"><path d="M0 0\u0000"/></svg>')).toThrow('characters that are not text');
  });
});
