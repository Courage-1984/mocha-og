import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import sharp from 'sharp';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { imageSize } from '../src/pixels.js';
import { setPlatform } from '../src/platform/index.js';
import { nodePlatform } from '../src/platform/node.js';
import { BANNERS } from '../src/social/sizes.js';
import { h, img, type CardContext } from '../src/social/types.js';
import { dataUri, toBytes } from '../src/util.js';
import { at, drawing, files, flat, make, memory, noise } from './helpers/engine.js';

const CARD = 'og/index.png';
const plain = { banners: false, square: false };
const home = { path: '/', title: 'Home', description: 'D' };
const same = (a: { file(n: string): Uint8Array }, b: { file(n: string): Uint8Array }, name = CARD) => Buffer.from(a.file(name)).equals(Buffer.from(b.file(name)));
beforeAll(async () => {
  files.set('photo.jpg', await flat(900, 600, '#445566', 'jpeg'));
  files.set('two.svg', drawing(500, 100, '<path d="M5 10h245v80H5z" fill="#ffffff"/><path d="M250 10h245v80H250z" fill="#777777"/>'));
});

describe('details on cards', () => {
  const product = (extra: object, social: object = {}) => make({ social: { ...plain, ...social }, pages: [{ path: '/', type: 'product', title: 'Blend', description: 'D', ...extra }] }, CARD);
  it('shows a price, a button, both or the address', async () => {
    const all = await Promise.all([{}, { price: 24, currency: 'USD' }, { cta: 'Order' }, { price: 24, currency: 'USD', cta: 'Order' }, { price: 24.5, currency: 'USD' }, { type: 'service' }].map((extra) => product(extra)));
    for (let i = 0; i < 5; i++) for (let k = i + 1; k < 5; k++) expect(same(all[i]!, all[k]!), `${i} and ${k}`).toBe(false);
    expect(same(all[0]!, all[5]!)).toBe(true);
    for (const { warnings } of all) expect(warnings.filter((w) => !w.includes('Product has no offers'))).toEqual([]);
  });

  it('puts things on the other side in languages that read from the right', async () => {
    const price = { price: 24, currency: 'USD', cta: 'Order' };
    const ink = async (made: Awaited<ReturnType<typeof product>>) => {
      const { data, info } = await sharp(made.file(CARD)).extract({ left: 0, top: 470, width: 1200, height: 100 }).greyscale().raw().toBuffer({ resolveWithObject: true });
      let sum = 0, n = 0;
      for (let i = 0; i < data.length; i++) if (data[i]! < 140) { sum += i % info.width; n++; }
      return sum / n;
    };
    expect(await ink(await product(price))).toBeLessThan(500);
    expect(await ink(await product({ ...price, locale: 'he_IL' }))).toBeGreaterThan(700);
    const cover = await make({ site: { name: 'Bean', url: 'https://a.example', locale: 'ar_EG', description: 'Hi' } }, 'social/x.png');
    expect(imageSize(cover.file('social/x.png'))).toMatchObject(({ width: BANNERS.x!.width, height: BANNERS.x!.height }));
  });

  it('gives an article its author and date, or the address when it has neither', async () => {
    const article = (extra: object) => make({ social: plain, pages: [{ ...home, type: 'article', ...extra }] }, CARD);
    const [none, author, dated] = await Promise.all([{}, { author: 'Robin' }, { author: 'Robin', datePublished: '2026-03-04' }].map(article));
    expect([same(none!, author!), same(author!, dated!)]).toEqual([false, false]);
  });

  it('fills tall cards and side panels with a picture', async () => {
    const pages = [{ ...home, image: 'photo.jpg' }];
    for (const style of ['clean', 'photo']) {
      const made = await make({ social: { banners: false, style }, pages }, /^og/);
      for (const [name, x, y] of [['og/index.jpg', 1190, 20], ['og/index-square.jpg', 600, 20]] as const) {
        const [r, g, b] = at(await made.pixels(name), x, y) as [number, number, number];
        // The photo is blue-grey, also where it is shaded.
        expect(b - r, `${style} ${name}`).toBeGreaterThan(8);
        expect(g).toBeGreaterThan(r);
      }
    }
  });

  it('keeps small text readable on gradients, or leaves the gradient out', async () => {
    const corner = async (colors: object, background: string) => at(await (await make({ colors, social: { ...plain, background }, pages: [home] }, CARD)).pixels(CARD), 1190, 20);
    expect((await corner({ theme: '#0066cc' }, 'gradient'))[0]).toBeLessThan(245);
    // No step towards this colour leaves enough contrast, so the card stays plain.
    expect(await corner({ theme: '#000000', background: '#808080', text: '#000000' }, 'gradient')).toEqual([128, 128, 128, 255]);
    // Dots in the background colour itself would be invisible, so they take the text colour.
    const { data } = await (await make({ colors: { theme: '#ffffff', background: '#ffffff', text: '#000000' }, social: { ...plain, background: 'dots' }, pages: [home] }, CARD)).pixels(CARD);
    expect(data.some((v, i) => i % 4 === 0 && v > 200 && v < 245)).toBe(true);
  });
});

