import satori, { type Font } from 'satori';
import type { Config } from '../config/schema.js';
import { platform } from '../platform/index.js';
import { rasterize } from '../svg.js';
import { dataUri, MochaError, type Report } from '../util.js';
import { h, type Element, type FitOptions } from './types.js';

const RTL = /^(ar|ckb|dv|fa|he|ps|sd|ug|ur|yi)_/;
export const isRtl = (locale: string) => RTL.test(locale);

interface Task {
  rtl: boolean;
  report: Report;
}

export class Renderer {
  private constructor(
    private fonts: Font[],
    private family: string,
    readonly headingFont: string,
    private emoji: ReturnType<ReturnType<typeof platform>['emoji']>,
  ) {}

  static async create(config: Config, report: Report) {
    const { fonts: custom, fallbackFonts } = config.social;
    const { font } = config.social;
    const files: { name: string; file: string; weight: 400 | 700; bundled?: boolean }[] = [];
    const add = (name: string, file: string, weight: 400 | 700) => files.push({ name, file: platform().resolve(config.root, file), weight });
    if (custom) {
      add('Custom', custom.regular, 400);
      add('Custom', custom.bold ?? custom.regular, 700);
    }
    const ownHeading = !custom && font !== 'inter';
    if (ownHeading) for (const set of ['latin', 'latin-ext']) files.push({ name: `Heading ${set}`, file: `${font}-${set}-700-normal.woff2`, weight: 700, bundled: true });
    for (const weight of [400, 700] as const) {
      files.push({ name: 'Inter', file: `inter-latin-${weight}-normal.woff`, weight, bundled: true });
      files.push({ name: 'Inter Ext', file: `inter-latin-ext-${weight}-normal.woff`, weight, bundled: true });
    }
    fallbackFonts.forEach((file, i) => add(`Fallback ${i + 1}`, file, 400));
    if (files.some(({ file }) => /noto.*arabic/i.test(file))) {
      report.warn('Satori misplaces the dots of Noto Sans Arabic. Cairo, IBM Plex Sans Arabic and Amiri come out right.');
    }
    const fonts = await Promise.all(
      files.map(async ({ name, file, weight, bundled }): Promise<Font> => {
        const data = await (bundled ? platform().font(file) : platform().readFile(file)).catch(() => { throw new MochaError(`Font not found: ${file}`); });
        return { name, data: data as Font['data'], weight, style: 'normal' };
      }),
    );
    const names = [...new Set(files.map(({ name }) => name))];
    const family = names.filter((name) => !name.startsWith('Heading ')).join(', ');
    return new Renderer(fonts, family, names.join(', '), platform().emoji(config));
  }

  private async asset(code: string, segment: string, report: Report): Promise<string | []> {
    if (code === 'emoji') {
      if (!this.emoji) {
        report.warn(`Cards leave out emoji such as ${segment}. To draw them: npm install -D @twemoji/svg`);
        return [];
      }
      // Twemoji names drop the variation selector, except in joined sequences.
      const points = [...segment].map((c) => c.codePointAt(0)!.toString(16));
      const names = [points.join('-'), points.filter((p) => p !== 'fe0f').join('-')];
      for (const name of segment.includes('\u200d') ? names : names.reverse()) {
        const svg = await this.emoji(name);
        if (svg) return dataUri(svg, 'image/svg+xml');
      }
      report.warn(`No emoji picture for ${segment}.`);
      return [];
    }
    report.warn(`The card fonts have no glyph for "${segment}". Add a font that does to social.fallbackFonts.`);
    return [];
  }

  private svg(element: Element, report: Report, width: number, height?: number): Promise<string> {
    return satori(element as never, {
      width,
      ...(height && { height }),
      fonts: this.fonts,
      loadAdditionalAsset: (code: string, segment: string) => this.asset(code, segment, report),
    } as Parameters<typeof satori>[1]);
  }

  private root(style: Record<string, unknown>, child: Element | string, rtl: boolean) {
    return h('div', { fontFamily: this.family, ...(rtl && { direction: 'rtl' }), ...style }, child);
  }

  /** Largest size at which the text fits. Measured, not estimated. */
  async fit(text: string, { width, sizes, maxLines, preferLines = maxLines, maxHeight = Infinity, bold, quiet }: FitOptions, { label, rtl, report }: Task & { label: string }) {
    const lineHeight = bold ? 1.15 : 1.4;
    const style = (fontSize: number) => ({ fontSize, lineHeight, fontWeight: bold ? 700 : 400, ...(bold && { fontFamily: this.headingFont }), width, wordBreak: 'break-word', textWrap: 'balance' });
    const tries = sizes.map((size) => ({ size, lines: preferLines }));
    if (preferLines < maxLines) tries.push({ size: sizes.at(-1)!, lines: maxLines });
    for (const { size, lines } of tries) {
      const svg = await this.svg(this.root(style(size), text, rtl), report, width);
      const height = Number(/height="([\d.]+)"/.exec(svg)?.[1]);
      if (height <= Math.ceil(size * lineHeight * lines) + 1 && height <= maxHeight) return { style: style(size), height, cut: false };
    }
    const size = sizes.at(-1)!;
    const lines = Math.max(1, Math.min(maxLines, Math.floor(maxHeight / (size * lineHeight))));
    if (!quiet) report.warn(`${label}: text was cut to ${lines} line${lines > 1 ? 's' : ''}: "${text.slice(0, 60)}${text.length > 60 ? '...' : ''}"`);
    return { style: { ...style(size), textWrap: 'wrap', display: 'block', lineClamp: lines }, height: lines * size * lineHeight, cut: true };
  }

  async render(card: Element | string, width: number, height: number, { rtl, report }: Task, as?: 'jpeg'): Promise<Uint8Array> {
    if (typeof card !== 'string') return rasterize(await this.svg(this.root({ width, height }, card, rtl), report, width, height), as);
    const { screenshot } = platform();
    if (!screenshot) throw new MochaError('HTML card templates only work with the command line tool.');
    // Browsers save screenshots quickly rather than small.
    return platform().encode(await platform().decode(await screenshot(card, width, height)), as);
  }
}
