import type { Config } from '../config/schema.js';
import { logoFor, type Logo } from '../logo.js';
import type { Output } from '../output.js';
import type { Palette } from '../palette/index.js';
import { compose, rasterize, type Svg } from '../svg.js';
import { escapeHtml } from '../util.js';
import { encodeIco } from './ico.js';

/** Maskable icons are cropped to a circle 80% wide. A square fits inside it at 0.8 / sqrt(2). */
export const MASKABLE_SCALE = 0.56;
const APPLE_LEGACY = [57, 60, 72, 76, 114, 120, 144, 152];
const FAVICON_FULL = [16, 32, 48, 64, 96, 128, 256];

export async function buildIcons(config: Config, logo: Logo, palette: Palette, out: Output) {
  const full = config.icons.preset === 'full';
  const { background, theme } = palette;
  const onBackground = await logoFor(logo, background);
  const draw = (svg: Svg, width: number, height = width, bg?: string, scale = 1) => () =>
    rasterize(compose(svg, { width, height, background: bg, scale }));

  const ico: { size: number; png: Buffer }[] = [];
  for (const size of [16, 32, 48]) {
    ico.push({ size, png: await out.png(`favicon-${size}x${size}.png`, size, size, draw(logo.color, size)) });
  }
  await out.emitFile('favicon.ico', () => encodeIco(ico));
  await out.emitFile('favicon.svg', () => compose(logo.color, { width: 512 }));
  // iOS fills transparency with black, so this one is opaque.
  await out.emitPng('apple-touch-icon.png', 180, 180, draw(onBackground, 180, 180, background, 0.8));
  for (const size of [192, 512]) {
    await out.emitPng(`icon-${size}.png`, size, size, draw(logo.color, size));
    await out.emitPng(`icon-${size}-maskable.png`, size, size, draw(onBackground, size, size, background, MASKABLE_SCALE));
  }

  for (const [name, svg] of Object.entries({ logo: logo.color, 'logo-black': logo.black, 'logo-white': logo.white })) {
    await out.emitFile(`logos/${name}.svg`, () => compose(svg, { width: 1024 }));
    await out.emitPng(`logos/${name}.png`, 1024, 1024, draw(svg, 1024));
  }
  await out.emitPng('logos/logo-on-white.png', 1024, 1024, draw(await logoFor(logo, '#ffffff'), 1024, 1024, '#ffffff', 0.8));
  await out.emitPng('logos/logo-on-black.png', 1024, 1024, draw(await logoFor(logo, '#000000'), 1024, 1024, '#000000', 0.8));

  if (full) {
    for (const size of FAVICON_FULL) await out.emitPng(`favicon-${size}x${size}.png`, size, size, draw(logo.color, size));
    for (const size of APPLE_LEGACY) {
      await out.emitPng(`apple-touch-icon-${size}x${size}.png`, size, size, draw(onBackground, size, size, background, 0.8));
    }
    for (const [w, h] of [[70, 70], [150, 150], [310, 150], [310, 310]] as const) {
      await out.emitPng(`mstile-${w}x${h}.png`, w, h, draw(onBackground, w, h, undefined, 0.7));
    }
    await out.emitFile('safari-pinned-tab.svg', () => compose(logo.black, { width: 512 }));
    const src = (name: string) => escapeHtml(config.publicPath + name);
    await out.emitFile(
      'browserconfig.xml',
      () => `<?xml version="1.0" encoding="utf-8"?>
<browserconfig>
  <msapplication>
    <tile>
      <square70x70logo src="${src('mstile-70x70.png')}"/>
      <square150x150logo src="${src('mstile-150x150.png')}"/>
      <square310x310logo src="${src('mstile-310x310.png')}"/>
      <wide310x150logo src="${src('mstile-310x150.png')}"/>
      <TileColor>${background}</TileColor>
    </tile>
  </msapplication>
</browserconfig>
`,
    );
  }

  await out.emitFile('site.webmanifest', () => {
    const icon = (name: string, size: number, purpose: string) => ({
      src: config.publicPath + name, sizes: `${size}x${size}`, type: 'image/png', purpose,
    });
    const manifest = {
      id: '/',
      name: config.site.name,
      short_name: config.site.shortName ?? config.site.name,
      ...(config.site.description && { description: config.site.description }),
      lang: config.site.locale.replace('_', '-'),
      start_url: '/',
      scope: '/',
      display: 'standalone',
      background_color: background,
      theme_color: theme,
      icons: [192, 512].flatMap((s) => [icon(`icon-${s}.png`, s, 'any'), icon(`icon-${s}-maskable.png`, s, 'maskable')]),
    };
    return `${JSON.stringify(manifest, null, 2)}\n`;
  });
}
