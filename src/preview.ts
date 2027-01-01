import type { Config } from './config/schema.js';
import type { Palette } from './palette/index.js';
import { shades } from './palette/color.js';
import { pageUrl } from './meta/urls.js';
import { cardPath } from './social/sizes.js';
import { escapeHtml as e } from './util.js';

export function previewHtml(config: Config, palette: Palette, files: string[], warnings: string[]): string {
  const pics = (prefix: string) => files.filter((f) => f.startsWith(`public/${prefix}`) && /\.(png|svg)$/.test(f));
  const figure = (f: string) => `<figure><img loading="lazy" src="${e(encodeURI(f))}" alt=""><figcaption>${e(f.replace('public/', ''))}</figcaption></figure>`;
  const icons = files.filter((f) => /^public\/[^/]+\.(png|svg|ico)$/.test(f));
  const swatch = (name: string, hex: string) => `<div class="swatch"><i style="background:${hex}"></i>${name}<br><code>${hex}</code></div>`;
  const cards = config.pages.map(
    (p) => `<article><img loading="lazy" src="${e(encodeURI(`public/${cardPath(p)}`))}" alt=""><div><small>${e(new URL(pageUrl(config, p)).host)}</small><b>${e(p.shareTitle ?? p.title)}</b><p>${e(p.shareDescription ?? p.description)}</p></div></article>`,
  );
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>${e(config.site.name)} assets</title>
<style>
:root{color-scheme:light dark}
body{font:16px/1.5 system-ui,sans-serif;max-width:1100px;margin:0 auto;padding:24px}
h2{margin-top:48px}
.grid{display:flex;flex-wrap:wrap;gap:20px;align-items:flex-end}
figure{margin:0;max-width:100%}figcaption,small,code{font-size:13px;opacity:.75}
figure img{display:block;max-width:160px;max-height:160px;background:repeating-conic-gradient(#8883 0 25%,#0000 0 50%) 0 0/16px 16px}
.wide img{max-width:min(500px,100%);max-height:none}
article{width:min(500px,100%);border:1px solid #8886;border-radius:12px;overflow:hidden}
article img{display:block;width:100%}article div{padding:12px 16px}article b,article small{display:block}article p{margin:4px 0 0}
.swatch{font-size:13px}.swatch i{display:block;width:72px;height:48px;border-radius:8px;border:1px solid #8886}
</style></head><body>
<h1>${e(config.site.name)}</h1>
${warnings.length ? `<h2>Warnings</h2><ul>${warnings.map((w) => `<li>${e(w)}</li>`).join('')}</ul>` : ''}
<h2>Colours</h2><div class="grid">${Object.entries(palette).map(([n, c]) => swatch(n, c)).join('')}</div>
<div class="grid" style="margin-top:20px">${Object.entries(shades(palette.theme)).map(([n, c]) => swatch(n, c)).join('')}</div>
<h2>Share cards</h2><div class="grid">${cards.join('') || 'No pages configured.'}</div>
<h2>Icons</h2><div class="grid">${icons.map(figure).join('')}</div>
<h2>Logos</h2><div class="grid">${pics('logos/').map(figure).join('')}</div>
<h2>Profile images</h2><div class="grid wide">${pics('social/').map(figure).join('')}</div>
</body></html>
`;
}
