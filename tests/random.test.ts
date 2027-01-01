import { zipSync } from 'fflate';
import { parse, type DefaultTreeAdapterTypes as T } from 'parse5';
import { beforeAll, describe, expect, it } from 'vitest';
import { auditFiles } from '../src/audit/index.js';
import { isIsoDate } from '../src/config/schema.js';
import { planInject } from '../src/core.js';
import { chooseFonts, fontOfWeight } from '../src/fonts/index.js';
import { attr, injectHead, tagsOf, textOf } from '../src/html/index.js';
import { loadLogo } from '../src/logo.js';
import { buildHead } from '../src/meta/head.js';
import { siteFiles } from '../src/meta/sitefiles.js';
import { parsePalette } from '../src/palette/index.js';
import { imageSize } from '../src/pixels.js';
import { pageSlug } from '../src/social/sizes.js';
import { MochaError, Report, toBytes } from '../src/util.js';
import { unzip } from '../web/src/zip.js';
import { config, files, flat, site } from './helpers/engine.js';
import { collection, variableFont } from './helpers/fonts.js';
import { random } from './helpers/random.js';

const palette = { theme: '#112233', accent: '#445566', background: '#ffffff', text: '#0a0a0a' };
/** Run something many times. Problems may only ever be reported in our own words. */
async function often(times: number, run: (r: ReturnType<typeof random>) => unknown) {
  let fine = 0;
  for (let seed = 1; seed <= times; seed++) {
    try {
      await run(random(seed));
      fine++;
    } catch (e) {
      if (!(e instanceof MochaError) || !e.message) throw new Error(`seed ${seed}: ${(e as Error).stack}`);
    }
  }
  return fine;
}

describe('pages of every shape', () => {
  const PIECES = [
    '<!doctype html>', '<html>', '<html lang="fr">', '<head>', '</head>', '<body>', '</body>', '</html>', '<title>Hi</title>', '<title>', '</title>', '<TITLE>Loud</TITLE>', '<meta name="description" content="D">', "<meta content='x' property=og:title>",
    '<meta property="og:image" content="/a.png">', '<meta property="og:image:width" content="1">', '<meta name="twitter:image" content="b">', '<link rel="icon" href="/i">', '<link rel=canonical href="https://a.example/x">', '<link rel="canonical" href="%E0%A4%A">', '<script type="application/ld+json">{"a":1}</script>',
    '<script>if (a < b) "</head>"</script>', '<style>a{}</style>', '<!-- </head> -->', '<!--', '-->', '<!-- mocha-og:start -->', '<!-- mocha-og:end -->', '<div>', '</div>', '<p>text', '<svg><title>In a drawing</title></svg>', '<template><title>T</title></template>', '<noscript><link rel="icon" href="/n"></noscript>',
    '<meta http-equiv="refresh" content="0">', '<meta name="robots" content="noindex">', '\n', '\r\n', '  ', '\t', '\ufeff', '&amp;', '<', '>', '"', '<textarea><head>', '<base href="/b/">', '<frameset>',
  ];
  const BLOCK = /<!-- mocha-og:start -->(?:(?!<!-- mocha-og:start -->)[\s\S])*?<!-- mocha-og:end -->\r?\n?/g;
  const page = (r: ReturnType<typeof random>) => (r.upTo(3) ? '<!doctype html><html><head>' : '') + Array.from({ length: r.upTo(14) }, () => (r.upTo(9) ? r.pick(PIECES) : r.text())).join('');

  it('only ever adds its own block, and a second run changes nothing', async () => {
    const settings = await config({ pages: [{ path: '/', title: 'Home', description: 'D' }] });
    const tags = buildHead(settings, settings.pages[0]!, palette);
    const fine = await often(4000, (r) => {
      const source = page(r);
      const once = injectHead(source, tags).html;
      expect(once.replace(BLOCK, '')).toBe(source.replace(BLOCK, ''));
      expect(injectHead(once, tags).html).toBe(once);
      const replaced = injectHead(source, tags, { replace: true }).html;
      expect(injectHead(replaced, tags, { replace: true }).html).toBe(replaced);
    });
    expect(fine).toBeGreaterThan(3000);
  });

  it('reads, checks and plans any page without falling over', async () => {
    const settings = await config();
    const fine = await often(700, async (r) => {
      const pages = new Map([['index.html', page(r)], [`${r.pick(['a', 'b/c', '404', 'é'])}.html`, page(r)]]);
      await auditFiles(pages, async () => r.pick([undefined, toBytes(r.text()), toBytes('{"icons":[{"src":"%"}]}')]), r.pick([undefined, 'https://a.example/']));
      await planInject(settings, pages, { replace: r.upTo(2) > 0 }, new Report());
    });
    expect(fine).toBeGreaterThan(650);
  });
});

