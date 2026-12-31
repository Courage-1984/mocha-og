import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Browser } from 'playwright';
import satori, { type Font } from 'satori';
import type { Config } from '../config/schema.js';
import { rasterize } from '../svg.js';
import { MochaError, type Report } from '../util.js';
import { h, type Element, type FitOptions } from './types.js';

const FONT_DIR = fileURLToPath(new URL('../../templates/fonts/', import.meta.url));

export class Renderer {
  private browser?: Promise<Browser>;

  private constructor(
    private fonts: Font[],
    private report: Report,
  ) {}

  static async create(config: Config, report: Report) {
    const files: [string, string, 400 | 700][] = [];
    const custom = config.social.fonts;
    if (custom) {
      files.push(['Card', resolve(config.root, custom.regular), 400], ['Card', resolve(config.root, custom.bold), 700]);
    }
    for (const weight of [400, 700] as const) {
      files.push([custom ? 'Fallback' : 'Card', `${FONT_DIR}inter-latin-${weight}-normal.woff`, weight]);
      files.push(['Extended', `${FONT_DIR}inter-latin-ext-${weight}-normal.woff`, weight]);
    }
    const fonts = await Promise.all(
      files.map(async ([name, file, weight]): Promise<Font> => {
        const data = await readFile(file).catch(() => { throw new MochaError(`Font not found: ${file}`); });
        if (data.subarray(0, 4).toString() === 'wOF2') throw new MochaError(`${file} is WOFF2. Use TTF, OTF or WOFF.`);
        return { name, data, weight, style: 'normal' };
      }),
    );
    return new Renderer(fonts, report);
  }

  private svg(element: Element, width: number, height?: number): Promise<string> {
    return satori(element as never, {
      width,
      ...(height && { height }),
      fonts: this.fonts,
      loadAdditionalAsset: async (_code, segment) => {
        this.report.warn(`The card font has no glyph for "${segment}". Set social.fonts to one that does.`);
        return [];
      },
    } as Parameters<typeof satori>[1]);
  }

  /** Largest size at which the text fits. Measured, not estimated. */
  async fit(text: string, { width, sizes, maxLines, bold }: FitOptions, label: string): Promise<Record<string, unknown>> {
    const lineHeight = bold ? 1.15 : 1.4;
    const style = (fontSize: number) => ({ fontSize, lineHeight, fontWeight: bold ? 700 : 400, width, wordBreak: 'break-word' });
    for (const size of sizes) {
      const svg = await this.svg(h('div', { ...style(size), fontFamily: 'Card, Fallback, Extended' }, text), width);
      const height = Number(/height="([\d.]+)"/.exec(svg)?.[1]);
      if (height <= Math.ceil(size * lineHeight * maxLines) + 1) return style(size);
    }
    this.report.warn(`${label}: text was cut to ${maxLines} lines: "${text.slice(0, 60)}${text.length > 60 ? '...' : ''}"`);
    return { ...style(sizes.at(-1)!), display: 'block', lineClamp: maxLines };
  }

  async render(card: Element | string, width: number, height: number): Promise<Buffer> {
    if (typeof card === 'string') return this.screenshot(card, width, height);
    const root = h('div', { width, height, fontFamily: 'Card, Fallback, Extended' }, card);
    return rasterize(await this.svg(root, width, height));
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
