import sharp from 'sharp';
import { describe, expect, it } from 'vitest';
import { auditFiles } from '../src/audit/index.js';
import { facesOf, isPackedVariable } from '../src/fonts/index.js';
import { injectHead, scanHtml } from '../src/html/index.js';
import { encodeIco } from '../src/icons/ico.js';
import { loadLogo, trim } from '../src/logo.js';
import { shades } from '../src/palette/color.js';
import { extractColors, resolvePalette } from '../src/palette/index.js';
import { imageSize, place } from '../src/pixels.js';
import { BANNERS } from '../src/social/sizes.js';
import { h, type CardContext } from '../src/social/types.js';
import { Report } from '../src/util.js';
import { bitmapLogo, drawPixels, mono, parseSvg } from '../src/svg.js';
import { at, config, drawing, files, flat, make } from './helpers/engine.js';

// Small things that no test noticed when they were broken on purpose.
const home = { path: '/', title: 'Home', description: 'D' };
const plain = { banners: false, square: false };

describe('colours', () => {
  it('ignores the soft, see-through edges of a logo', async () => {
    const source = Buffer.from(drawing(100, 100, '<rect width="100" height="60" fill="#0066cc"/><rect y="60" width="100" height="40" fill="#cc0000" fill-opacity="0.3"/>')).toString();
    expect((await extractColors({ source, color: parseSvg(source) })).map((c) => c.hex)).toEqual(['#0066cc']);
    // The same in a picture, where the colours have to be counted.
    files.set('edges.png', new Uint8Array(await sharp(Buffer.from(source), { density: 500 }).resize(600, 600).png().toBuffer()));
    expect((await extractColors(await loadLogo(await config({ logo: 'edges.png' }), new Report()))).map((c) => c.hex)).toEqual(['#0066cc']);
  });

  it('makes even steps from light to dark', () => {
    const lightness = (hex: string) => [1, 3, 5].reduce((n, i) => n + parseInt(hex.slice(i, i + 2), 16), 0) / 765;
    const all = shades('#808080');
    expect(Object.keys(all)).toEqual(['50', '100', '200', '300', '400', '500', '600', '700', '800', '900', '950']);
    expect(Object.values(all).map((hex) => Number(lightness(hex).toFixed(2)))).toEqual([0.97, 0.93, 0.86, 0.77, 0.66, 0.55, 0.44, 0.36, 0.27, 0.2, 0.11]);
  });

  it('paints a picture logo in any one colour', () => {
    const logo = bitmapLogo({ data: new Uint8Array([9, 9, 9, 255, 0, 0, 0, 0, 200, 0, 0, 255, 0, 0, 0, 0]), width: 2, height: 2 });
    expect([...drawPixels(mono(logo, '#123456'), { width: 2 }).data.slice(0, 8)]).toEqual([0x12, 0x34, 0x56, 255, 0, 0, 0, 0]);
  });
});

describe('limits', () => {
  const page = (head: string) => `<!doctype html><html lang="en"><head><title>Fine</title><meta name="description" content="D"><link rel="canonical" href="https://a.example/"><link rel="icon" href="/i.png"><link rel="apple-touch-icon" href="/i.png">${head}</head><body></body></html>`;
  const look = async (pages: Record<string, string>, width = 1200) => {
    const picture = await flat(width, Math.round(width / 1.9), '#345678');
    return auditFiles(new Map(Object.entries(pages)), async () => picture);
  };
  const share = '<meta property="og:image" content="https://a.example/s.png"><meta name="twitter:card" content="summary_large_image">';
  const messages = async (head: string, width?: number) => (await look({ 'index.html': page(head) }, width)).pages[0]!.findings.map((f) => f.message).join();

  it('accepts what is exactly on a limit', async () => {
    expect(await messages(share, 299)).toContain('only 299 pixels wide');
    expect(await messages(share, 300)).toContain('is 300 pixels wide, so most apps show it small');
    expect(await messages(share, 599)).toContain('so most apps show it small');
    expect(await messages(share, 600)).toBe('');
    const same = (n: number) => look(Object.fromEntries(['a', 'b', 'c', 'd'].slice(0, n).map((k) => [`${k}.html`, page(share)])));
    expect((await same(3)).findings[0]!.message).toBe('3 pages have the same title, "Fine": a.html, b.html, c.html.');
    expect((await same(4)).findings[0]!.message).toBe('4 pages have the same title, "Fine": a.html, b.html, c.html and 1 more.');
  });

  it('asks nothing but icons of a page that is hidden from search engines', async () => {
    const { pages } = await look({ 'index.html': '<title></title><meta name="robots" content="noindex, follow"><link rel="icon" href="/i.png"><link rel="apple-touch-icon" href="/i.png">' });
    expect(pages[0]).toMatchObject({ facts: { hidden: true }, findings: [] });
  });

  it('warns about contrast just below the limit, with the number', async () => {
    const warnings = async (text: string) => { const report = new Report(); const settings = await config({ colors: { theme: '#000000', background: '#ffffff', text } }); await resolvePalette(settings, await loadLogo(settings, new Report()), report); return report.warnings; };
    expect(await warnings('#767676')).toEqual([]);
    expect(await warnings('#777777')).toEqual(['Low contrast: text #777777 on background #ffffff is 4.48:1, below 4.5:1.']);
  });

  it('warns about a logo picture under 512 pixels only', async () => {
    for (const size of [511, 512]) files.set(`${size}.png`, await flat(size, size, '#345678'));
    const warnings = async (logo: string) => { const report = new Report(); await loadLogo(await config({ logo }), report); return report.warnings.join(); };
    expect(await warnings('511.png')).toContain('is only 511x511');
    expect(await warnings('512.png')).not.toContain('is only');
  });
});

