import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import sharp from 'sharp';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { resolveConfig } from '../src/config/load.js';
import { generate } from '../src/core.js';
import { imageSize } from '../src/pixels.js';
import { Report } from '../src/util.js';

let dir: string;
beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), 'mocha-og-'));
  const svg = (w: number, h: number, body: string) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}">${body}</svg>`;
  await writeFile(join(dir, 'brown.svg'), svg(100, 100, '<circle cx="50" cy="50" r="45" fill="#7c4a2d"/>'));
  await writeFile(join(dir, 'wide.svg'), svg(500, 100, '<path d="M5 20h60v60H5zM105 20h60v60h-60zM205 20h60v60h-60zM435 20h60v60h-60z" fill="#0066cc"/>'));
  await writeFile(join(dir, 'padded.svg'), svg(100, 100, '<circle cx="70" cy="50" r="20" fill="#0066cc"/>'));
  await writeFile(join(dir, 'white.jpg'), await sharp({ create: { width: 1600, height: 900, channels: 3, background: '#ffffff' } }).jpeg().toBuffer());
});
afterAll(() => rm(dir, { recursive: true, force: true }));

const site = { name: 'Bean There', url: 'https://a.example', description: 'Coffee.' };
async function make(config: object, only: (name: string) => boolean) {
  const report = new Report();
  const { files } = await generate(await resolveConfig({ site, logo: 'brown.svg', ...config }, dir), report, { only });
  const pixels = async (name: string) => sharp(files.get(`public/${name}`)!).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  return { files, warnings: report.warnings, pixels };
}
const article = { path: '/', type: 'article', tag: 'News', title: 'A title of a usual length for a page', description: 'Small text under it.', author: 'Robin Vale', datePublished: '2026-03-04' };
const card = (name: string) => /^og\/index\.(png|jpg)$/.test(name);

/** Rows and columns of a part of a card that hold something light or dark. */
function ink({ data, info }: Awaited<ReturnType<Awaited<ReturnType<typeof make>>['pixels']>>, test: (r: number, g: number, b: number) => boolean, [fromY, toY]: [number, number]) {
  let [left, right, count] = [info.width, 0, 0];
  for (let y = fromY; y < toY; y++) for (let x = 0; x < info.width; x++) {
    const i = (y * info.width + x) * 4;
    if (!test(data[i]!, data[i + 1]!, data[i + 2]!)) continue;
    left = Math.min(left, x); right = Math.max(right, x); count++;
  }
  return { left, right, count };
}

describe('card styles', () => {
  it('keeps every line of text on a photo, even a white one, in a file chat apps accept', async () => {
    const { files, pixels } = await make({ social: { style: 'photo', banners: false }, pages: [{ ...article, image: 'white.jpg' }] }, card);
    const file = files.get('public/og/index.jpg')!;
    expect(imageSize(file)).toEqual({ type: 'jpeg', width: 1200, height: 630 });
    expect(file.length).toBeLessThan(600_000);
    const picture = await pixels('og/index.jpg');
    const white = (r: number, g: number, b: number) => Math.min(r, g, b) > 215;
    for (const rows of [[72, 144], [210, 480], [520, 560]] as [number, number][]) expect(ink(picture, white, rows).count, `rows ${rows}`).toBeGreaterThan(300);
    // The text ends at 792. Up to there even a white photo is dark enough for 4.5 to 1, and beyond it the photo shows.
    const grey = (x: number) => Math.max(...[20, 180, 500, 610].map((y) => picture.data[(y * 1200 + x) * 4]!));
    expect(ink(picture, white, [72, 560]).right).toBeGreaterThan(1100);
    expect(Math.max(grey(10), grey(400), grey(792))).toBeLessThanOrEqual(118);
    expect(grey(1190)).toBeGreaterThan(215);
    const right = await make({ site: { ...site, locale: 'he_IL' }, social: { style: 'photo', banners: false }, pages: [{ ...article, title: 'abc', image: 'white.jpg' }] }, card);
    expect((await right.pixels('og/index.jpg')).data[(20 * 1200 + 1190) * 4]!).toBeLessThan(70);
  });

  it('centres one line and several lines alike', async () => {
    for (const description of ['One line.', 'Long enough for two lines. '.repeat(5)]) {
      const { pixels } = await make({ social: { style: 'centered', banners: false }, pages: [{ ...article, description }] }, card);
      const { left, right } = ink(await pixels('og/index.png'), (r, g, b) => Math.max(r, g, b) < 140, [150, 480]);
      expect(Math.abs(left - (1200 - right)), description).toBeLessThan(24);
    }
  });

  it('draws each background, and the small text stays readable on it', async () => {
    for (const background of ['gradient', 'dots', 'grid']) {
      const { pixels } = await make({ social: { background, banners: false }, pages: [article] }, card);
      const { data } = await pixels('og/index.png');
      const shades = new Set<number>();
      let darkest = 255;
      for (let y = 20; y < 600; y++) for (let x = 1000; x < 1190; x++) { const v = data[(y * 1200 + x) * 4 + 1]!; shades.add(v); darkest = Math.min(darkest, v); }
      expect(shades.size, background).toBeGreaterThan(1);
      expect(darkest, background).toBeGreaterThan(175);
    }
  });

  it('sets titles in the chosen font, or in your own', async () => {
    const title = async (social: object) => Buffer.from((await make({ social: { banners: false, ...social }, pages: [article] }, card)).files.get('public/og/index.png')!).toString('base64');
    const fonts = ['inter', 'bricolage-grotesque', 'space-grotesk', 'fraunces', 'playfair-display', 'jetbrains-mono'];
    const all = [...(await Promise.all(fonts.map((font) => title({ font })))), await title({ fonts: { regular: join(process.cwd(), 'templates/fonts/fraunces-latin-700-normal.woff2') } })];
    expect(new Set(all).size).toBe(all.length);
  });

  it('shows a wide logo at full width and without the name beside it', async () => {
    const { pixels, warnings } = await make({ logo: 'wide.svg', social: { banners: false }, pages: [article] }, card);
    const blue = ink(await pixels('og/index.png'), (r, g, b) => b > 150 && r < 90, [72, 144]);
    expect(blue.right - blue.left).toBeGreaterThan(300);
    expect(ink(await pixels('og/index.png'), (r, g, b) => Math.max(r, g, b) < 60, [72, 144]).count).toBe(0);
    expect(warnings.join()).toContain('Set logo.icon');
  });
});