describe('texts of every kind', () => {
  const elements = (node: T.Node): T.Element[] => [...('tagName' in node ? [node] : []), ...('childNodes' in node ? node.childNodes.flatMap(elements) : [])];
  it('comes back from the tags exactly as it went in', async () => {
    await often(500, async (r) => {
      const [title, description, question, author] = [`T${r.text()}`, r.text(), `Q${r.text()}`, r.text()];
      const settings = await config({ pages: [{ path: '/a', type: 'article', title, description, author, faq: [{ question, answer: 'A' }] }], site: { ...site, name: `S${r.text()}` } });
      const html = `<!doctype html><html><head>${buildHead(settings, settings.pages[0]!, palette).map((t) => t.html).join('\n')}</head></html>`;
      const tags = tagsOf(html);
      // A browser reads line ends and zeros in HTML in its own way.
      const read = (s: string) => s.replace(/\r\n?/g, '\n').replaceAll('\u0000', '\ufffd');
      const content = (key: string) => attr(tags.find((t) => t.key === key)?.el, 'content');
      expect(content('meta:og:title')).toBe(read(title));
      if (description) expect(content('meta:description')).toBe(read(description));
      expect(textOf(tags.find((t) => t.key === 'title')!.el)).toBe(read(title).trim());
      const graph = JSON.parse(textOf(tags.find((t) => t.key === 'jsonld')!.el))['@graph'] as Record<string, any>[];
      expect(graph.find((n) => n['@type'] === 'FAQPage')!.mainEntity[0].name).toBe(question);
      expect(graph.find((n) => n['@type'] === 'Article')!.headline).toBe(title);
      // Nothing got out of its tag.
      expect(new Set(elements(parse(html)).map((e) => e.tagName))).toEqual(new Set(['html', 'head', 'body', 'title', 'meta', 'link', 'script']));
    });
  });

  it('makes names that every computer accepts, and a sitemap that can be read', async () => {
    await often(1500, async (r) => {
      const path = `/${r.text(20)}`;
      const slug = pageSlug(path);
      expect(slug).toMatch(/^[^\u0000-\u001f<>:"\\|?*]+$/);
      expect(slug.split('/').every((part) => part && part !== '.' && part !== '..')).toBe(true);
    });
    await often(150, async (r) => {
      const settings = await config({ pages: [{ path: '/', title: 'Home' }, { path: `/${r.text(20)}`, title: `T${r.text()}` }], siteFiles: { llms: true } });
      const map = siteFiles(settings).get('sitemap.xml')!;
      const places = [...map.matchAll(/<loc>([^<]*)<\/loc>/g)].map((m) => m[1]!);
      expect(places.length).toBeGreaterThan(0);
      for (const place of places) expect(place).not.toMatch(/[<>"]|&(?!#\d+;)/);
    });
  });

  it('knows real dates from others', async () => {
    await often(6000, (r) => {
      const [y, m, d] = [1990 + r.upTo(60), r.upTo(14), r.upTo(33)];
      const value = `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
      expect(isIsoDate(value), value).toBe(m >= 1 && m <= 12 && d >= 1 && d <= new Date(Date.UTC(y, m, 0)).getUTCDate());
      isIsoDate(r.text());
    });
  });
});

describe('damaged files', () => {
  let font: Uint8Array;
  beforeAll(async () => { font = await variableFont(); });

  it('explains damaged logos', async () => {
    const logo = toBytes('<?xml version="1.0"?><!DOCTYPE svg [<!ENTITY a "b">]><svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100" width="100"><defs><linearGradient id="g"><stop stop-color="#f00"/><stop offset="1" stop-color="#00f"/></linearGradient></defs><path d="M5 5h90v90H5z" fill="url(#g)"/><use href="#g"/></svg>');
    const fine = await often(700, async (r) => {
      files.set('odd.svg', r.damage(logo));
      await loadLogo(await config({ logo: 'odd.svg' }), new Report());
    });
    expect(fine).toBeGreaterThan(15);
    const png = await flat(600, 600, '#123456');
    await often(60, async (r) => {
      files.set('odd.png', r.damage(png));
      await loadLogo(await config({ logo: 'odd.png' }), new Report());
    });
  });

  it('explains damaged fonts, and can still read good ones after them', async () => {
    const both = collection([font, font]);
    await often(900, async (r) => {
      const data = r.damage(r.pick([font, both]));
      chooseFonts([{ name: 'odd.ttf', data }]);
      await fontOfWeight(data, r.pick([400, 700]));
    });
    expect((await fontOfWeight(font.slice(), 700)).length).toBeGreaterThan(5000);
  });

  it('explains damaged archives, settings and palettes', async () => {
    const archive = zipSync({ 'a/b.html': toBytes('<title>x</title>'), 'c.txt': new Uint8Array(900) });
    await often(1500, (r) => unzip(r.damage(archive)));
    await often(3000, (r) => parsePalette(r.upTo(9) ? JSON.stringify(r.json()) : r.text()).forEach(({ hex }) => expect(hex).toMatch(/^#[0-9a-f]{6}$/)));
    await often(800, async (r) => { await config(r.json() as object); });
    await often(800, async (r) => { await config({ [r.pick(['site', 'logo', 'pages', 'social', 'icons', 'colors', 'overrides', 'organization', 'siteFiles', 'publicPath'])]: r.json() }); });
  });

  it('reads the size of a picture or gives up, whatever the bytes', async () => {
    const pictures = await Promise.all((['png', 'jpeg', 'webp'] as const).map((type) => flat(30, 20, '#456789', type)));
    await often(5000, (r) => { imageSize(r.damage(r.pick(pictures))); });
  });
});