describe('sizes', () => {
  it('keeps to the sizes that platforms and systems ask for', async () => {
    expect(BANNERS).toMatchObject({ 'linkedin-personal': { width: 1584, height: 396 }, 'linkedin-company': { width: 1512, height: 256 }, x: { width: 1500, height: 500, safe: { width: 1200, height: 340 } }, youtube: { width: 2560, height: 1440, safe: { width: 1544, height: 423 } }, 'google-business': { width: 1024, height: 576, safe: { width: 820, height: 460 } } });
    const names = [...(await make({ icons: { preset: 'full' } }, (n) => /\d+x\d+\.png$/.test(n))).made.keys()].map((n) => n.replace('public/', ''));
    const of = (start: string) => names.filter((n) => n.startsWith(start)).map((n) => Number(/(\d+)x\1\.png$/.exec(n)?.[1])).filter(Boolean).sort((a, b) => a - b);
    expect(of('favicon-')).toEqual([16, 32, 48, 64, 96, 128, 256]);
    expect(of('apple-touch-icon-')).toEqual([57, 60, 72, 76, 114, 120, 144, 152]);
  });

  it('writes an icon file the way Windows reads it', () => {
    const view = new DataView(encodeIco([{ size: 16, png: new Uint8Array(3) }, { size: 256, png: new Uint8Array(5) }]).buffer);
    expect([6, 7, 22, 23].map((i) => view.getUint8(i))).toEqual([16, 16, 0, 0]);
    expect([view.getUint16(10, true), view.getUint16(12, true), view.getUint16(26, true), view.getUint16(28, true)]).toEqual([1, 32, 1, 32]);
  });

  it('refuses a replacement that is right in one direction only', async () => {
    files.set('tall.png', await flat(192, 200, '#ff0000'));
    files.set('broad.png', await flat(200, 192, '#ff0000'));
    for (const name of ['tall.png', 'broad.png']) await expect(make({ overrides: { 'icon-192.png': name } }, 'icon-192.png')).rejects.toThrow('must be 192x192');
  });

  it('gives your own card a picture of 1200 pixels at most', async () => {
    files.set('large.png', await flat(2000, 1000, '#345678'));
    let width = 0;
    const brand = (ctx: CardContext) => { width = imageSize(Buffer.from(ctx.image!.split(',')[1]!, 'base64'))!.width; return h('div', { width: 9, height: 9 }, 'x'); };
    await make({ social: { ...plain, templates: { brand } }, pages: [{ ...home, image: 'large.png' }] }, 'og/index.jpg');
    expect(width).toBe(1200);
  });
});

