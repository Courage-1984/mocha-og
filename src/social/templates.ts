import { shownAddress } from './sizes.js';
import { h, img, type CardContext, type CardTemplate, type Child, type Element } from './types.js';

const PAD = 72;
const oneLine = (maxWidth: number) => ({ display: 'block', lineClamp: 1, maxWidth, wordBreak: 'break-all' });

interface Layout {
  tag?: string;
  /** Height of the bottom row. */
  footerHeight: number;
  footer: (width: number) => Child[];
}

/** Shared frame: site name on top, title in the middle, details below, picture or logo panel beside it. */
async function card(ctx: CardContext, { tag, footer, footerHeight }: Layout): Promise<Element> {
  const { width, height, colors, site, page, image, style } = ctx;
  const heading = page.shareTitle ?? page.title;
  const about = page.shareDescription ?? page.description;
  const tall = height >= width;
  const panel = image || style === 'split' ? Math.round((tall ? height : width) * 0.38) : 0;
  const room = width - (tall ? 0 : panel) - PAD * 2;
  const showLogo = style !== 'split' || Boolean(image);

  // The title comes first: it only leaves the description more lines while it still fits itself.
  const small = tall ? 30 : 24;
  const free = height - (tall ? panel : 0) - PAD * 2 - 72 - footerHeight - 40 - (tag ? 72 : 0);
  const fitTitle = (lines: number, quiet: boolean) =>
    ctx.fit(heading, {
      width: room,
      sizes: tall ? [96, 80, 68, 56, 48, 40] : [76, 66, 56, 48, 40],
      maxLines: tall ? 5 : 4,
      maxHeight: free - (about ? lines * small * 1.4 + 24 : 0),
      bold: true,
      quiet,
    });
  let title = await fitTitle(panel || tall ? 3 : 2, true);
  if (title.cut) title = await fitTitle(1, false);
  const description = about
    ? await ctx.fit(about, {
        width: room,
        sizes: tall ? [40, 34, 30] : [32, 28, 24],
        maxLines: tall || panel ? 4 : 3,
        preferLines: tall && !panel ? 3 : 2,
        maxHeight: free - title.height - 24,
      })
    : undefined;

  const content = h(
    'div',
    { flex: 1, flexDirection: 'column', justifyContent: 'space-between', padding: PAD },
    h(
      'div',
      { alignItems: 'center', height: 72 },
      showLogo && img(await ctx.logoAt(72), 72, 72, { [ctx.rtl ? 'marginLeft' : 'marginRight']: 20 }),
      h('div', { ...oneLine(room - 92), fontSize: 32, fontWeight: 700 }, site.name),
    ),
    h(
      'div',
      { flexDirection: 'column' },
      tag && h('div', { alignSelf: 'flex-start', marginBottom: 24, padding: '8px 20px', borderRadius: 999, fontSize: 24, fontWeight: 700, backgroundColor: colors.theme, color: colors.onTheme }, h('div', oneLine(room - 40), tag)),
      h('div', title.style, heading),
      description && h('div', { ...description.style, marginTop: 24, color: colors.muted }, about),
    ),
    h('div', { alignItems: 'center', height: footerHeight, fontSize: 26, color: colors.muted }, ...footer(room)),
  );
  const box = tall ? { width, height: panel } : { width: panel, height };
  const mark = Math.round(Math.min(box.width, box.height) * 0.62);
  const side = panel
    ? image
      ? img(image, box.width, box.height, { objectFit: 'cover' })
      : h('div', { ...box, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.theme }, img(await ctx.logoAt(mark, 'theme'), mark, mark))
    : undefined;
  return h(
    'div',
    { width, height, flexDirection: tall ? 'column' : 'row', backgroundColor: colors.background, color: colors.text },
    tall && side,
    content,
    !tall && side,
    style === 'clean' && h('div', { position: 'absolute', left: 0, bottom: 0, width, height: 12, backgroundColor: colors.theme }),
  );
}

const brand: CardTemplate = (ctx) =>
  card(ctx, { footerHeight: 36, footer: (width) => [h('div', oneLine(width), shownAddress(ctx.site.url))] });

const article: CardTemplate = (ctx) => {
  const { page, site } = ctx;
  const date = page.datePublished
    ? new Intl.DateTimeFormat(ctx.locale.replace('_', '-'), { dateStyle: 'long', timeZone: 'UTC' }).format(new Date(page.datePublished.slice(0, 10)))
    : undefined;
  const details = [page.author, date].filter(Boolean).join('  ·  ') || shownAddress(site.url);
  return card(ctx, { tag: page.tag, footerHeight: 36, footer: (width) => [h('div', oneLine(width), details)] });
};

const product: CardTemplate = (ctx) => {
  const { page, site, colors } = ctx;
  const price =
    page.price !== undefined && page.currency
      ? new Intl.NumberFormat(ctx.locale.replace('_', '-'), { style: 'currency', currency: page.currency, trailingZeroDisplay: 'stripIfInteger' } as Intl.NumberFormatOptions).format(page.price)
      : undefined;
  return card(ctx, {
    tag: page.tag,
    footerHeight: price || page.cta ? 64 : 36,
    footer: (width) => [
      price && h('div', { flexShrink: 0, fontSize: 44, fontWeight: 700, color: colors.text, [ctx.rtl ? 'marginLeft' : 'marginRight']: 28 }, price),
      page.cta
        ? h('div', { padding: '14px 28px', borderRadius: 12, fontWeight: 700, backgroundColor: colors.theme, color: colors.onTheme }, h('div', oneLine(price ? width * 0.55 : width - 56), page.cta))
        : h('div', oneLine(price ? width * 0.55 : width), shownAddress(site.url)),
    ],
  });
};

export const builtins: Record<string, CardTemplate> = { brand, article, product };

/** Wide cover with everything inside the area each platform keeps visible. */
export async function banner(ctx: CardContext, safe: { width: number; height: number }, tagline: string): Promise<Element> {
  const { width, height, colors, site } = ctx;
  const size = Math.round(Math.min(safe.height * 0.6, safe.width * 0.2));
  const gap = Math.round(size * 0.25);
  const room = safe.width - size - gap;
  const px = (n: number) => Math.round(size * n);
  const name = await ctx.fit(site.name, { width: room, sizes: [0.5, 0.4, 0.3, 0.22].map(px), maxLines: 2, preferLines: 1, bold: true });
  const line = tagline ? await ctx.fit(tagline, { width: room, sizes: [0.2, 0.17, 0.14].map(px), maxLines: 3, preferLines: 2 }) : undefined;
  // The measured width is a limit. Dropping it lets the group centre itself.
  const shrink = (style: Record<string, unknown>) => ({ ...style, width: undefined, maxWidth: room });
  return h(
    'div',
    { width, height, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.background, color: colors.text },
    img(await ctx.logoAt(size), size, size),
    h(
      'div',
      { flexDirection: 'column', [ctx.rtl ? 'marginRight' : 'marginLeft']: gap },
      h('div', shrink(name.style), site.name),
      line && h('div', { ...shrink(line.style), marginTop: px(0.06), color: colors.muted }, tagline),
    ),
    ctx.style !== 'bold' && h('div', { position: 'absolute', left: 0, bottom: 0, width, height: Math.max(6, Math.round(height * 0.015)), backgroundColor: colors.theme }),
  );
}
