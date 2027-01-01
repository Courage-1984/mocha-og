import type { Config, Page } from '../config/schema.js';
import { inkRatio, loadMark, logoFor, tileFor, trim, type Logo } from '../logo.js';
import type { Output } from '../output.js';
import { contrast, mix, readableOn } from '../palette/color.js';
import { iconBackground, type Palette } from '../palette/index.js';
import { cover, shrinkTo } from '../pixels.js';
import { platform, type Pixels } from '../platform/index.js';
import { draw } from '../svg.js';
import { dataUri, escapeHtml, hash, MochaError, Report, toText } from '../util.js';
import { BANNERS, CARD, cardPath, pageSlug, SQUARE } from './sizes.js';
import { isRtl, Renderer } from './render.js';
import { banner, builtins } from './templates.js';
import type { CardContext, CardTemplate } from './types.js';

export { BANNERS, CARD, cardPath, pageSlug } from './sizes.js';

/** Card background in its own colours. Patterns and tints stay faint enough for the small text. */
function surface(kind: Config['social']['background'], colors: Palette, muted: string): Record<string, unknown> {
  const { background, theme, text } = colors;
  const flat = { backgroundColor: background };
  if (kind === 'gradient') {
    const end = [0.3, 0.22, 0.15, 0.08].map((amount) => mix(background, theme, amount)).find((color) => contrast(muted, color) >= 4.5);
    return end ? { ...flat, backgroundImage: `linear-gradient(135deg, ${background} 25%, ${end})` } : flat;
  }
  const faint = mix(background, contrast(theme, background) > 1.3 ? theme : text, 0.16);
  if (kind === 'dots') return { ...flat, backgroundImage: `radial-gradient(circle at 50% 50%, ${faint} 12%, transparent 15%)`, backgroundSize: '28px 28px' };
  if (kind === 'grid') return { ...flat, backgroundImage: `linear-gradient(to right, ${faint} 1px, transparent 1px), linear-gradient(to bottom, ${faint} 1px, transparent 1px)`, backgroundSize: '42px 42px' };
  return flat;
}

/** Raise this when the built-in cards change their look, so that shared links pick up the new ones. */
const DESIGN = 4;

/** The card a page uses: the one it names, or the usual one for its type. */
const templateOf = (page: Page) => page.template ?? { website: 'brand', article: 'article', product: 'product', service: 'product', app: 'brand' }[page.type];

const known = new WeakMap<Uint8Array, string>();
/** Fingerprint of a file from the config. Worked out once for as long as the file stays in memory, as fonts and photos are large. */
async function fileHash(config: Config, path: string): Promise<string> {
  const data = await platform().readFile(platform().resolve(config.root, path)).catch(() => undefined);
  if (!data) return 'missing';
  if (!known.has(data)) known.set(data, hash(data));
  return known.get(data)!;
}
const fontHashes = new WeakMap<Config, Promise<string[]>>();
/** Fingerprints of the site's own fonts, which are the same for every page. */
function fontsOf(config: Config): Promise<string[]> {
  const { fonts, fallbackFonts } = config.social;
  const files = [fonts?.regular, fonts?.bold, ...fallbackFonts].filter((file) => file !== undefined);
  const made = fontHashes.get(config) ?? Promise.all(files.map((file) => fileHash(config, file)));
  fontHashes.set(config, made);
  return made;
}

/** Fingerprint of everything that goes into a page's card. Cheap, as nothing is drawn. */
export async function cardVersion(config: Config, page: Page, logo: Logo, palette: Palette): Promise<string> {
  const file = async (path?: string) => path && fileHash(config, path);
  const { title, shareTitle, description, shareDescription, type, template: name, author, datePublished, tag, price, currency, cta, locale } = page;
  // Left out: what is not on the card, and the emoji folder, which is a path that differs per computer.
  const { banners: _, square: __, tagline: ___, emoji: ____, templates, ...look } = config.social;
  const own = templateOf(page);
  const custom = Object.hasOwn(templates, own) ? templates[own] : undefined;
  return hash(JSON.stringify([
    DESIGN, title, shareTitle, description, shareDescription, type, name, author, datePublished, tag, price, currency, cta, locale,
    look, config.site.name, config.site.url, config.site.locale, palette, logo.version, ...(await fontsOf(config)),
    typeof custom === 'function' ? String(custom) : await file(custom), await file(page.image), await file(config.overrides[cardPath(page)]),
  ]));
}

