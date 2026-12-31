import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import sharp from 'sharp';
import type { Config, Page } from '../config/schema.js';
import { pageKey } from '../config/load.js';
import { logoFor, type Logo } from '../logo.js';
import type { Output } from '../output.js';
import { contrast, mix, readableOn } from '../palette/color.js';
import type { Palette } from '../palette/index.js';
import { draw } from '../svg.js';
import { dataUri, escapeHtml, MochaError, type Report } from '../util.js';
import { isRtl, Renderer } from './render.js';
import { banner, builtins } from './templates.js';
import type { CardContext, CardTemplate } from './types.js';

export const CARD = { width: 1200, height: 630 };
const SQUARE = { width: 1200, height: 1200 };

/** Cover sizes, with the part that stays visible after cropping. */
export const BANNERS: Record<string, { width: number; height: number; safe: { width: number; height: number } }> = {
  'linkedin-personal': { width: 1584, height: 396, safe: { width: 900, height: 340 } },
  'linkedin-company': { width: 4200, height: 700, safe: { width: 2600, height: 560 } },
  // Twice the 851x315 display size. Phones crop the sides.
  facebook: { width: 1702, height: 630, safe: { width: 1200, height: 560 } },
  x: { width: 1500, height: 500, safe: { width: 1200, height: 340 } },
  // YouTube documents 1235x338 at 2048 wide, which is this at 2560.
  youtube: { width: 2560, height: 1440, safe: { width: 1544, height: 423 } },
  'google-business': { width: 1024, height: 576, safe: { width: 820, height: 460 } },
};

/** "/blog/hello" -> "blog/hello", "/" -> "index". */
export function pageSlug(path: string): string {
  const parts = pageKey(path).split('/').filter(Boolean);
  const clean = parts.map((p) => p.replace(/\.html?$/, '').replace(/[^\p{L}\p{N}_-]+/gu, '-').replace(/^-+|-+$/g, '') || '-');
  return clean.join('/') || 'index';
}
export const cardPath = (page: Page) => `og/${pageSlug(page.path)}.png`;

async function template(config: Config, page: Page): Promise<CardTemplate> {
  const name = page.template ?? { website: 'brand', article: 'article', product: 'product', service: 'product' }[page.type];
  const custom = Object.hasOwn(config.social.templates, name) ? config.social.templates[name] : undefined;
  if (typeof custom === 'function') return custom;
  if (typeof custom === 'string') {
    const file = resolve(config.root, custom);
    const html = await readFile(file, 'utf8').catch(() => { throw new MochaError(`Template not found: ${file}`); });
    return (ctx) =>
      html.replace(/\{\{\s*([\w.]+)\s*\}\}/g, (_, key: string) => {
        const value = key.split('.').reduce<unknown>((o, k) => (o && typeof o === 'object' ? (o as Record<string, unknown>)[k] : undefined), ctx);
        return value === undefined || typeof value === 'object' ? '' : escapeHtml(String(value));
      });
  }
  if (Object.hasOwn(builtins, name)) return builtins[name]!;
  throw new MochaError(`Page ${page.path} uses unknown template "${name}". Known: ${[...Object.keys(builtins), ...Object.keys(config.social.templates)].join(', ')}.`);
}

export async function buildSocial(config: Config, logo: Logo, palette: Palette, out: Output, report: Report) {
  const renderer = await Renderer.create(config, report);
  const { style } = config.social;
  const scheme = async (colors: Palette, onTheme: string) => {
    const muted = mix(colors.text, colors.background, 0.3);
    return {
      colors: { ...colors, onTheme, muted: contrast(muted, colors.background) < 4.5 ? colors.text : muted },
      logo: dataUri(await draw(await logoFor(logo, colors.background), { width: 512 })),
      logoAt: async (size: number, on: 'background' | 'theme' = 'background') =>
        dataUri(await draw(await logoFor(logo, colors[on]), { width: size })),
    };
  };
  const { background, theme } = palette;
  const onTheme = readableOn(theme);
  const normal = await scheme(palette, onTheme);
  // Bold puts everything on the theme colour, so tags and buttons switch to its opposite.
  const own = style === 'bold' ? await scheme({ ...palette, background: theme, text: onTheme, theme: onTheme }, theme) : normal;
  const slugs = new Map<string, string>();

  const context = (page: Page, size: { width: number; height: number }, label: string, look = own, image?: string): CardContext => ({
    ...size, ...look, page, site: config.site, image, style, rtl: isRtl(config.site.locale),
    fit: (value, options) => renderer.fit(value, options, label),
  });

  try {
    for (const page of config.pages) {
      const slug = pageSlug(page.path);
      const clash = slugs.get(slug.toLowerCase());
      if (clash) throw new MochaError(`Pages ${clash} and ${page.path} would both write og/${slug}.png.`);
      slugs.set(slug.toLowerCase(), page.path);

      const card = await template(config, page);
      const builtIn = Object.values(builtins).includes(card);
      let image: string | undefined;
      if (page.image) {
        const file = resolve(config.root, page.image);
        image = dataUri(
          await sharp(file).rotate().resize(1200, 1200, { fit: 'inside', withoutEnlargement: true }).png().toBuffer()
            .catch((e: Error) => { throw new MochaError(`Cannot read image for ${page.path}: ${file} (${e.message})`); }),
        );
      }
      for (const [suffix, size] of [['', CARD], ...(config.social.square ? [['-square', SQUARE] as const] : [])] as const) {
        const name = `og/${slug}${suffix}.png`;
        const png = await out.emitPng(name, size.width, size.height, async () =>
          renderer.render(await card(context(page, size, name, builtIn ? own : normal, image)), size.width, size.height),
        );
        if (png.length > 600_000) report.warn(`${name} is ${Math.round(png.length / 1024)} KB. Some chat apps skip previews this large.`);
      }
    }

    if (config.social.banners) {
      const page: Page = { path: '/', title: config.site.name, description: '', type: 'website' };
      const tagline = config.social.tagline ?? config.site.description;
      for (const [name, { safe, ...size }] of Object.entries(BANNERS)) {
        const file = `social/${name}.png`;
        await out.emitPng(file, size.width, size.height, async () =>
          renderer.render(await banner(context(page, size, file), safe, tagline), size.width, size.height),
        );
      }
      // Profile pictures are cropped to a circle.
      const avatar = await logoFor(logo, background);
      await out.emitPng('social/avatar.png', 800, 800, () => draw(avatar, { width: 800, background, scale: 0.6 }));
    }
  } finally {
    await renderer.close();
  }
}
