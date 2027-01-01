# mocha-og

Favicons, logo variants, social cards, meta tags, JSON-LD and colour tokens, all from one SVG and one config file.

(Not related to the Mocha test framework.)

## In the browser

**[Open the studio](https://courage-1984.github.io/mocha-og/)**: add a logo, see everything live, download the pack. It runs entirely in your browser, so nothing is uploaded. Projects can be exported and built with the command line tool, and the other way round.

Two things need the command line: cards designed in your own HTML or code, and logos with live text (or convert the text to outlines first).

## On the command line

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

`inject` keeps tags and files that are already there and tells you about them. Files it added earlier are updated, as long as nobody has changed them since. Use `--dry-run` to look first, `--replace` to swap existing tags and `--force` to overwrite existing files. Existing JSON-LD is never removed.

**Run `inject` after every site build.** Most build tools recreate `dist` each time, which removes everything `inject` added. The site still works, so the missing previews and icons are easy to overlook. Make it part of the build command:

```json
"build": "vite build && mocha-og inject dist"
```

If you edit the HTML by hand and have no build step, the tags stay put.

## Config

```ts
import { defineConfig } from 'mocha-og';

export default defineConfig({
  site: { name: 'Bean There', url: 'https://beanthere.example', description: 'Small-batch coffee.', locale: 'en_US' },
  logo: './logo.svg', // or { src, black, white, dark }
  colors: { theme: '#7c4a2d' }, // optional: read from the logo otherwise
  palette: './tokens.json', // optional: design tokens, Figma variables or a Coolors URL
  overrides: { 'favicon-16x16.png': './icons/16.svg' },
  social: { style: 'split' }, // 'clean' (default), 'bold' or 'split'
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

**Logos** can also be PNG, WebP or JPEG, ideally 512px or larger. You then get no SVG favicon or SVG logo files.

**Dark tabs:** if the logo is hard to see on a dark browser tab, `favicon.svg` switches to the white version, or to `logo.dark` if you set it.

**Sites in a subfolder**, such as GitHub Pages: include the folder in `site.url` (`https://you.github.io/repo/`) and write page paths without it (`/about`).

## Emoji and other scripts

- Emoji: `npm install -D @twemoji/svg`, or point `social.emoji` at a folder of SVGs named by code point.
- Hebrew, Arabic, Japanese and others: list font files in `social.fallbackFonts`. Cards are laid out right to left when `site.locale` calls for it.
- For Arabic use Cairo, IBM Plex Sans Arabic or Amiri. The card renderer misplaces the dots of Noto Sans Arabic.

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

Functions are drawn with [Satori](https://github.com/vercel/satori), which supports a subset of CSS. HTML files can use any CSS and are drawn in Chromium, so they need `npm install -D playwright && npx playwright install chromium`. See [the example](examples/demo/poster.html).

## Good to know

- Platforms change their cover sizes. LinkedIn's were checked against its own help pages on 1 January 2027. The Google Business size (1024x576) is a convention, not official.
- Only use configs, templates and logos you trust. Configs run as code.

## Development

| Command | Does |
|---|---|
| `npm test` | Test the engine and command line tool |
| `npm run web:dev` | Run the studio locally |
| `npm run web:build` | Build the studio into `web/dist` |
| `npm run test:web` | Test the built studio. Set `BROWSERS=chromium,firefox,webkit` for all three |

The engine in `src/` is shared. `src/platform/node.ts` and `web/src/platform.ts` supply what differs: files, fonts and image decoding. Every push to `main` tests and publishes the studio.

## Licence

MIT. The Logi-Ink logo, fonts, emoji and renderer have their own terms: see [NOTICE](NOTICE).