async function template(config: Config, page: Page): Promise<CardTemplate> {
  const name = templateOf(page);
  const custom = Object.hasOwn(config.social.templates, name) ? config.social.templates[name] : undefined;
  if (typeof custom === 'function') return custom;
  if (typeof custom === 'string') {
    const file = platform().resolve(config.root, custom);
    const html = await platform().readFile(file).then(toText, () => { throw new MochaError(`Template not found: ${file}`); });
    return (ctx) =>
      html.replace(/\{\{\s*([\w.]+)\s*\}\}/g, (_, key: string) => {
        const value = key.split('.').reduce<unknown>((o, k) => (o && typeof o === 'object' ? (o as Record<string, unknown>)[k] : undefined), ctx);
        return value === undefined || typeof value === 'object' ? '' : escapeHtml(String(value));
      });
  }
  if (Object.hasOwn(builtins, name)) return builtins[name]!;
  throw new MochaError(`Page ${page.path} uses unknown template "${name}". Known: ${[...Object.keys(builtins), ...Object.keys(config.social.templates)].join(', ')}.`);
}

/** A page's picture in the sizes that cards ask for. */
interface Photo {
  /** Cut and resized to fill a box. */
  fill(width: number, height: number): Promise<string>;
  /** All of it, no larger than a card needs. */
  whole(): Promise<string>;
}
const resized = new WeakMap<Uint8Array, Map<string, Promise<string>>>();
/** Unpacking and resizing a photo takes long, so each size is kept for as long as the file stays in memory. */
function photoOf(data: Uint8Array, failed: (e: unknown) => never): Photo {
  let picture: Promise<Pixels> | undefined;
  const sizes = resized.get(data) ?? new Map<string, Promise<string>>();
  resized.set(data, sizes);
  const once = (key: string, change: (picture: Pixels) => Pixels) => {
    const known = sizes.get(key);
    if (known) return known;
    const made = (picture ??= platform().decode(data)).then((full) => platform().encode(change(full), 'fast')).then((png) => dataUri(png)).catch((e) => {
      sizes.delete(key);
      return failed(e);
    });
    sizes.set(key, made);
    return made;
  };
  return { fill: (width, height) => once(`${width}x${height}`, (full) => cover(full, width, height)), whole: () => once('whole', (full) => shrinkTo(full, 1200)) };
}

