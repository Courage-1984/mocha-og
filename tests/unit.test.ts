import sharp from 'sharp';
import { describe, expect, it } from 'vitest';
import { resolveConfig } from '../src/config/load.js';
import { fileToPath, injectHead } from '../src/html/index.js';
import { encodeIco } from '../src/icons/ico.js';
import { MASKABLE_SCALE } from '../src/icons/index.js';
import { buildHead } from '../src/meta/head.js';
import { buildGraph, validateGraph } from '../src/meta/jsonld.js';
import { contrast, readableOn, shades } from '../src/palette/color.js';
import { extractColors, parsePalette } from '../src/palette/index.js';
import { pageSlug } from '../src/social/index.js';
import { compose, mono, parseSvg, rasterize } from '../src/svg.js';
import { Report } from '../src/util.js';

const palette = { theme: '#112233', accent: '#445566', background: '#ffffff', text: '#0a0a0a' };
const site = { name: 'A & B', url: 'https://a.example' };
const pixels = async (svg: string) => sharp(await rasterize(svg)).ensureAlpha().raw().toBuffer({ resolveWithObject: true });

describe('icons', () => {
  it('encodes ICO directory entries that point at the PNG data', () => {
    const images = [16, 256].map((size) => ({ size, png: Buffer.from(`png-${size}`) }));
    const ico = Buffer.from(encodeIco(images));
    expect([ico.readUInt16LE(0), ico.readUInt16LE(2), ico.readUInt16LE(4)]).toEqual([0, 1, 2]);
    expect([ico.readUInt8(6), ico.readUInt8(22)]).toEqual([16, 0]);
    images.forEach(({ png }, i) => {
      const at = 6 + i * 16;
      const [length, offset] = [ico.readUInt32LE(at + 8), ico.readUInt32LE(at + 12)];
      expect(ico.subarray(offset, offset + length)).toEqual(png);
    });
  });

  it('keeps a full-bleed square logo inside the maskable safe circle', async () => {
    const svg = parseSvg('<svg viewBox="0 0 10 10"><rect width="10" height="10" fill="#f00"/></svg>');
    const { data, info } = await pixels(compose(svg, { width: 512, background: '#ffffff', scale: MASKABLE_SCALE }));
    let farthest = 0;
    for (let i = 0; i < data.length; i += 4) {
      if (data[i + 1]! > 200) continue;
      const p = i / 4;
      farthest = Math.max(farthest, Math.hypot((p % info.width) - 255.5, Math.floor(p / info.width) - 255.5));
    }
    expect(farthest).toBeGreaterThan(150);
    expect(farthest).toBeLessThanOrEqual(512 * 0.4);
  });
});

describe('svg', () => {
  it('reads size without a viewBox and rejects files with neither', () => {
    expect(parseSvg("<svg width='20px' height='10'><g/></svg>").box).toEqual([0, 0, 20, 10]);
    expect(() => parseSvg('<svg><g/></svg>')).toThrow(/viewBox/);
    expect(() => parseSvg('hello')).toThrow(/not an SVG/);
  });

  it('turns a gradient into one colour and keeps the shape', async () => {
    const svg = parseSvg(
      '<svg viewBox="0 0 10 10"><defs><linearGradient id="g"><stop stop-color="red"/><stop offset="1" stop-color="blue"/></linearGradient></defs><rect width="5" height="10" fill="url(#g)"/></svg>',
    );
    const { data } = await pixels(compose(mono(svg, '#ffffff'), { width: 10 }));
    const at = (x: number) => [...data.subarray((50 + x) * 4, (50 + x) * 4 + 4)];
    expect(at(1)).toEqual([255, 255, 255, 255]);
    expect(at(8)[3]).toBe(0);
  });
});

describe('palette', () => {
  it('matches WCAG reference contrast values', () => {
    expect(contrast('#000000', '#ffffff')).toBeCloseTo(21, 5);
    expect(contrast('#777777', '#ffffff')).toBeCloseTo(4.48, 2);
    expect(readableOn('#ffff00')).toBe('#0a0a0a');
    expect(readableOn('#000080')).toBe('#ffffff');
  });

  it('orders extracted colours by visible area', async () => {
    const source = '<svg viewBox="0 0 10 10"><rect width="10" height="8" fill="#ff0000"/><rect y="8" width="10" height="2" style="fill: #00f"/></svg>';
    const colors = await extractColors({ source, color: parseSvg(source) });
    expect(colors.map((c) => c.hex)).toEqual(['#ff0000', '#0000ff']);
    expect(colors[0]!.share).toBeCloseTo(0.8, 1);
  });

  it('reads Coolors, design-token and Figma formats', () => {
    expect(parsePalette('https://coolors.co/264653-2a9d8f').map((s) => s.hex)).toEqual(['#264653', '#2a9d8f']);
    expect(parsePalette('https://coolors.co/palette/264653-2a9d8f')).toHaveLength(2);
    expect(() => parsePalette('https://evil.example/264653')).toThrow(/Coolors/);
    expect(parsePalette('{"color":{"brand":{"$value":"#ff0000"},"primary":{"$value":"{color.brand}"}}}')).toEqual([
      { name: 'color.brand', hex: '#ff0000' },
      { name: 'color.primary', hex: '#ff0000' },
    ]);
    const figma = { meta: { variables: { 'V:1': { name: 'brand/primary', valuesByMode: { '1:0': { r: 1, g: 0, b: 0, a: 1 } } } } } };
    expect(parsePalette(JSON.stringify(figma))).toEqual([{ name: 'brand/primary', hex: '#ff0000' }]);
    expect(() => parsePalette('{"a":{"$value":"{b}"},"b":{"$value":"{a}"}}')).toThrow(/No colours/);
  });

  it('makes shades that get darker', () => {
    const lum = Object.values(shades('#08f7bf')).map((s) => contrast(s, '#000000'));
    expect(lum).toEqual([...lum].sort((a, b) => b - a));
  });
});

