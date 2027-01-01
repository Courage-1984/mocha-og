import { Resvg } from '@resvg/resvg-js';
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Browser } from 'playwright';
import sharp from 'sharp';
import { isOpaque } from '../pixels.js';
import { MochaError } from '../util.js';
import { setPlatform, type Platform } from './index.js';

const FONT_DIR = fileURLToPath(new URL('../../templates/fonts/', import.meta.url));
let browser: Promise<Browser> | undefined;

async function launch(): Promise<Browser> {
  let chromium;
  try {
    ({ chromium } = await import('playwright'));
  } catch {
    throw new MochaError('HTML card templates need Playwright: npm install -D playwright && npx playwright install chromium');
  }
  let failure: unknown;
  for (const channel of [undefined, 'chrome', 'msedge']) {
    try {
      return await chromium.launch({ channel });
    } catch (e) {
      failure ??= e;
    }
  }
  throw new MochaError(`Playwright found no browser. Run: npx playwright install chromium\n${(failure as Error).message.split('\n')[0]}`);
}

/** Folder of emoji SVGs: the configured one, else the @twemoji/svg package of the project. */
function emojiDir(root: string, configured?: string): string | undefined {
  if (configured) {
    const dir = resolve(root, configured);
    if (!existsSync(dir)) throw new MochaError(`Emoji folder not found: ${dir}`);
    return dir;
  }
  try {
    return dirname(createRequire(join(resolve(root), 'x.js')).resolve('@twemoji/svg/package.json'));
  } catch {
    return undefined;
  }
}

export const nodePlatform: Platform = {
  resolve,
  readFile: (path) => readFile(path),
  font: (name) => readFile(FONT_DIR + name),
  fontTool: () => readFile(createRequire(import.meta.url).resolve('harfbuzzjs/dist/harfbuzz-subset.wasm')),
  emoji(config) {
    const dir = emojiDir(config.root, config.social.emoji);
    return dir ? (name) => readFile(join(dir, `${name}.svg`)).catch(() => undefined) : undefined;
  },
  render(svg) {
    // Loading system fonts takes over half a second, so only do it when there is text to draw.
    const image = new Resvg(svg, { font: { loadSystemFonts: /<text\b/.test(svg) } }).render();
    return { data: image.pixels, width: image.width, height: image.height };
  },
  async decode(data) {
    const { format } = await sharp(data).metadata();
    const { data: pixels, info } = await sharp(data).rotate().toColourspace('srgb').ensureAlpha().raw().toBuffer({ resolveWithObject: true });
    return { data: pixels, width: info.width, height: info.height, format: String(format) };
  },
  async encode(pixels, as = 'png') {
    const picture = sharp(pixels.data, { raw: { width: pixels.width, height: pixels.height, channels: 4 } });
    if (as === 'jpeg') return picture.removeAlpha().jpeg({ quality: 88, chromaSubsampling: '4:4:4', mozjpeg: true }).toBuffer();
    if (isOpaque(pixels)) picture.removeAlpha();
    if (as === 'fast') return picture.png({ compressionLevel: 1 }).toBuffer();
    const plain = await picture.clone().png({ compressionLevel: 9 }).toBuffer();
    if (plain.length < 150_000) return plain;
    // Filters help with gradients and photos and hurt flat colours, so only large files are worth a second try.
    const filtered = await picture.png({ compressionLevel: 9, adaptiveFiltering: true }).toBuffer();
    return filtered.length < plain.length ? filtered : plain;
  },
  async screenshot(html, width, height) {
    const page = await (await (browser ??= launch())).newPage({ viewport: { width, height } });
    try {
      await page.setContent(html, { waitUntil: 'load' });
      /* istanbul ignore next -- runs inside the browser that Playwright opens */
      await page.evaluate(() => document.fonts.ready.then(() => undefined));
      return await page.screenshot({ type: 'png' });
    } finally {
      await page.close();
    }
  },
  async close() {
    const open = browser;
    browser = undefined;
    // A failed launch was already reported by screenshot().
    await open?.then((b) => b.close(), () => undefined);
  },
};
setPlatform(nodePlatform);
