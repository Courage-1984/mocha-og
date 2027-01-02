import { strToU8, unzipSync, zipSync } from 'fflate';
import { readFile } from 'node:fs/promises';
import sharp from 'sharp';
import { expect, it } from 'vitest';
import { files, make } from '../helpers/engine.js';
import { sameFiles } from '../helpers/compare.js';
import { variableFont } from '../helpers/fonts.js';
import { allPairs } from '../helpers/pairs.js';
import { file, menu, page, save, studio } from './setup.js';

const svg = (width: number, height: number, body: string) => strToU8(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}">${body}</svg>`);
const LOGOS = ['plain.svg', 'wide.svg', 'padded.png', 'white.svg', 'two.svg', { src: 'wide.svg', icon: 'plain.svg' }] as const;
const PAGES = [
  { type: 'website' }, { type: 'website', image: 'photo.png' }, { type: 'article', author: 'Zoë', datePublished: '2026-02-03', tag: 'News' }, { type: 'article', image: 'photo.png' },
  { type: 'product', price: 12.5, currency: 'ZAR', cta: 'Buy', image: 'photo.png' }, { type: 'product', price: 9, currency: 'EUR' }, { type: 'service', cta: 'Get a quote', tag: 'New' }, { type: 'app', category: 'DesignApplication', locale: 'fr_FR' },
] as const;

/** Every two of these settings meet in at least one project. */
export const PROJECTS = allPairs({
  style: ['clean', 'bold', 'split', 'centered', 'photo'],
  background: ['plain', 'gradient', 'dots', 'grid'],
  font: ['inter', 'bricolage-grotesque', 'space-grotesk', 'fraunces', 'playfair-display', 'jetbrains-mono', 'own', 'own titles'],
  logo: LOGOS,
  page: PAGES,
  shape: ['none', 'rounded', 'circle'],
  trim: [true, false],
  padding: [undefined, 0, 0.25],
  preset: ['lean', 'full'],
  siteFiles: [{}, { sitemap: false, robots: false }, { llms: true }],
  covers: [true, false],
  locale: ['en_ZA', 'he_IL'],
});

async function prepare() {
  files.set('plain.svg', svg(100, 100, '<circle cx="50" cy="50" r="45" fill="#7c4a2d"/>'));
  files.set('wide.svg', svg(500, 120, '<rect x="5" y="15" width="90" height="90" rx="20" fill="#0066cc"/><path d="M120 30h22v60h-22zM160 30h60v60h-60zM240 30h60v60h-60zM320 30h60v60h-60z" fill="#112233"/>'));
  files.set('white.svg', svg(100, 100, '<path d="M10 50 50 10l40 40-40 40z" fill="#ffffff"/>'));
  files.set('two.svg', svg(100, 100, '<path d="M10 10h40v80H10z" fill="#ffffff"/><path d="M50 10h40v80H50z" fill="#cc5500"/>'));
  files.set('padded.png', new Uint8Array(await sharp(Buffer.from(svg(100, 100, '<circle cx="60" cy="50" r="24" fill="#226644"/>')), { density: 500 }).resize(800, 800).png().toBuffer()));
  files.set('photo.png', new Uint8Array(await sharp(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="1500" height="900"><defs><linearGradient id="g"><stop stop-color="#264653"/><stop offset="1" stop-color="#e9c46a"/></linearGradient></defs><rect width="1500" height="900" fill="url(#g)"/></svg>')).png().toBuffer()));
  files.set('own.ttf', await variableFont());
  files.set('he.woff2', new Uint8Array(await readFile('node_modules/@fontsource/noto-sans-hebrew/files/noto-sans-hebrew-hebrew-400-normal.woff2')));
}

function configOf({ style, background, font, logo, page, shape, trim, padding, preset, siteFiles, covers, locale }: (typeof PROJECTS)[number]) {
  const own = font.startsWith('own');
  return {
    site: { name: 'Same Both', url: 'https://same.example/', description: 'One engine, two places.', locale },
    logo,
    icons: { preset, shape, trim, ...(padding !== undefined && { padding }) },
    social: { style, background, banners: covers, fallbackFonts: ['he.woff2'], ...(own ? { fonts: { regular: 'own.ttf', use: font === 'own' ? 'everything' : 'titles' } } : { font }) },
    siteFiles,
    pages: [{ path: '/', title: locale === 'he_IL' ? 'שלום לכולם' : 'A title of the usual length', description: 'Small text below it', ...page }],
  };
}

/** Each part sits in a test file of its own, so that they run at the same time. */
export const pairs = (part: number, parts: number) => studio(() => {
  it(`makes the same files for every pair of settings, part ${part + 1} of ${parts}`, async () => {
    await prepare();
    expect(PROJECTS.length).toBeGreaterThan(40);
    const everything = Object.fromEntries(files);
    await menu();
    for (const [i, choice] of PROJECTS.entries()) {
      if (i % parts !== part) continue;
      const config = configOf(choice);
      await page.getByLabel('Import project').setInputFiles(file('p.zip', zipSync({ ...everything, 'mocha-og.config.json': strToU8(JSON.stringify({ ...config, site: { ...config.site, name: `Same Both ${i}` } })) })));
      await expect.poll(() => page.locator('.menu > summary').textContent()).toBe(`Same Both ${i}`);
      const [studio, tool] = await Promise.all([save('Download everything').then((zip) => unzipSync(zip)), make({ ...config, site: { ...config.site, name: `Same Both ${i}` } })]);
      expect(Object.keys(studio).sort(), `project ${i}`).toEqual([...tool.made.keys()].sort());
      await sameFiles(studio, Object.fromEntries(tool.made), `project ${i} ${JSON.stringify(choice)}`);
    }
  }, 900_000); // Under two minutes alone, over five with three browsers at the same time.
});