export async function buildSocial(config: Config, logo: Logo, palette: Palette, out: Output, report: Report) {
  const renderer = await Renderer.create(config, report);
  /** Pictures placed on cards, drawn once however many cards use them. */
  const placed = new Map<string, Promise<string>>();
  const { style } = config.social;
  const place = (size: number, on: string) => {
    const key = `${size} ${on}`;
    const known = placed.get(key);
    if (known) return known;
    const made = (async () => {
      const tile = await tileFor(logo, on, palette.background);
      return dataUri(await draw(await logoFor(logo, on), { width: size, ...(tile && { background: tile, radius: size * 0.22, scale: 0.76 }) }, 'fast'));
    })();
    placed.set(key, made);
    return made;
  };
  const ratio = inkRatio(logo);
  const placeWide = async (height: number, maxWidth: number, on: string) => {
    const tile = await tileFor(logo, on, palette.background);
    const width = Math.round(Math.min(maxWidth, height * ratio));
    const size = { width, height: Math.round(width / ratio) };
    const src = await draw(trim(await logoFor(logo, on)), { ...size, ...(tile && { background: tile, radius: size.height * 0.2, scale: 0.84 }) }, 'fast');
    return { ...size, src: dataUri(src) };
  };
  const scheme = async (colors: Palette, onTheme: string, logoOn = colors.background, fade = 0.3) => {
    const soft = mix(colors.text, colors.background, fade);
    const muted = contrast(soft, colors.background) < 4.5 ? colors.text : soft;
    return {
      colors: { ...colors, onTheme, muted },
      surface: surface(config.social.background, colors, muted),
      ...(ratio > 2 && !logo.solid && { wideLogo: (height: number, maxWidth: number) => placeWide(height, maxWidth, logoOn) }),
      logo: await place(512, logoOn),
      logoAt: (size: number, on: 'background' | 'theme' = 'background') => place(size, on === 'theme' ? colors.theme : logoOn),
    };
  };
  const { theme } = palette;
  const onTheme = readableOn(theme);
  const normal = await scheme(palette, onTheme);
  // Bold puts everything on the theme colour, so tags and buttons switch to its opposite.
  const own = style === 'bold' ? await scheme({ ...palette, background: theme, text: onTheme, theme: onTheme }, theme) : normal;
  // On a photo the text is white, whatever the site's colours. The logo has to stand out from the lightest the shaded photo can be.
  const onPhoto = style === 'photo' ? await scheme({ ...palette, background: '#0a0a0a', text: '#ffffff' }, onTheme, '#666666', 0.06) : own;
  const slugs = new Map<string, string>();

  const context = (page: Page, size: { width: number; height: number }, label: string, notes: Report, look = own, photo?: Photo, image?: string): CardContext => ({
    ...size, ...look, page, site: config.site, image, style, headingFont: renderer.headingFont,
    ...(photo && { imageAt: photo.fill }), locale: page.locale ?? config.site.locale, rtl: isRtl(page.locale ?? config.site.locale),
    fit: (value, options) => renderer.fit(value, options, { label, rtl: isRtl(page.locale ?? config.site.locale), report: notes }),
  });

  for (const page of config.pages) {
    const slug = pageSlug(page.path);
    const clash = slugs.get(slug.toLowerCase());
    if (clash) throw new MochaError(`Pages ${clash} and ${page.path} would both write og/${slug}.png.`);
    slugs.set(slug.toLowerCase(), page.path);

    const card = await template(config, page);
    const builtIn = Object.values(builtins).includes(card);
    const failed = (e: unknown): never => { throw new MochaError(`Cannot read image for ${page.path}: ${platform().resolve(config.root, page.image!)} (${(e as Error).message})`); };
    let photo: Promise<Photo> | undefined;
    for (const [suffix, size] of [['', CARD], ...(config.social.square ? [['-square', SQUARE] as const] : [])] as const) {
      const name = cardPath(page, suffix);
      out.emitPng(name, size.width, size.height, async (notes) => {
        if (page.image) photo ??= platform().readFile(platform().resolve(config.root, page.image)).catch(failed).then((data) => photoOf(data, failed));
        const loaded = await photo;
        const look = builtIn ? (loaded ? onPhoto : own) : normal;
        // Built-in cards ask for the exact size they need.
        const made = await card(context(page, size, name, notes, look, loaded, builtIn ? undefined : await loaded?.whole()));
        const png = await renderer.render(made, size.width, size.height, { rtl: isRtl(page.locale ?? config.site.locale), report: notes }, page.image ? 'jpeg' : undefined);
        if (png.length > 600_000) notes.warn(`${name} is ${Math.round(png.length / 1024)} KB. Some chat apps skip previews this large.`);
        return png;
      });
    }
  }

  if (config.social.banners) {
    const page: Page = { path: '/', title: config.site.name, description: '', type: 'website' };
    const tagline = config.social.tagline ?? config.site.description;
    for (const [name, { safe, ...size }] of Object.entries(BANNERS)) {
      const file = `social/${name}.png`;
      out.emitPng(file, size.width, size.height, async (notes) =>
        renderer.render(await banner(context(page, size, file, notes), safe, tagline), size.width, size.height, { rtl: isRtl(config.site.locale), report: notes }),
      );
    }
    // Profile pictures are cropped to a circle.
    const behind = iconBackground(config, palette);
    const avatar = await logoFor(await loadMark(config, logo, new Report()), behind);
    out.emitPng('social/avatar.png', 800, 800, () => draw(avatar, { width: 800, background: behind, scale: 0.6 }));
  }
}