describe('files', () => {
  it('does not take any file that starts with FF for a JPEG', () => {
    expect(imageSize(new Uint8Array([0xff, 0, 0xff, 0xc0, 0, 11, 8, 0, 9, 0, 9, 1, 1]))).toBeUndefined();
    expect(imageSize(new Uint8Array([0, 0xd8, 0xff, 0xc0, 0, 11, 8, 0, 9, 0, 9, 1, 1]))).toBeUndefined();
  });

  it('reads every axis of a variable font', () => {
    // Only the tables that are looked at: head, cmap and fvar with two axes.
    const font = new Uint8Array(300);
    const view = new DataView(font.buffer);
    view.setUint32(0, 0x10000);
    view.setUint16(4, 3);
    [['cmap', 200, 4], ['fvar', 100, 56], ['head', 210, 54]].forEach(([tag, offset, length], i) => { font.set(Buffer.from(tag as string), 12 + i * 16); view.setUint32(20 + i * 16, offset as number); view.setUint32(24 + i * 16, length as number); });
    view.setUint16(104, 16);
    view.setUint16(108, 2);
    view.setUint16(110, 20);
    [['opsz', 14, 20, 32], ['wght', 100, 400, 900]].forEach(([tag, ...values], i) => { font.set(Buffer.from(tag as string), 116 + i * 20); values.forEach((v, k) => view.setInt32(120 + i * 20 + k * 4, (v as number) * 65536)); });
    expect(facesOf(font)[0]!.axes).toEqual([{ tag: 'opsz', min: 14, normal: 20, max: 32 }, { tag: 'wght', min: 100, normal: 400, max: 900 }]);
  });

  it('lays a half see-through picture over another', () => {
    const canvas = { data: new Uint8Array([200, 100, 0, 255]), width: 1, height: 1 };
    place(canvas, { data: new Uint8Array([0, 0, 102, 102]), width: 1, height: 1 }, 0, 0);
    expect([...canvas.data]).toEqual([120, 60, 102, 255]);
  });

  it('cuts a picture logo at the right place', async () => {
    files.set('corner.png', new Uint8Array(await sharp({ create: { width: 800, height: 800, channels: 4, background: '#0000' } }).composite([{ input: Buffer.from(await flat(200, 100, '#ff0000')), left: 500, top: 60 }]).png().toBuffer()));
    const { width, height, data } = trim((await loadLogo(await config({ logo: 'corner.png' }), new Report())).color).bitmap!;
    // It works on a grid of 256 steps, here 3 pixels each, and leaves one step of room.
    expect([width - 200, height - 100].every((extra) => extra >= 0 && extra <= 15), `${width} by ${height}`).toBe(true);
    expect([...data.subarray((50 * width + 100) * 4, (50 * width + 100) * 4 + 4)]).toEqual([255, 0, 0, 255]);
  });

  it('passes over the parts of a JPEG that look like a size', () => {
    const size = (marker: number) => [0xff, marker, 0, 11, 8, 0, 123, 1, 65, 1, 1, 0x11, 0];
    for (const other of [0xc4, 0xc8, 0xcc]) expect(imageSize(new Uint8Array([0xff, 0xd8, 0xff, other, 0, 9, 8, 0, 9, 0, 9, 1, 1, ...size(0xc0)]))).toEqual({ type: 'jpeg', width: 321, height: 123 });
    for (const marker of [0xc0, 0xc1, 0xc2, 0xcf]) expect(imageSize(new Uint8Array([0xff, 0xd8, ...size(marker)]))).toMatchObject({ width: 321 });
  });

  it('reads past tables with unusual names in a packed font', () => {
    const font = (...tables: number[]) => { const data = new Uint8Array(48 + tables.length); data.set(Buffer.from('wOF2')); data[13] = 2; data.set(tables, 48); return data; };
    // 63 means that four letters with the name follow. 47 is the table that makes a font variable.
    expect(isPackedVariable(font(63, 65, 66, 67, 68, 5, 47, 5))).toBe(true);
    expect(isPackedVariable(font(63, 47, 47, 47, 47, 5, 0, 5))).toBe(false);
    // Outlines (10) and their index (11) have a second length, unless they are marked as left alone.
    for (const table of [10, 11]) {
      expect(isPackedVariable(font(table, 5, 1, 47, 5))).toBe(true);
      expect(isPackedVariable(font(table | 192, 5, 47, 5))).toBe(true);
    }
  });
});