describe('profile covers', () => {
  it('makes every cover at its size, with a line, without one, and with a wide logo', async () => {
    const [lined, bare, wide, bold] = await Promise.all([
      {}, { site: { name: 'Bean There', url: 'https://a.example' } }, { logo: 'wide.svg' }, { social: { style: 'bold', tagline: 'Another line' } },
    ].map((extra) => make(extra, /^social/)));
    for (const [name, { width, height }] of Object.entries(BANNERS)) {
      for (const made of [lined!, bare!, wide!, bold!]) expect(imageSize(made.file(`social/${name}.png`))).toEqual({ type: 'png', width, height });
      expect(same(lined!, bare!, `social/${name}.png`)).toBe(false);
    }
    expect(imageSize(lined!.file('social/avatar.png'))).toMatchObject({ width: 800, height: 800 });
    // The bold style fills the cover with the main colour.
    expect(at(await bold!.pixels('social/x.png'), 3, 3)).toEqual([0x7c, 0x4a, 0x2d, 255]);
    const wideBare = await make({ logo: 'wide.svg', site: { name: 'S', url: 'https://a.example' } }, 'social/facebook.png');
    expect(same(wideBare, wide!, 'social/facebook.png')).toBe(false);
  });

  it('puts a wide logo on a tile where part of it would vanish', async () => {
    const made = await make({ logo: 'two.svg', colors: { background: '#ffffff', theme: '#102030' }, social: plain, pages: [home] }, CARD);
    const { data, info } = await made.pixels(CARD);
    const row = Array.from({ length: 300 }, (_, x) => data[((108 * info.width) + 72 + x) * 4]!);
    expect(Math.min(...row)).toBeLessThan(40);
  });
});

describe('your own cards', () => {
  it('draws a function, with everything it was promised', async () => {
    let seen: CardContext | undefined;
    const mine = (ctx: CardContext) => { seen = ctx; return h('div', { width: ctx.width, height: ctx.height, backgroundColor: '#00ff00' }, img(ctx.image!, 100, 100)); };
    const made = await make({ social: { ...plain, style: 'bold', templates: { mine, brand: mine } }, pages: [{ ...home, template: 'mine', image: 'photo.jpg' }] }, /^og/);
    expect(at(await made.pixels('og/index.jpg'), 600, 300)[1]).toBeGreaterThan(240);
    expect(seen).toMatchObject({ width: 1200, height: 630, rtl: false, style: 'bold', locale: 'en_US' });
    expect(seen!.image).toMatch(/^data:image\/png/);
    // Other names of a page type can be replaced too, and the address changes with the function.
    const [a, b] = await Promise.all([mine, (ctx: CardContext) => h('div', { width: ctx.width, height: 9 })].map((brand) => make({ social: { ...plain, templates: { brand } }, pages: [{ ...home, image: 'photo.jpg' }] }, 'none')));
    expect(a!.text('head/index.html')).not.toBe(b!.text('head/index.html'));
  });

  it('draws an HTML file with the values filled in', async () => {
    files.set('card.html', toBytes('<style>body{margin:0;background:rgb(1,2,3);color:#fff}</style><h1>{{ page.title }}</h1><p>{{page.nothing}}{{page}}{{page.title.more}}</p>'));
    const made = await make({ social: { ...plain, templates: { mine: 'card.html' } }, pages: [{ ...home, title: '<b>Hi</b>', template: 'mine' }] }, CARD);
    expect(imageSize(made.file(CARD))).toEqual({ type: 'png', width: 1200, height: 630 });
    expect(at(await made.pixels(CARD), 1190, 620)).toEqual([1, 2, 3, 255]);
    await expect(make({ social: { ...plain, templates: { mine: 'gone.html' } }, pages: [{ ...home, template: 'mine' }] }, CARD)).rejects.toThrow('Template not found: gone.html');
    setPlatform({ ...memory, screenshot: undefined });
    await expect(make({ social: { ...plain, templates: { mine: 'card.html' } }, pages: [{ ...home, template: 'mine' }] }, CARD)).rejects.toThrow('only work with the command line tool');
    setPlatform(memory);
  });

  it('unpacks a photo once for all the builds that use it', async () => {
    files.set('kept.jpg', await flat(900, 600, '#665544', 'jpeg'));
    let unpacked = 0;
    setPlatform({ ...memory, decode: (data) => { unpacked++; return memory.decode(data); } });
    const draw = (title: string) => make({ social: { banners: false }, pages: [{ ...home, title, image: 'kept.jpg' }, { ...home, path: '/b', image: 'kept.jpg' }] }, /^og/);
    await draw('One');
    const first = unpacked;
    const { pixels } = await draw('Two');
    setPlatform(memory);
    expect([first <= 2, unpacked - first]).toEqual([true, 0]);
    const [r, , b] = at(await pixels('og/index.jpg'), 1190, 300) as [number, number, number];
    expect(r - b).toBeGreaterThan(20);
  });

  it('explains names it does not know, pages that clash and pictures it cannot read', async () => {
    await expect(make({ social: { ...plain, templates: { mine: 'x.html' } }, pages: [{ ...home, template: 'yours' }] })).rejects.toThrow('unknown template "yours". Known: brand, article, product, mine.');
    await expect(make({ pages: [{ ...home, path: '/a b' }, { ...home, path: '/A-b' }] })).rejects.toThrow('Pages /a b and /A-b would both write og/A-b.png.');
    files.set('bad.jpg', new Uint8Array(20));
    await expect(make({ social: plain, pages: [{ ...home, image: 'bad.jpg' }] }, /^og/)).rejects.toThrow('Cannot read image for /: bad.jpg');
  });

  it('warns when a card is too large for chat apps', async () => {
    const grain = dataUri(await noise(1200, 630));
    const made = await make({ social: { ...plain, templates: { brand: () => img(grain, 1200, 630) } }, pages: [home] }, CARD);
    expect(made.warnings.join()).toMatch(/og\/index\.png is \d+ KB\. Some chat apps skip/);
  });
});

