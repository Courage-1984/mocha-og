import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Browser } from 'playwright';
import satori, { type Font } from 'satori';
import type { Config } from '../config/schema.js';
import { rasterize } from '../svg.js';
import { dataUri, MochaError, type Report } from '../util.js';
import { h, type Element, type FitOptions } from './types.js';

const FONT_DIR = fileURLToPath(new URL('../../templates/fonts/', import.meta.url));
const RTL = /^(ar|ckb|dv|fa|he|ps|sd|ug|ur|yi)_/;
export const isRtl = (locale: string) => RTL.test(locale);

/** Folder of emoji SVGs: the configured one, else the @twemoji/svg package of the project. */
function emojiDir(config: Config): string | undefined {
  if (config.social.emoji) {
    const dir = resolve(config.root, config.social.emoji);
    if (!existsSync(dir)) throw new MochaError(`Emoji folder not found: ${dir}`);
    return dir;
  }
  try {
    return dirname(createRequire(join(resolve(config.root), 'x.js')).resolve('@twemoji/svg/package.json'));
  } catch {
    return undefined;
  }
}

export class Renderer {
  private browser?: Promise<Browser>;

  private constructor(
    private fonts: Font[],
    private family: string,
    private rtl: boolean,
    private emoji: string | undefined,
    private report: Report,
  ) {}

  static async create(config: Config, report: Report) {
    const { fonts: custom, fallbackFonts } = config.social;
    const files: [string, string, 400 | 700][] = [];
    if (custom) files.push(['Custom', resolve(config.root, custom.regular), 400], ['Custom', resolve(config.root, custom.bold), 700]);
    for (const weight of [400, 700] as const) {
      files.push(['Inter', `${FONT_DIR}inter-latin-${weight}-normal.woff`, weight]);
      files.push(['Inter Ext', `${FONT_DIR}inter-latin-ext-${weight}-normal.woff`, weight]);
    }
    fallbackFonts.forEach((file, i) => files.push([`Fallback ${i + 1}`, resolve(config.root, file), 400]));
    if (files.some(([, file]) => /noto.*arabic/i.test(file))) {
      report.warn('Satori misplaces the dots of Noto Sans Arabic. Cairo, IBM Plex Sans Arabic and Amiri come out right.');
    }
    const fonts = await Promise.all(
      files.map(async ([name, file, weight]): Promise<Font> => {
        const data = await readFile(file).catch(() => { throw new MochaError(`Font not found: ${file}`); });
        return { name, data, weight, style: 'normal' };
      }),
    );
    const family = [...new Set(files.map(([name]) => name))].join(', ');
    return new Renderer(fonts, family, isRtl(config.site.locale), emojiDir(config), report);
  }

  private async asset(code: string, segment: string): Promise<string | []> {
    if (code === 'emoji') {
      if (!this.emoji) {
        this.report.warn(`Cards leave out emoji such as ${segment}. To draw them: npm install -D @twemoji/svg`);
        return [];
      }
      // Twemoji names drop the variation selector, except in joined sequences.
      const points = [...segment].map((c) => c.codePointAt(0)!.toString(16));
      const names = [points.join('-'), points.filter((p) => p !== 'fe0f').join('-')];
      for (const name of segment.includes('\u200d') ? names : names.reverse()) {
        const svg = await readFile(join(this.emoji, `${name}.svg`)).catch(() => undefined);
        if (svg) return dataUri(svg, 'image/svg+xml');
      }
      this.report.warn(`No emoji picture for ${segment}.`);
      return [];
    }
    this.report.warn(`The card fonts have no glyph for "${segment}". Add a font that does to social.fallbackFonts.`);
    return [];
  }

  private svg(element: Element, width: number, height?: number): Promise<string> {
    return satori(element as never, {
      width,
      ...(height && { height }),
      fonts: this.fonts,
      loadAdditionalAsset: (code: string, segment: string) => this.asset(code, segment),
    } as Parameters<typeof satori>[1]);
  }

  private root(style: Record<string, unknown>, child: Element | string) {
    return h('div', { fontFamily: this.family, ...(this.rtl && { direction: 'rtl' }), ...style }, child);
  }

  /** Largest size at which the text fits. Measured, not estimated. */
  async fit(text: string, { width, sizes, maxLines, preferLines = maxLines, maxHeight = Infinity, bold, quiet }: FitOptions, label: string) {
    const lineHeight = bold ? 1.15 : 1.4;
    const style = (fontSize: number) => ({ fontSize, lineHeight, fontWeight: bold ? 700 : 400, width, wordBreak: 'break-word', textWrap: 'balance' });
    const tries = sizes.map((size) => ({ size, lines: preferLines }));
    if (preferLines < maxLines) tries.push({ size: sizes.at(-1)!, lines: maxLines });
    for (const { size, lines } of tries) {
      const svg = await this.svg(this.root(style(size), text), width);
      const height = Number(/height="([\d.]+)"/.exec(svg)?.[1]);
      if (height <= Math.ceil(size * lineHeight * lines) + 1 && height <= maxHeight) return { style: style(size), height, cut: false };
    }
    const size = sizes.at(-1)!;
    const lines = Math.max(1, Math.min(maxLines, Math.floor(maxHeight / (size * lineHeight))));
    if (!quiet) this.report.warn(`${label}: text was cut to ${lines} line${lines > 1 ? 's' : ''}: "${text.slice(0, 60)}${text.length > 60 ? '...' : ''}"`);
    return { style: { ...style(size), textWrap: 'wrap', display: 'block', lineClamp: lines }, height: lines * size * lineHeight, cut: true };
  }

  async render(card: Element | string, width: number, height: number): Promise<Buffer> {
    if (typeof card === 'string') return this.screenshot(card, width, height);
    return rasterize(await this.svg(this.root({ width, height }, card), width, height));
  }

  private async launch(): Promise<Browser> {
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

  private async screenshot(html: string, width: number, height: number): Promise<Buffer> {
    const browser = await (this.browser ??= this.launch());
    const page = await browser.newPage({ viewport: { width, height } });
    try {
      await page.setContent(html, { waitUntil: 'load' });
      await page.evaluate(() => document.fonts.ready.then(() => undefined));
      return await page.screenshot({ type: 'png' });
    } finally {
      await page.close();
    }
  }

  async close() {
    // A failed launch was already reported by render().
    await this.browser?.then((b) => b.close(), () => undefined);
  }
}
