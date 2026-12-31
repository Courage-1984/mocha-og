# mocha-og

Favicons, logo variants, social cards, meta tags, JSON-LD and colour tokens, all from one SVG and one config file.

(Not related to the Mocha test framework.)

## Quick start

Not on npm yet. From a clone:

```sh
npm install && npm run build && npm link
```

Then in your site's folder:

```sh
mocha-og init       # writes mocha-og.config.ts
mocha-og build      # writes mocha-og-output/
```

Open `mocha-og-output/preview.html` to check the result. Needs Node 20.12 or newer.

## What you get

| Folder | Contents |
|---|---|
| `public/` | Upload this. Favicons, Apple and maskable icons, web manifest, `logos/`, `og/` share cards, `social/` covers and avatar |
| `head/` | One HTML snippet per page: icons, Open Graph, X/Twitter, canonical, JSON-LD |
| `tokens/` | CSS variables, design-token JSON, Tailwind v4 theme |

The default icon set is what current browsers use. `icons: { preset: 'full' }` adds older Apple sizes, Windows tiles and the Safari pinned tab.

## Commands

| Command | Does |
|---|---|
| `init` | Create a config file |
| `build` | Generate everything. `--scan dist` also makes cards for pages found in built HTML |
| `inject [dir]` | Add head tags and assets to built HTML. Safe to run again |
| `validate` | Check config, page text, JSON-LD and that referenced files exist |
| `palette <source>` | Print the colours in an SVG, token JSON or Coolors URL |

`inject` keeps tags and files that are already there and tells you about them. Use `--dry-run` to look first, `--replace` to swap existing tags and `--force` to overwrite existing files. Existing JSON-LD is never removed.

## Config

```ts
import { defineConfig } from 'mocha-og';

export default defineConfig({
  site: { name: 'Bean There', url: 'https://beanthere.example', description: 'Small-batch coffee.', locale: 'en_US' },
  logo: './logo.svg', // or { src, black, white }
  colors: { theme: '#7c4a2d' }, // optional: read from the logo otherwise
  palette: './tokens.json', // optional: design tokens, Figma variables or a Coolors URL
  overrides: { 'favicon-16x16.png': './icons/16.svg' },
  organization: { type: 'LocalBusiness', telephone: '...', address: { addressLocality: '...' } },
  pages: [
    { path: '/', title: 'Home', description: '...' },
    { path: '/blog/hello', type: 'article', title: 'Hello', author: 'Sam', datePublished: '2026-01-31' },
    { path: '/shop/blend', type: 'product', title: 'Blend', price: 24, currency: 'USD', cta: 'Order' },
  ],
});
```

`pages` can also be the path of a JSON file. All options are in [src/config/schema.ts](src/config/schema.ts).

**Overrides** use the file's path inside `public/`. The 16, 32 and 48px `favicon-NxN.png` overrides also go into `favicon.ico`. Detailed logos usually need a simpler 16px version. Logos with glows or gradients may need their own black and white files.

## Your own card design

```ts
import { defineConfig, h } from 'mocha-og';

export default defineConfig({
  // ...
  social: {
    templates: {
      simple: ({ page, colors, width, height }) =>
        h('div', { width, height, padding: 80, fontSize: 80, color: colors.text, backgroundColor: colors.background }, page.title),
      poster: './poster.html',
    },
  },
  pages: [{ path: '/', title: 'Home', template: 'poster' }],
});
```

Functions are drawn with [Satori](https://github.com/vercel/satori), which supports a subset of CSS. HTML files can use any CSS and are drawn in Chromium, so they need `npm install -D playwright && npx playwright install chromium`. See [the example](examples/demo/poster.html). Card fonts must be TTF, OTF or WOFF.

## Good to know

- Platforms change their cover sizes. The LinkedIn company (4200x700) and Google Business (1024x576) sizes come from third-party guides or convention, not official documentation.
- Only use configs, templates and logos you trust. Configs run as code.

## Licence

MIT. The Logi-Ink logo and the bundled Inter font have their own terms: see [NOTICE](NOTICE).
