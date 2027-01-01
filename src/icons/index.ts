import type { Config } from '../config/schema.js';
import { inkRatio, loadMark, logoFor, themedFavicon, trimLogo, type Logo } from '../logo.js';
import { basePath } from '../meta/urls.js';
import type { Output } from '../output.js';
import { iconBackground, type Palette } from '../palette/index.js';
import { compose, draw, type ComposeOptions, type Svg } from '../svg.js';
import { escapeHtml, type Report } from '../util.js';
import { encodeIco } from './ico.js';

/** Maskable icons are cropped to a circle 80% wide. A square fits inside it at 0.8 / sqrt(2). */
export const MASKABLE_SCALE = 0.56;
const APPLE_LEGACY = [57, 60, 72, 76, 114, 120, 144, 152];
const FAVICON_FULL = [16, 32, 48, 64, 96, 128, 256];
/** Corner radius and usual space around the logo, as a share of the icon. */
const SHAPES = { none: { radius: 0, padding: 0 }, rounded: { radius: 0.22, padding: 0.14 }, circle: { radius: 0.5, padding: 0.2 } };

export async function buildIcons(config: Config, logo: Logo, palette: Palette, out: Output, report: Report) {
  const { preset, shape } = config.icons;
  const full = preset === 'full';
  const mark = await loadMark(config, logo, report);
  const behind = iconBackground(config, palette);
  const onBackground = await logoFor(mark, behind);
  const icon = (svg: Svg, width: number, height = width, bg?: string, scale = 1) => () =>
    draw(svg, { width, height, background: bg, scale });

  const ratio = inkRatio(mark);
  const stretch = Math.max(ratio, 1 / ratio);
  if (stretch > 2) report.warn(`The logo is ${stretch.toFixed(1)} times as ${ratio > 1 ? 'wide as it is tall' : 'tall as it is wide'}, so it is hard to read in a browser tab. Set logo.icon to just the symbol.`);

  // Browser tab icons are tiny, so they get all the room there is and, if wanted, a coloured shape.
  const tab = config.icons.trim ? trimLogo(mark) : mark;
  const { radius, padding } = SHAPES[shape];
  const scale = 1 - 2 * (config.icons.padding ?? padding);
  const tabLogo = shape === 'none' ? (tab.light ?? tab.color) : await logoFor(tab, behind);
  const tabOptions = (width: number): ComposeOptions => ({ width, scale, ...(shape !== 'none' && { background: behind, radius: width * radius }) });
  const tabIcon = (size: number) => () => draw(tabLogo, tabOptions(size));

  const part = (size: number) => `favicon-${size}x${size}.png`;
  const inIco = [16, 32, 48];
  inIco.forEach((size) => out.uses(part(size)));
  out.emitFile('favicon.ico', async () => encodeIco(await Promise.all(inIco.map(async (size) => ({ size, png: await out.png(part(size), size, size, tabIcon(size)) })))));
  const vector = () => (shape === 'none' ? themedFavicon(tab, scale) : compose(tabLogo, tabOptions(512)));
  if (mark.vector) out.emitFile('favicon.svg', vector);
  // iOS fills transparency with black, so this one is opaque.
  out.emitPng('apple-touch-icon.png', 180, 180, icon(onBackground, 180, 180, behind, 0.8));
  for (const size of [192, 512]) {
    out.emitPng(`icon-${size}.png`, size, size, icon(mark.color, size));
    out.emitPng(`icon-${size}-maskable.png`, size, size, icon(onBackground, size, size, behind, MASKABLE_SCALE));
  }

  for (const [name, svg] of Object.entries({ logo: logo.color, 'logo-black': logo.black, 'logo-white': logo.white })) {
    if (logo.vector) out.emitFile(`logos/${name}.svg`, () => compose(svg, { width: 1024 }));
    out.emitPng(`logos/${name}.png`, 1024, 1024, icon(svg, 1024));
  }
  out.emitPng('logos/logo-on-white.png', 1024, 1024, icon(await logoFor(logo, '#ffffff'), 1024, 1024, '#ffffff', 0.8));
  out.emitPng('logos/logo-on-black.png', 1024, 1024, icon(await logoFor(logo, '#000000'), 1024, 1024, '#000000', 0.8));

  if (full) {
    for (const size of FAVICON_FULL) out.emitPng(part(size), size, size, tabIcon(size));
    for (const size of APPLE_LEGACY) {
      out.emitPng(`apple-touch-icon-${size}x${size}.png`, size, size, icon(onBackground, size, size, behind, 0.8));
    }
    for (const [w, h] of [[70, 70], [150, 150], [310, 150], [310, 310]] as const) {
      out.emitPng(`mstile-${w}x${h}.png`, w, h, icon(onBackground, w, h, undefined, 0.7));
    }
    if (mark.vector) out.emitFile('safari-pinned-tab.svg', () => compose(mark.black, { width: 512 }));
    const src = (name: string) => escapeHtml(config.publicPath + name);
    out.emitFile(
      'browserconfig.xml',
      () => `<?xml version="1.0" encoding="utf-8"?>
<browserconfig>
  <msapplication>
    <tile>
      <square70x70logo src="${src('mstile-70x70.png')}"/>
      <square150x150logo src="${src('mstile-150x150.png')}"/>
      <square310x310logo src="${src('mstile-310x310.png')}"/>
      <wide310x150logo src="${src('mstile-310x150.png')}"/>
      <TileColor>${behind}</TileColor>
    </tile>
  </msapplication>
</browserconfig>
`,
    );
  }

  out.emitFile('site.webmanifest', () => {
    const entry = (name: string, size: number, purpose: string) => ({
      src: config.publicPath + name, sizes: `${size}x${size}`, type: 'image/png', purpose,
    });
    const manifest = {
      id: basePath(config),
      name: config.site.name,
      short_name: config.site.shortName ?? config.site.name,
      ...(config.site.description && { description: config.site.description }),
      lang: config.site.locale.replace('_', '-'),
      start_url: basePath(config),
      scope: basePath(config),
      display: 'standalone',
      background_color: palette.background,
      theme_color: palette.theme,
      icons: [192, 512].flatMap((s) => [entry(`icon-${s}.png`, s, 'any'), entry(`icon-${s}-maskable.png`, s, 'maskable')]),
    };
    return `${JSON.stringify(manifest, null, 2)}\n`;
  });
}