describe('letters', () => {
  it('finds emoji by either of their names, and says which is missing', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'mocha-og-'));
    const names: string[] = [];
    setPlatform({ ...memory, emoji: () => async (name) => { names.push(name); return name === '2764' || name === '1f469-200d-1f680' ? drawing(36, 36, '<rect width="36" height="36" fill="#00ff00"/>') : undefined; } });
    const draw = (title: string) => make({ social: plain, pages: [{ ...home, title }] }, CARD);
    expect((await draw('We ❤️ it 👩‍🚀')).warnings).toEqual([]);
    expect(names).toEqual(expect.arrayContaining(['2764', '1f469-200d-1f680']));
    expect((await draw('So 🦄')).warnings).toEqual(['No emoji picture for 🦄.']);
    setPlatform(memory);
    await rm(dir, { recursive: true });
    await expect(make({ social: { ...plain, emoji: 'nowhere/at/all' }, pages: [home] }, CARD)).rejects.toThrow('Emoji folder not found');
    // The real package has names for everything but this one.
    expect(await nodePlatform.emoji({ root: '.', social: {} } as never)!('nope')).toBeUndefined();
  });

  it('shortens the text it reports as cut', async () => {
    const long = await make({ social: plain, pages: [{ ...home, title: 'word '.repeat(80).trim() }] }, CARD);
    expect(long.warnings.join()).toMatch(/text was cut to \d lines: "(word ){12}\.\.\."/);
    const brand = async (ctx: CardContext) => h('div', (await ctx.fit('W'.repeat(30), { width: 100, sizes: [40], maxLines: 1 })).style, 'W');
    const one = await make({ social: { ...plain, templates: { brand } }, pages: [home] }, CARD);
    expect(one.warnings).toEqual([`og/index.png: text was cut to 1 line: "${'W'.repeat(30)}"`]);
  });

  it('notices when the same font file gets another task', async () => {
    const font = await nodePlatform.font('fraunces-latin-700-normal.woff2');
    files.set('mine.woff2', new Uint8Array(font));
    const [all, titles] = [await make({ social: { ...plain, fonts: { regular: 'mine.woff2' } }, pages: [home] }, CARD), await make({ social: { ...plain, fonts: { regular: 'mine.woff2', use: 'titles' } }, pages: [home] }, CARD)];
    expect(same(all, titles)).toBe(false);
  });
});

describe('the browser behind HTML cards', () => {
  const fresh = async () => { vi.resetModules(); return (await import('../src/platform/node.js')).nodePlatform; };
  it('says how to get one when there is none', async () => {
    vi.doMock('playwright', () => { throw new Error('not installed'); });
    await expect((await fresh()).screenshot!('x', 9, 9)).rejects.toThrow('npm install -D playwright');
    vi.doMock('playwright', () => ({ chromium: { launch: async () => { throw new Error('no browser here\nmore'); } } }));
    const broken = await fresh();
    await expect(broken.screenshot!('x', 9, 9)).rejects.toThrow(/found no browser\. Run: npx playwright install chromium\nno browser here$/);
    await broken.close!();
    vi.doUnmock('playwright');
  });

  it('closes it afterwards, also when it was never opened', async () => {
    const node = await fresh();
    await node.close!();
    expect(imageSize(await node.screenshot!('<p>x</p>', 90, 50))).toMatchObject({ width: 90, height: 50 });
    await node.close!();
  });

  it('needs a platform before anything can be drawn', async () => {
    vi.resetModules();
    const { platform } = await import('../src/platform/index.js');
    expect(() => platform()).toThrow('No platform set');
  });
});
