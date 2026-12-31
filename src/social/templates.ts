import { h, img, type CardContext, type CardTemplate, type Child, type Element } from './types.js';

const domain = (url: string) => new URL(url).host.replace(/^www\./, '');

/** Shared frame: logo and site name on top, content in the middle, details below. */
function frame({ width, height, colors, logo, site }: CardContext, body: Child[], footer: Child[], side?: Element): Element {
  const pad = 72;
  return h(
    'div',
    { width, height, backgroundColor: colors.background, color: colors.text },
    h(
      'div',
      { flex: 1, flexDirection: 'column', justifyContent: 'space-between', padding: pad },
      h('div', { alignItems: 'center' }, img(logo, 72, 72), h('div', { marginLeft: 20, fontSize: 32, fontWeight: 700 }, site.name)),
      h('div', { flexDirection: 'column' }, ...body),
      h('div', { alignItems: 'center', fontSize: 26, color: colors.muted }, ...footer),
    ),
    side,
    h('div', { position: 'absolute', left: 0, bottom: 0, width, height: 12, backgroundColor: colors.theme }),
  );
}

async function heading(ctx: CardContext, width: number): Promise<Child[]> {
  const tall = ctx.height >= ctx.width;
  const { page } = ctx;
  return [
    h('div', await ctx.fit(page.title, { width, sizes: tall ? [96, 80, 68, 56] : [76, 66, 56, 48], maxLines: tall ? 5 : 3, bold: true }), page.title),
    page.description
      ? h(
          'div',
          { ...(await ctx.fit(page.description, { width, sizes: tall ? [40, 34] : [32, 28], maxLines: tall ? 5 : 2 })), marginTop: 24, color: ctx.colors.muted },
          page.description,
        )
      : undefined,
  ];
}

const pill = (ctx: CardContext, text: string) =>
  h('div', { alignSelf: 'flex-start', marginBottom: 24, padding: '8px 20px', borderRadius: 999, fontSize: 24, fontWeight: 700, backgroundColor: ctx.colors.theme, color: ctx.colors.onTheme }, text);

const brand: CardTemplate = async (ctx) =>
  frame(ctx, await heading(ctx, ctx.width - 144), [domain(ctx.site.url)].map((t) => h('div', {}, t)));

const article: CardTemplate = async (ctx) => {
  const { page, site } = ctx;
  const date = page.datePublished
    ? new Intl.DateTimeFormat(site.locale.replace('_', '-'), { dateStyle: 'long', timeZone: 'UTC' }).format(new Date(page.datePublished))
    : undefined;
  const details = [page.author, date].filter(Boolean).join('  ·  ') || domain(site.url);
  return frame(ctx, [page.tag ? pill(ctx, page.tag) : undefined, ...(await heading(ctx, ctx.width - 144))], [h('div', {}, details)]);
};

const product: CardTemplate = async (ctx) => {
  const { page, site, image, colors } = ctx;
  const tall = ctx.height >= ctx.width;
  const side = image && !tall ? Math.round(ctx.width * 0.38) : 0;
  const price =
    page.price !== undefined && page.currency
      ? new Intl.NumberFormat(site.locale.replace('_', '-'), { style: 'currency', currency: page.currency, trailingZeroDisplay: 'stripIfInteger' } as Intl.NumberFormatOptions).format(page.price)
      : undefined;
  return frame(
    ctx,
    [page.tag ? pill(ctx, page.tag) : undefined, ...(await heading(ctx, ctx.width - side - 144))],
    [
      price ? h('div', { fontSize: 44, fontWeight: 700, color: colors.text, marginRight: 28 }, price) : undefined,
      page.cta
        ? h('div', { padding: '14px 28px', borderRadius: 12, fontWeight: 700, backgroundColor: colors.theme, color: colors.onTheme }, page.cta)
        : h('div', {}, domain(site.url)),
    ],
    side ? img(image!, side, ctx.height, { objectFit: 'cover' }) : undefined,
  );
};

export const builtins: Record<string, CardTemplate> = { brand, article, product };

/** Wide cover with everything inside the area each platform keeps visible. */
export async function banner(ctx: CardContext, safe: { width: number; height: number }, tagline: string): Promise<Element> {
  const { width, height, colors, logo, site } = ctx;
  const size = Math.round(Math.min(safe.height * 0.6, safe.width * 0.2));
  const gap = Math.round(size * 0.25);
  const room = safe.width - size - gap;
  const px = (n: number) => Math.round(size * n);
  const name = await ctx.fit(site.name, { width: room, sizes: [px(0.5), px(0.4), px(0.3)], maxLines: 1, bold: true });
  const line = tagline ? await ctx.fit(tagline, { width: room, sizes: [px(0.2), px(0.17), px(0.14)], maxLines: 2 }) : undefined;
  // The measured width is a limit. Dropping it lets the group centre itself.
  const shrink = (style: Record<string, unknown>) => ({ ...style, width: undefined, maxWidth: room });
  return h(
    'div',
    { width, height, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.background, color: colors.text },
    img(logo, size, size),
    h(
      'div',
      { flexDirection: 'column', marginLeft: gap },
      h('div', shrink(name), site.name),
      line && h('div', { ...shrink(line), marginTop: px(0.06), color: colors.muted }, tagline),
    ),
    h('div', { position: 'absolute', left: 0, bottom: 0, width, height: Math.max(6, Math.round(height * 0.015)), backgroundColor: colors.theme }),
  );
}
