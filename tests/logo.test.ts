import sharp from 'sharp';
import { describe, expect, it } from 'vitest';
import { loadLogo, lostOn, tileFor, trim, trimLogo, type Logo } from '../src/logo.js';
import { imageSize, shrinkTo } from '../src/pixels.js';
import { draw, parseSvg } from '../src/svg.js';
import { Report } from '../src/util.js';
import { at, config, drawing, files, flat, make, noise } from './helpers/engine.js';

const load = async (logo: unknown) => {
  const report = new Report();
  return { logo: await loadLogo(await config({ logo }), report), warnings: report.warnings.join('\n') };
};
const only = (data: Uint8Array) => ({ color: parseSvg(Buffer.from(data).toString()) });

describe('reading a logo', () => {
  it('says which file is missing, broken or empty', async () => {
    files.set('broken.svg', drawing(10, 10, '<rect width="5"'));
    files.set('empty.svg', drawing(10, 10, '<g/>'));
    files.set('broken.png', new Uint8Array(50));
    await expect(load('gone.svg')).rejects.toThrow('Logo not found: gone.svg');
    await expect(load('broken.svg')).rejects.toThrow('Cannot read logo broken.svg');
    await expect(load('broken.png')).rejects.toThrow('Cannot read logo broken.png');
    await expect(load('empty.svg')).rejects.toThrow('renders as an empty picture');
  });

  it('warns about live text and small pictures', async () => {
    files.set('text.svg', drawing(100, 100, '<rect width="100" height="40" fill="#123456"/><text x="5" y="90" font-size="40">Hi</text>'));
    files.set('small.png', await sharp(Buffer.from(files.get('logo.svg')!)).resize(200, 200).png().toBuffer());
    expect((await load('text.svg')).warnings).toContain('live text');
    expect((await load('small.png')).warnings).toContain('small.png is only 200x200');
  });

  it('uses your own versions instead of making them', async () => {
    for (const [name, color] of [['black', '#111111'], ['white', '#eeeeee'], ['dark', '#abcdef']]) files.set(`${name}.svg`, drawing(100, 100, `<circle cx="50" cy="50" r="30" fill="${color}"/>`));
    const made = await make({ logo: { src: 'logo.svg', black: 'black.svg', white: 'white.svg', dark: 'dark.svg' } }, /^(logos\/.*svg|favicon\.svg)$/);
    expect(made.text('logos/logo-black.svg')).toContain('#111111');
    expect(made.text('logos/logo-white.svg')).toContain('#eeeeee');
    const favicon = made.text('favicon.svg');
    expect(Buffer.from(/base64,([^"]+)/.exec(favicon)![1]!, 'base64').toString()).toContain('#abcdef');
  });

  it('says that a very wide or tall logo is hard to read when small', async () => {
    files.set('tall.svg', drawing(100, 400, '<rect x="5" y="5" width="90" height="390" fill="#123456"/>'));
    expect((await make({ logo: 'tall.svg' }, 'icon-192.png')).warnings.join()).toMatch(/4\.\d times as tall as it is wide/);
    expect((await make({ logo: 'wide.svg' }, 'icon-192.png')).warnings.join()).toMatch(/times as wide as it is tall/);
  });

  it('only takes over a background that is even on all sides', async () => {
    const sun = '<circle cx="50" cy="50" r="20" fill="#ffcc00"/>';
    files.set('even.svg', drawing(100, 100, `<rect width="100" height="100" fill="#123456"/>${sun}`));
    files.set('uneven.svg', drawing(100, 100, `<rect width="100" height="50" fill="#123456"/><rect y="50" width="100" height="50" fill="#eeeeee"/>${sun}`));
    files.set('faint.svg', drawing(100, 100, '<rect width="100" height="100" fill="#123456" fill-opacity="0.7"/>'));
    expect((await load('even.svg')).logo).toMatchObject({ solid: true, backdrop: '#123456' });
    expect((await load('uneven.svg')).logo.backdrop).toBeUndefined();
    files.set('faint-dot.svg', drawing(100, 100, '<circle cx="50" cy="50" r="45" fill="#123456" fill-opacity="0.7"/>'));
    for (const name of ['faint.svg', 'faint-dot.svg']) {
      const faint = (await load(name)).logo;
      expect([faint.backdrop, faint.detailed]).toEqual([undefined, false]);
    }
    // With versions of your own there are no blank blocks to warn about.
    const own = await load({ src: 'even.svg', black: 'logo.svg', white: 'logo.svg' });
    expect([own.logo.solid, own.warnings]).toEqual([false, '']);
  });
});

describe('fitting a logo in', () => {
  it('cuts the empty space of every version, also of pictures', async () => {
    const padded = drawing(100, 100, '<circle cx="70" cy="50" r="20" fill="#0066cc"/>');
    files.set('padded.svg', padded);
    files.set('padded.png', await sharp(Buffer.from(padded), { density: 600 }).resize(1000, 1000).png().toBuffer());
    for (const name of ['padded.svg', 'padded.png']) {
      const { logo } = await load(name);
      const cut = trimLogo({ ...logo, dark: logo.white, light: logo.black });
      for (const svg of [cut.color, cut.black, cut.white, cut.dark!, cut.light!]) expect(svg.box[2] / logo.color.box[2]).toBeCloseTo(0.41, 1);
    }
    const nothing = parseSvg(Buffer.from(drawing(10, 10, '<g/>')).toString());
    expect(trim(nothing)).toBe(nothing);
    expect(lostOn({ color: nothing }, '#ffffff')).toBe(0);
  });

  it('puts a tile behind a logo only where that helps', async () => {
    const two = (left: string, right: string) => only(drawing(100, 100, `<path d="M10 10h40v80H10z" fill="${left}"/><path d="M50 10h40v80H50z" fill="${right}"/>`)).color;
    const logo = (left: string, right: string) => ({ color: two(left, right), black: two('#000', '#000'), white: two('#fff', '#fff'), detailed: true, solid: false }) as Logo;
    expect(await tileFor(logo('#777777', '#ffffff'), '#ffffff', '#777777')).toBe('#0a0a0a');
    expect(await tileFor(logo('#777777', '#ffffff'), '#ffffff', '#102030')).toBe('#102030');
    expect(await tileFor(logo('#000000', '#ffffff'), '#ffffff', '#000000')).toBeUndefined();
    expect(await tileFor(logo('#cc0000', '#0000cc'), '#ffffff', '#000000')).toBeUndefined();
  });

  it('draws an SVG that holds a photo smoothly, on a shape too', async () => {
    const stripes = await sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="1600" height="1600">${Array.from({ length: 400 }, (_, i) => `<rect x="${i * 4}" width="2" height="1600"/>`).join('')}</svg>`)).flatten({ background: '#fff' }).png().toBuffer();
    const svg = parseSvg(Buffer.from(drawing(1600, 1600, `<image width="1600" height="1600" href="data:image/png;base64,${stripes.toString('base64')}"/>`)).toString());
    const middle = async (options: object) => at(await sharp(await draw(svg, { width: 40, ...options })).ensureAlpha().raw().toBuffer({ resolveWithObject: true }), 20, 20);
    // Half black and half white lines come out as an even grey when every one of them counts.
    for (const options of [{}, { background: '#ff0000', radius: 8, scale: 0.8 }]) for (const value of (await middle(options)).slice(0, 3)) expect(Math.abs(value - 128)).toBeLessThan(12);
    const large = await draw(svg, { width: 1700 });
    expect(imageSize(large)).toMatchObject({ width: 1700 });
  });
});

describe('pictures', () => {
  it('shrinks large ones and leaves small ones alone', () => {
    const picture = { data: new Uint8Array(40 * 20 * 4).fill(200), width: 40, height: 20 };
    expect(shrinkTo(picture, 40)).toBe(picture);
    expect(shrinkTo(picture, 10)).toMatchObject({ width: 10, height: 5 });
    expect(shrinkTo({ data: new Uint8Array(400 * 4).fill(255), width: 400, height: 1 }, 10)).toMatchObject({ width: 10, height: 1 });
  });

  it('accepts a logo larger than it needs', async () => {
    files.set('large.png', await sharp(Buffer.from(files.get('logo.svg')!), { density: 2000 }).resize(2400, 2400).png().toBuffer());
    expect((await load('large.png')).logo.color.box).toEqual([0, 0, 1024, 1024]);
  });

  it('reads the size of every kind of WebP and of unusual JPEGs', async () => {
    const source = sharp({ create: { width: 321, height: 123, channels: 4, background: '#ff000080' } });
    const kinds = await Promise.all([source.clone().webp(), source.clone().webp({ lossless: true }), source.clone().removeAlpha().webp(), source.clone().webp().withMetadata()].map((s) => s.toBuffer()));
    expect(new Set(kinds.map((k) => k.toString('latin1', 12, 16))).size).toBe(3);
    for (const kind of kinds) expect(imageSize(kind)).toEqual({ type: 'webp', width: 321, height: 123 });
    const jpeg = new Uint8Array(await source.clone().removeAlpha().jpeg().toBuffer());
    // Any number of FF bytes may come before a marker.
    expect(imageSize(new Uint8Array([0xff, 0xd8, 0xff, 0xff, ...jpeg.slice(2)]))).toEqual({ type: 'jpeg', width: 321, height: 123 });
    expect(imageSize(new Uint8Array([0xff, 0xd8, 0x00, 0x10, 0, 0]))).toBeUndefined();
    expect(imageSize(new Uint8Array([0xff, 0xd8]))).toBeUndefined();
  });

  it('compresses photos the better of two ways', async () => {
    const { memory } = await import('./helpers/engine.js');
    const grain = await memory.decode(await noise(500, 400));
    const smooth = { data: new Uint8Array(1200 * 1200 * 4), width: 1200, height: 1200 };
    for (let i = 0; i < smooth.data.length; i += 4) {
      const [x, y] = [(i / 4) % 1200, Math.floor(i / 4 / 1200)];
      smooth.data.set([x / 5, y / 5, (x * y) / 6000, 255], i);
    }
    for (const picture of [grain, smooth]) {
      const made = await memory.encode(picture);
      expect(await sharp(made).raw().toBuffer().then((b) => b.length)).toBe(picture.width * picture.height * 3);
    }
  });
});

describe('files you bring yourself', () => {
  const card = { social: { banners: false, square: false }, pages: [{ path: '/', title: 'Home', description: 'D' }] };
  it('fits an SVG in, converts other kinds, and keeps the right kind as it is', async () => {
    files.set('red.svg', drawing(10, 10, '<rect width="10" height="10" fill="#ff0000"/>'));
    files.set('red.webp', await flat(192, 192, '#ff0000', 'webp'));
    files.set('red.png', await flat(512, 512, '#ff0000'));
    files.set('card.png', await flat(1200, 630, '#00ff00'));
    files.set('photo.jpg', await flat(900, 600, '#445566', 'jpeg'));
    const made = await make({ ...card, pages: [{ ...card.pages[0], image: 'photo.jpg' }], overrides: { 'apple-touch-icon.png': 'red.svg', 'icon-192.png': 'red.webp', 'icon-512.png': 'red.png', 'og/index.png': 'card.png', 'site.webmanifest': 'red.svg' } }, /^(apple-touch-icon|icon-192|icon-512)\.png$|^og|webmanifest/);
    for (const name of ['apple-touch-icon.png', 'icon-192.png', 'icon-512.png']) {
      expect(imageSize(made.file(name))!.type).toBe('png');
      const [red, green, blue, alpha] = at(await made.pixels(name), 90, 90) as [number, number, number, number];
      expect([red > 250, green < 5, blue < 5, alpha], name).toEqual([true, true, true, 255]);
    }
    expect(made.file('icon-512.png')).toBe(files.get('red.png'));
    // A card with a photo is a JPEG, also when you wrote .png for its name.
    expect(imageSize(made.file('og/index.jpg'))!.type).toBe('jpeg');
    expect(at(await made.pixels('og/index.jpg'), 600, 300)[1]).toBeGreaterThan(240);
    expect(made.file('site.webmanifest')).toBe(files.get('red.svg'));
    expect(made.warnings).toEqual([]);
    files.set('wide-card.svg', drawing(1200, 630, '<rect width="1200" height="630" fill="#0000ff"/>'));
    const vector = await make({ ...card, pages: [{ ...card.pages[0], image: 'photo.jpg' }], overrides: { 'og/index.jpg': 'wide-card.svg' } }, /^og/);
    expect(imageSize(vector.file('og/index.jpg'))).toEqual({ type: 'jpeg', width: 1200, height: 630 });
  });

  it('says what is wrong with one', async () => {
    files.set('text.png', new Uint8Array(200));
    await expect(make({ overrides: { 'icon-192.png': 'gone.png' } }, 'icon-192.png')).rejects.toThrow('Override for icon-192.png not found: gone.png');
    await expect(make({ overrides: { 'icon-192.png': 'text.png' } }, 'icon-192.png')).rejects.toThrow('Override for icon-192.png is not a picture: text.png');
  });

  it('can reuse pictures from an earlier build, and stop half way', async () => {
    const kept: string[] = [];
    const made = await make({}, 'icon-192.png', { keep: async (name, draw) => { kept.push(name); return draw(); } });
    expect(kept).toEqual(['icon-192.png']);
    expect(imageSize(made.file('icon-192.png'))).toMatchObject({ width: 192 });
    await expect(make({}, 'icon-192.png', { pause: async () => { throw new Error('enough'); } })).rejects.toThrow('enough');
  });
});