describe('config', () => {
  it('applies defaults and rejects typos, bad URLs and duplicate pages', async () => {
    const ok = await resolveConfig({ site, logo: 'l.svg', publicPath: '/static' }, '.');
    expect(ok.icons.preset).toBe('lean');
    expect(ok.publicPath).toBe('/static/');
    await expect(resolveConfig({ site, logo: 'l.svg', icon: {} }, '.')).rejects.toThrow(/icon/);
    await expect(resolveConfig({ site: { ...site, url: 'javascript:alert(1)' }, logo: 'l.svg' }, '.')).rejects.toThrow(/http/);
    const pages = [{ path: '/a', title: 'A' }, { path: '/a/', title: 'B' }];
    await expect(resolveConfig({ site, logo: 'l.svg', pages }, '.')).rejects.toThrow(/twice/);
  });

  it('turns paths into safe file names', () => {
    expect(['/', '/a/b/', '/../../etc', '/a b?.html'].map(pageSlug)).toEqual(['index', 'a/b', '-/-/etc', 'a-b']);
    expect(['index.html', 'a/index.html', 'a/b.html'].map(fileToPath)).toEqual(['/', '/a/', '/a/b']);
  });
});

describe('meta', () => {
  const setup = (page: object) =>
    resolveConfig({ site, logo: 'l.svg', pages: [{ path: '/x', title: 'T', ...page }] }, '.').then((config) => ({ config, page: config.pages[0]! }));

  it('escapes text in attributes and JSON-LD', async () => {
    const { config, page } = await setup({ title: '"</script><script>alert(1)</script>' });
    const html = buildHead(config, page, palette).map((t) => t.html).join('\n');
    expect(html).not.toContain('<script>alert');
    expect(html.match(/<\/script>/g)).toHaveLength(1);
    const json = /<script type="application\/ld\+json">([\s\S]*?)<\/script>/.exec(html)![1]!;
    expect(JSON.parse(json)['@graph'][2].name).toBe(page.title);
  });

  it('emits each meta name once', async () => {
    const { config, page } = await setup({ type: 'article', description: 'D', datePublished: '2026-01-01' });
    const metas = buildHead(config, page, palette).map((t) => t.key).filter((k) => k.startsWith('meta:'));
    expect(new Set(metas).size).toBe(metas.length);
  });

  it('describes a free web app', async () => {
    const { config, page } = await setup({ type: 'app', category: 'DesignApplication', price: 0, currency: 'USD', description: 'D' });
    const report = new Report();
    const graph = buildGraph(config, page);
    expect(graph['@graph'].at(-1)).toMatchObject({ '@type': 'WebApplication', applicationCategory: 'DesignApplication', offers: { price: 0, priceCurrency: 'USD' } });
    validateGraph(graph, '/x', report);
    expect(report.warnings).toEqual([]);
    expect(buildHead(config, page, palette).map((t) => t.html)).toContain('<meta property="og:type" content="website">');
  });

  it('links the graph together and reports what is missing', async () => {
    const { config, page } = await setup({ type: 'product' });
    const report = new Report();
    validateGraph(buildGraph(config, page), '/x', report);
    expect(report.warnings).toEqual(['/x: Product has no offers, so it may not get a rich result.']);
  });
});

describe('inject', () => {
  const tags = [
    { key: 'title', html: '<title>New</title>' },
    { key: 'meta:og:title', html: '<meta property="og:title" content="New">' },
    { key: 'jsonld', html: '<script type="application/ld+json">\n{}\n</script>' },
  ];
  const page = (head: string, eol = '\n') => ['<!doctype html>', '<html>', '  <head>', head, '  </head>', '<body><p>Hi</p></body>', '</html>', ''].join(eol);

  it.each([
    ['plain', page('    <title>Old</title>')],
    ['CRLF', page('    <title>Old</title>', '\r\n')],
    ['minified', '<!doctype html><html><head><title>Old</title></head><body>Hi</body></html>'],
    ['with og tag', page('    <meta property="og:title" content="Old">')],
  ])('is idempotent for %s HTML', (_, source) => {
    for (const replace of [false, true]) {
      const once = injectHead(source, tags, { replace }).html;
      expect(once).not.toBe(source);
      expect(injectHead(once, tags, { replace }).html).toBe(once);
    }
  });

  it('keeps existing tags and reports them, or replaces them on request', () => {
    const source = page('    <title>Old</title>');
    const kept = injectHead(source, tags);
    expect(kept.kept).toEqual(['title']);
    expect(kept.html).toContain('<title>Old</title>');
    expect(kept.html).not.toContain('<title>New</title>');
    const replaced = injectHead(source, tags, { replace: true });
    expect(replaced.html).not.toContain('Old');
    expect(replaced.html).toContain('<body><p>Hi</p></body>');
  });

  it('never deletes existing JSON-LD', () => {
    const source = page('<script type="application/ld+json">{"mine":1}</script>');
    expect(injectHead(source, tags, { replace: true }).html).toContain('"mine":1');
  });

  it('ignores svg titles in the body and refuses pages with no head', () => {
    const source = page('').replace('<p>', '<svg><title>Icon</title></svg><p>');
    expect(injectHead(source, tags).kept).toEqual([]);
    expect(() => injectHead('<p>Hi</p>', tags)).toThrow(/head/);
  });
});
