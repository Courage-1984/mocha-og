# mocha-og

One logo in, every icon and share image out: favicons, app icons, share cards, profile covers, logo versions, meta tags, structured data and a sitemap.

**[Open the studio](https://courage-1984.github.io/mocha-og/)** to use it in your browser. Nothing you add is uploaded.

![The studio: settings on the left, and on the right the share image, chat preview and browser tab of a coffee site](docs/studio.png)

(Not related to the Mocha test framework.)

## Share cards

Every page gets its own card. There are five styles, four backgrounds and six title fonts, or you can bring your own font or design. In Chrome and Edge the studio can also use the fonts on your computer.

| | |
|---|---|
| ![Split style](docs/card-split.png) `split` | ![Photo style](docs/card-photo.png) `photo`, with your picture |
| ![Bold style on a grid](docs/card-bold.png) `bold` on a `grid` | ![Centered style on a gradient](docs/card-centered.png) `centered` on a `gradient` |

## In the browser

Add a logo in the studio, see everything live, download the pack. Projects can be exported and built with the command line tool, and the other way round.

**Check and fix** shows how your existing pages look when someone shares them and what is wrong. Add a zip of your site or paste one page. With a logo in the studio you also get the pages back with everything in place.

Three things need the command line: checking a live address, cards designed in your own HTML or code, and logos with live text (or convert the text to outlines first).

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

| Command | Does |
|---|---|
| `init` | Create a config file |
| `build` | Generate everything. `--scan dist` also makes cards for pages found in built HTML |
| `inject [dir]` | Add head tags and assets to built HTML. Safe to run again |
| `check <site>` | Show how a folder or a live address looks when shared, and what is wrong |
| `validate` | Check config, page text, JSON-LD and that referenced files exist |
| `palette <source>` | Print the colours in an SVG, token JSON or Coolors URL |

### Checking a site

```sh
mocha-og check https://example.com          # one page
mocha-og check https://example.com --all    # the pages in its sitemap, up to --max 50
mocha-og check dist                         # a folder of built pages
```

It needs no config. The exit code is 1 when something is broken, such as a share image that does not exist, so it can guard a build. `--json` prints the result for other tools.

### Adding tags to your pages

`inject` keeps tags and files that are already there and tells you about them. Files it added earlier are updated, as long as nobody has changed them since. Use `--dry-run` to look first, `--replace` to swap existing tags and `--force` to overwrite existing files. Existing JSON-LD and your `robots.txt` are never replaced. Neither are share titles and descriptions you wrote yourself, on pages that are not in the config.

**Run `inject` after every site build.** Most build tools recreate `dist` each time, which removes everything `inject` added. The site still works, so the missing previews and icons are easy to overlook. Make it part of the build command:

```json
"build": "vite build && mocha-og inject dist"
```

If you edit the HTML by hand and have no build step, the tags stay put.

## What you get

| Folder | Contents |
|---|---|
| `public/` | Upload this. Favicons, Apple and maskable icons, web manifest, `sitemap.xml`, `robots.txt`, `logos/`, `og/` share cards, `social/` covers and avatar |
| `head/` | One HTML snippet per page: icons, Open Graph, X/Twitter, canonical, JSON-LD |
| `tokens/` | CSS variables, design-token JSON, Tailwind v4 theme |
| `root/` | Only when `publicPath` is a folder: files that must sit at the top of your site |

The default icon set is what current browsers use. `icons: { preset: 'full' }` adds older Apple sizes, Windows tiles and the Safari pinned tab.

## Config

```ts
import { defineConfig } from 'mocha-og';

export default defineConfig({
  site: { name: 'Bean There', url: 'https://beanthere.example', description: 'Small-batch coffee.', locale: 'en_US' },
  logo: './logo.svg', // or { src, icon, black, white, dark }
  colors: { theme: '#7c4a2d' }, // optional: read from the logo otherwise
  palette: './tokens.json', // optional: design tokens, Figma variables or a Coolors URL
  icons: { shape: 'rounded', background: '#7c4a2d' }, // optional: a shape behind browser tab icons
  overrides: { 'favicon-16x16.png': './icons/16.svg' },
  social: { style: 'split', background: 'plain', font: 'fraunces' },
  organization: { type: 'LocalBusiness', telephone: '...', address: { addressLocality: '...' } },
  siteFiles: { llms: true }, // sitemap and robots are on, llms.txt is off
  pages: [
    { path: '/', title: 'Home', description: '...', shareTitle: 'Coffee roasted on Tuesdays' },
    { path: '/blog/hello', type: 'article', title: 'Hello', author: 'Sam', datePublished: '2026-01-31' },
    { path: '/shop/blend', type: 'product', title: 'Blend', price: 24, currency: 'USD', cta: 'Order', image: './blend.jpg' },
    { path: '/fr', title: 'Bonjour', locale: 'fr_FR' },
  ],
});
```

`pages` can also be the path of a JSON file. All options are in [src/config/schema.ts](src/config/schema.ts).

**Small icons:** a logo with a symbol and a name is unreadable in a browser tab. Set `logo.icon` to just the symbol. Empty space around the logo is cut from tab icons; `icons: { trim: false }` keeps it.

**Overrides** use the file's path inside `public/`. The 16, 32 and 48px `favicon-NxN.png` overrides also go into `favicon.ico`. Logos with glows or gradients may need their own black and white files.

**Logos** can also be PNG, WebP or JPEG, ideally 512px or larger. You then get no SVG favicon or SVG logo files.

**Dark and light tabs:** if the logo is hard to see on a dark browser tab, `favicon.svg` switches to the white version, or to `logo.dark` if you set it. A white logo turns black in light tabs.

**Pictures on cards:** a page with an `image` gets a JPEG card, as a PNG would be too large for some chat apps.

**Your own font:** set `social.fonts: { regular: './Brand.ttf', bold: './Brand-Bold.ttf' }`. TTF, OTF, TTC, WOFF and WOFF2 all work. A variable font needs no separate bold, as every weight is taken from the one file (use its TTF or OTF version for that). Add `use: 'titles'` to keep small text in Inter. In the studio you can add a file, or pick a font from your computer in Chrome and Edge.

**Changed cards:** share image addresses end in `?v=` and a code that changes with the card, so that apps fetch the new one.

**Sitemap and robots.txt:** if your site already has them, `inject` keeps yours. A site in a folder gets no `robots.txt`, as crawlers only read it at the top of a domain.

**Sites in a subfolder**, such as GitHub Pages: include the folder in `site.url` (`https://you.github.io/repo/`) and write page paths without it (`/about`).

## Emoji and other scripts

- Emoji: `npm install -D @twemoji/svg`, or point `social.emoji` at a folder of SVGs named by code point.
- Hebrew, Arabic, Japanese and others: list font files in `social.fallbackFonts`, or add one under Share images in the studio. Cards are laid out right to left when the language of the page calls for it.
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
- Google stopped showing FAQ results in 2026. `faq` on a page still writes the markup, which other services can read.
- Only use configs, templates and logos you trust. Configs run as code.

## Development

| Command | Does |
|---|---|
| `npm test` | Test the engine and command line tool. Fails when any line is not tested |
| `npm run web:dev` | Run the studio locally |
| `npm run web:build` | Build the studio into `web/dist` |
| `npm run test:web` | Test the built studio. Set `BROWSERS=chromium,firefox,webkit` for all three |
| `node scripts/cover-studio.mjs` | Show which studio code the tests do not reach |
| `npm run showcase` | Make the pictures in `docs/` again, after changing how cards or icons look |

The engine in `src/` is shared. `src/platform/node.ts` and `web/src/platform.ts` supply what differs: files, fonts and image decoding. Every push to `main` tests and publishes the studio. After that, and every Monday, GitHub tries the published page in Safari, Chrome, Edge and Firefox, on iPhone and iPad simulators and on an Android emulator.

**If a change does not show up on the live page,** a test stopped it and the old version stays online. The Actions tab on GitHub says which one. The usual reasons:

- A line in `src/` has no test. `npm test` lists it.
- A new button or field in the studio, or a new command or option, has no test. Add it to `tests/web/controls.test.ts` or `tests/cli.test.ts`.
- Cards or icons look different from the pictures in `tests/looks`. If that was the idea, run `npx vitest run tests/looks.test.ts` with `UPDATE_LOOKS=1` set, and look at the new pictures before you commit them.

## Licence

MIT. The Logi-Ink logo, fonts, emoji and renderer have their own terms: see [NOTICE](NOTICE).