describe('browser tab icons', () => {
  const tab = (name: string) => /^favicon/.test(name);
  const visible = async (config: object) => {
    const { pixels } = await make({ icons: { preset: 'full', ...(config as { icons?: object }).icons }, logo: (config as { logo?: unknown }).logo ?? 'padded.svg', pages: [] }, tab);
    const { data } = await pixels('favicon-64x64.png');
    const columns = Array.from({ length: 64 }, (_, x) => x).filter((x) => Array.from({ length: 64 }, (_, y) => data[(y * 64 + x) * 4 + 3]!).some((a) => a > 128));
    return [columns[0]!, columns.at(-1)!];
  };

  it('cuts empty space and centres what is left, unless told not to', async () => {
    const [left, right] = await visible({});
    expect(left).toBeLessThanOrEqual(3);
    expect(right).toBeGreaterThanOrEqual(60);
    const [from, to] = await visible({ icons: { trim: false } });
    expect(to! - from!).toBeLessThan(30);
  });

  it('puts the logo on a shape in the chosen colour', async () => {
    const { files, pixels } = await make({ icons: { preset: 'full', shape: 'rounded', background: '#123456' }, pages: [] }, tab);
    const { data } = await pixels('favicon-64x64.png');
    expect(data[3]).toBe(0);
    expect([...data.subarray((4 * 64 + 32) * 4, (4 * 64 + 32) * 4 + 4)]).toEqual([0x12, 0x34, 0x56, 255]);
    expect(Buffer.from(files.get('public/favicon.svg')!).toString()).toContain('fill="#123456"');
  });

  it('uses the symbol for icons and the full logo for the logo files', async () => {
    const { files, warnings } = await make({ logo: { src: 'wide.svg', icon: 'brown.svg' }, pages: [] }, (n) => /^(favicon|logos)/.test(n));
    expect(Buffer.from(files.get('public/favicon.svg')!).toString()).toContain('#7c4a2d');
    expect(Buffer.from(files.get('public/logos/logo.svg')!).toString()).toContain('#0066cc');
    expect(warnings.join()).not.toContain('logo.icon');
  });
});

describe('picture sizes', () => {
  it('reads PNG, JPEG, GIF and WebP headers, and nothing else', async () => {
    const source = sharp({ create: { width: 321, height: 123, channels: 4, background: '#ff000080' } });
    for (const type of ['png', 'jpeg', 'gif', 'webp'] as const) expect(imageSize(await source.clone().toFormat(type).toBuffer())).toEqual({ type, width: 321, height: 123 });
    expect(imageSize(await source.clone().webp({ lossless: true }).toBuffer())).toMatchObject({ width: 321 });
    expect(imageSize(await readFile('package.json'))).toBeUndefined();
    expect(imageSize(new Uint8Array([0xff, 0xd8, 0xff]))).toBeUndefined();
  });
});