describe('tags', () => {
  it('says when an article was changed', async () => {
    const made = await make({ pages: [{ ...home, type: 'article', datePublished: '2026-01-02', dateModified: '2026-02-03' }] }, 'none');
    expect(made.text('head/index.html')).toContain('<meta property="article:modified_time" content="2026-02-03">');
    expect(made.text('head/index.html')).toContain('<meta property="article:published_time" content="2026-01-02">');
  });

  it('replaces what is in the head and ours to write, and nothing else', () => {
    const page = '<html><head><meta name="viewport" content="v"><meta property="og:title" content="Old"></head><body><p>x</p><meta property="og:title" content="In the body"></body></html>';
    const { html } = injectHead(page, [{ key: 'meta:og:title', html: '<meta property="og:title" content="New">' }], { replace: true });
    expect(html).toContain('content="v"');
    expect(html).not.toContain('"Old"');
    expect(html).toContain('<meta property="og:title" content="In the body">');
  });

  it('takes only the name of the site off a share title', async () => {
    const title = async (text: string) => scanHtml(new Map([['a.html', `<title>${text}</title>`]]), await config(), new Report())[0]!.page.shareTitle;
    expect(await title('A title that is longer than the name')).toBeUndefined();
    expect(await title('A title | Bean There')).toBe('A title');
    expect(await title('| Bean There')).toBeUndefined();
  });

  it('shows warnings in the overview, and each picture in its place', async () => {
    const text = (await make({ logo: 'wide.svg', pages: [home] }, /^(og|icon-192|logos\/logo\.)/)).text('preview.html');
    expect(text).toContain('<h2>Warnings</h2><ul><li>The logo is');
    const cards = text.slice(text.indexOf('Share cards'));
    expect(cards.slice(0, cards.indexOf('<h2>', 20))).not.toContain('icon-192');
    expect((await make({ pages: [home] }, 'icon-192.png')).text('preview.html')).not.toContain('Warnings');
  });

  it('starts its block at the beginning of a line', () => {
    const { html } = injectHead('<!doctype html>\n<html>\n  <head>\n    <title>T</title>\n  </head>\n</html>', [{ key: 'x', html: '<x>' }]);
    expect(html).toContain('</title>\n<!-- mocha-og:start -->\n<x>\n<!-- mocha-og:end -->\n  </head>');
  });

  it('mentions in the overview that there are no cards without pages', async () => {
    expect((await make({ pages: [] }, 'none')).text('preview.html')).toContain('No pages configured.');
    expect((await make({ pages: [home] }, 'og/index.png')).text('preview.html')).not.toContain('No pages configured.');
  });
});

describe('cards', () => {
  /** Columns and rows of the picture that hold a colour. */
  const reach = ({ data, info }: { data: Buffer; info: { width: number; height: number } }, test: (r: number, g: number, b: number) => boolean) => {
    let [left, right, top, bottom] = [info.width, -1, info.height, -1];
    for (let y = 0; y < info.height; y++) for (let x = 0; x < info.width; x++) {
      const i = (y * info.width + x) * 4;
      if (test(data[i]!, data[i + 1]!, data[i + 2]!)) { left = Math.min(left, x); right = Math.max(right, x); top = Math.min(top, y); bottom = Math.max(bottom, y); }
    }
    return { left, right, top, bottom };
  };
  const white = (r: number, g: number, b: number) => Math.min(r, g, b) > 240;

  it('gives a wide logo most of the panel beside the text', async () => {
    const made = await make({ logo: 'wide.svg', social: { ...plain, style: 'split' }, pages: [home] }, 'og/index.png');
    const panel = await sharp(made.file('og/index.png')).extract({ left: 744, top: 0, width: 456, height: 630 }).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
    const { left, right } = reach(panel, white);
    expect(right - left).toBeGreaterThan(330);
    expect(right - left).toBeLessThan(370);
  });

  it('rounds the tile behind a wide logo a little', async () => {
    files.set('two-wide.svg', drawing(500, 100, '<path d="M5 10h245v80H5z" fill="#ffffff"/><path d="M250 10h245v80H250z" fill="#777777"/>'));
    const picture = await (await make({ logo: 'two-wide.svg', colors: { background: '#ffffff', theme: '#102030' }, social: plain, pages: [home] }, 'og/index.png')).pixels('og/index.png');
    const dark = (x: number, y: number) => at(picture, x, y)[0]! < 60;
    const tile = reach(picture, (r, g, b) => Math.max(r, g, b) < 14);
    expect(dark(tile.left + 2, tile.top + 2)).toBe(false);
    expect(dark(tile.left + 20, tile.top + 2)).toBe(true);
  });

  it('keeps the whole width for the text when nothing is beside it', async () => {
    const title = 'Words that fill the whole width of a square share image';
    const made = await make({ social: { banners: false }, pages: [{ ...home, title }] }, 'og/index-square.png');
    const { left, right } = reach(await made.pixels('og/index-square.png'), (r, g, b) => Math.max(r, g, b) < 30);
    expect(left).toBeGreaterThanOrEqual(72);
    expect(right).toBeGreaterThan(850);
    expect(right).toBeLessThanOrEqual(1008);
  });
});
