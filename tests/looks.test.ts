import { existsSync } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import sharp from 'sharp';
import { beforeAll, describe, expect, it } from 'vitest';
import { difference } from './helpers/compare.js';
import { files, make } from './helpers/engine.js';
import { variableFont } from './helpers/fonts.js';

// Small copies of how things look, in tests/looks. A change in looks that nobody meant shows up here.
// After a change that was meant: run with UPDATE_LOOKS=1, and look at the pictures before you commit them.
const FOLDER = 'tests/looks';
const UPDATE = Boolean(process.env.UPDATE_LOOKS);

const site = { name: 'Bean There', url: 'https://beanthere.example', description: 'Small-batch coffee, roasted on Tuesdays.' };
const home = { path: '/', title: 'Coffee roasted on Tuesdays', description: 'Small-batch beans, posted the same day they leave the roaster.' };
const article = { path: '/', type: 'article', tag: 'Brewing', author: 'Robin Vale', datePublished: '2026-03-04', title: 'Dialling in a new bag without wasting half of it', description: 'Three shots, one variable at a time.' };
const product = { path: '/', type: 'product', title: 'House blend, 1 kg', description: 'Cocoa, hazelnut, a little orange.', price: 24, currency: 'USD', cta: 'Order a bag' };
const LINE = 'Small-batch coffee from beans we roast on Tuesdays and post the same day. ';
const long = { ...article, title: 'A very long title that goes on and on about coffee, beans, water, time and the people who like them, '.repeat(2), description: LINE.repeat(8) };
const card = 'og/index.png';
const photo = { ...product, image: 'photo.png' };

const CASES: [name: string, config: object, file: string][] = [
  ['clean', { pages: [home] }, card],
  ['clean-article', { pages: [article], social: { background: 'dots' } }, card],
  ['clean-product-photo', { pages: [photo] }, 'og/index.jpg'],
  ['clean-square', { pages: [article] }, 'og/index-square.png'],
  ['long-texts', { pages: [long] }, card],
  ['long-texts-square', { pages: [long] }, 'og/index-square.png'],
  ['price-and-address', { pages: [{ ...product, cta: undefined }], site: { ...site, url: 'https://a-rather-long-name-for-a-small-coffee-shop.example' } }, card],
  ['price-and-long-button', { pages: [{ ...product, cta: 'Order a bag of this coffee before the end of the week' }] }, card],
  ['cover-long-line', { social: { tagline: LINE.repeat(3) } }, 'social/facebook.png'],
  ['cover-long-line-wide', { logo: 'wide.svg', social: { tagline: LINE.repeat(3) } }, 'social/x.png'],
  ['bold', { pages: [product], social: { style: 'bold', font: 'space-grotesk' } }, card],
  ['bold-grid-square', { pages: [home], social: { style: 'bold', background: 'grid' } }, 'og/index-square.png'],
  ['split', { pages: [home], social: { style: 'split', font: 'bricolage-grotesque' } }, card],
  ['split-article-square', { pages: [article], social: { style: 'split', font: 'playfair-display' } }, 'og/index-square.png'],
  ['centered', { pages: [home], social: { style: 'centered', background: 'gradient', font: 'fraunces' } }, card],
  ['centered-wide-logo', { logo: 'wide.svg', pages: [article], social: { style: 'centered' } }, card],
  ['photo', { pages: [photo], social: { style: 'photo', font: 'jetbrains-mono' } }, 'og/index.jpg'],
  ['photo-square', { pages: [photo], social: { style: 'photo' } }, 'og/index-square.jpg'],
  ['own-font', { pages: [home], social: { fonts: { regular: 'own.ttf' } } }, card],
  ['own-font-titles', { pages: [home], social: { fonts: { regular: 'own.ttf', use: 'titles' } } }, card],
  ['hebrew', { site: { ...site, locale: 'he_IL' }, pages: [{ ...product, title: 'קפה טרי בכל יום', description: 'נקלה כאן', cta: 'הזמנה' }], social: { fallbackFonts: ['he.woff2'], style: 'split' } }, card],
  ['logo-on-tile', { logo: 'two.svg', pages: [home], colors: { theme: '#cc5500' }, social: { style: 'split' } }, card],
  ['cover-linkedin', {}, 'social/linkedin-company.png'],
  ['cover-youtube-wide', { logo: 'wide.svg', social: { style: 'bold' } }, 'social/youtube.png'],
  ['tab', {}, 'icon-192.png'],
  ['tab-trimmed', { logo: 'padded.svg', icons: { preset: 'full' } }, 'favicon-96x96.png'],
  ['tab-rounded', { icons: { preset: 'full', shape: 'rounded', background: '#7c4a2d' } }, 'favicon-96x96.png'],
  ['tab-circle', { icons: { preset: 'full', shape: 'circle', padding: 0.3 } }, 'favicon-96x96.png'],
  ['phone-round', {}, 'icon-512-maskable.png'],
  ['iphone', {}, 'apple-touch-icon.png'],
  ['avatar', { logo: 'white.svg' }, 'social/avatar.png'],
  ['white-logo', { logo: 'white.svg' }, 'logos/logo-on-white.png'],
];

beforeAll(async () => {
  files.set('cup.svg', new Uint8Array(await readFile('examples/demo/logo.svg')));
  files.set('photo.png', new Uint8Array(await sharp(await readFile('examples/demo/latte.svg'), { density: 120 }).resize(1400, 900, { fit: 'cover' }).png().toBuffer()));
  files.set('own.ttf', await variableFont());
  files.set('he.woff2', new Uint8Array(await readFile('node_modules/@fontsource/noto-sans-hebrew/files/noto-sans-hebrew-hebrew-400-normal.woff2')));
  const svg = (body: string) => new TextEncoder().encode(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100">${body}</svg>`);
  files.set('padded.svg', svg('<circle cx="70" cy="50" r="20" fill="#0066cc"/>'));
  files.set('white.svg', svg('<path d="M10 50 50 10l40 40-40 40z" fill="#ffffff"/>'));
  files.set('two.svg', svg('<path d="M10 10h40v80H10z" fill="#ffffff"/><path d="M50 10h40v80H50z" fill="#cc5500"/>'));
  await mkdir(FOLDER, { recursive: true });
});

describe('looks', () => {
  it.concurrent.each(CASES)('%s', async (name, config, file) => {
    const made = await make({ site, logo: 'cup.svg', ...config }, file);
    const small = await sharp(made.file(file)).resize({ width: 480, withoutEnlargement: true }).flatten({ background: '#dddddd' }).png({ compressionLevel: 9, palette: true, colours: 128 }).toBuffer();
    const path = join(FOLDER, `${name}.png`);
    if (UPDATE) return writeFile(path, small);
    if (!existsSync(path)) throw new Error(`No picture of "${name}" yet. Run with UPDATE_LOOKS=1.`);
    const { max, average } = await difference(await readFile(path), small);
    if (average > 0.5 || max > 90) {
      await mkdir('node_modules/.cache/looks', { recursive: true });
      await writeFile(`node_modules/.cache/looks/${name}.png`, small);
    }
    expect(average, `${name} looks different. See node_modules/.cache/looks/${name}.png`).toBeLessThanOrEqual(0.5);
    expect(max, `${name} looks different in one place. See node_modules/.cache/looks/${name}.png`).toBeLessThanOrEqual(90);
  });
});
