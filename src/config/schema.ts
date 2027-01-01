import { parse } from 'culori';
import { z } from 'zod';
import type { CardTemplate } from '../social/types.js';

const color = z.string().refine((s) => (parse(s)?.alpha ?? (parse(s) ? 1 : 0)) === 1, 'must be a solid CSS colour, such as #0ea5e9');

/** A real calendar date in ISO 8601 form, with or without a time. */
export function isIsoDate(value: string): boolean {
  const day = /^(\d{4}-\d{2}-\d{2})(?:T\d{2}:\d{2}.*)?$/.exec(value)?.[1];
  if (!day || Number.isNaN(Date.parse(value))) return false;
  // Date.parse rolls 31 February over to March.
  return new Date(`${day}T00:00:00Z`).toISOString().startsWith(day);
}
const isoDate = z.string().refine(isIsoDate, 'must be a real ISO 8601 date, such as 2026-01-31');
const locale = z.string().regex(/^[a-z]{2,3}_[A-Z]{2}$/, 'must look like en_US');
const httpUrl = z.string().refine((s) => /^https?:\/\//.test(s) && URL.canParse(s), 'must be an http(s) URL');

export const pageSchema = z.strictObject({
  /** Site-relative path, such as "/" or "/blog/hello". */
  path: z.string().startsWith('/'),
  title: z.string().min(1),
  description: z.string().default(''),
  /** Used in share previews and on the card instead of the title and description. */
  shareTitle: z.string().optional(),
  shareDescription: z.string().optional(),
  /** Language of this page, when it differs from site.locale. */
  locale: locale.optional(),
  type: z.enum(['website', 'article', 'product', 'service', 'app']).default('website'),
  /** For apps: a category such as DesignApplication or BusinessApplication, from Google's list. */
  category: z.string().optional(),
  /** Built-in card (brand, article, product) or a key of social.templates. */
  template: z.string().optional(),
  /** Local picture used inside the card. */
  image: z.string().optional(),
  canonical: httpUrl.optional(),
  author: z.string().optional(),
  datePublished: isoDate.optional(),
  dateModified: isoDate.optional(),
  tag: z.string().optional(),
  price: z.number().nonnegative().optional(),
  currency: z.string().regex(/^[A-Z]{3}$/, 'must be a 3-letter ISO 4217 code').optional(),
  cta: z.string().optional(),
  faq: z.array(z.strictObject({ question: z.string().min(1), answer: z.string().min(1) })).optional(),
});

export const configSchema = z.strictObject({
  site: z.strictObject({
    name: z.string().min(1),
    shortName: z.string().optional(),
    url: httpUrl,
    description: z.string().default(''),
    locale: locale.default('en_US'),
    /** X/Twitter handle, including the @. */
    twitter: z.string().startsWith('@').optional(),
  }),
  logo: z.union([
    z.string(),
    z.strictObject({
      /** SVG is best. PNG, WebP and JPEG work, without the SVG outputs. */
      src: z.string(),
      /** Just the symbol, for favicons, app icons and the profile picture. Useful when the logo is wide. */
      icon: z.string().optional(),
      black: z.string().optional(),
      white: z.string().optional(),
      /** Shown by favicon.svg in dark browser tabs. */
      dark: z.string().optional(),
    }),
  ]),
  /** Design-token JSON, Figma variables JSON, or a Coolors URL. */
  palette: z.string().optional(),
  /** Explicit colours win over the palette, which wins over the logo. */
  colors: z
    .strictObject({
      theme: color.optional(),
      accent: color.optional(),
      background: color.optional(),
      text: color.optional(),
    })
    .default({}),
  icons: z
    .strictObject({
      preset: z.enum(['lean', 'full']).default('lean'),
      /** Cut empty space around the logo in browser tab icons. */
      trim: z.boolean().default(true),
      /** Put browser tab icons on a coloured shape. */
      shape: z.enum(['none', 'rounded', 'circle']).default('none'),
      /** Colour behind shaped tab icons, app icons and the profile picture. Defaults to colors.background. */
      background: color.optional(),
      /** Space around the logo in browser tab icons, as a share of the icon. */
      padding: z.number().min(0).max(0.4).optional(),
    })
    .prefault({}),
  /** Generated public path -> hand-made file that replaces it. */
  overrides: z.record(z.string(), z.string()).default({}),
  organization: z
    .strictObject({
      type: z.enum(['Organization', 'LocalBusiness', 'ProfessionalService', 'Store', 'Restaurant']).default('Organization'),
      legalName: z.string().optional(),
      email: z.string().optional(),
      telephone: z.string().optional(),
      priceRange: z.string().optional(),
      address: z
        .strictObject({
          streetAddress: z.string().optional(),
          addressLocality: z.string().optional(),
          addressRegion: z.string().optional(),
          postalCode: z.string().optional(),
          addressCountry: z.string().optional(),
        })
        .optional(),
      sameAs: z.array(httpUrl).optional(),
    })
    .prefault({}),
  social: z
    .strictObject({
      /** Look of the built-in cards. */
      style: z.enum(['clean', 'bold', 'split', 'centered', 'photo']).default('clean'),
      background: z.enum(['plain', 'gradient', 'dots', 'grid']).default('plain'),
      /** Font for titles and names. The rest is set in Inter. */
      font: z.enum(['inter', 'bricolage-grotesque', 'space-grotesk', 'fraunces', 'playfair-display', 'jetbrains-mono']).default('inter'),
      square: z.boolean().default(true),
      banners: z.boolean().default(true),
      tagline: z.string().optional(),
      /** Your own font: TTF, OTF, TTC, WOFF or WOFF2 files. A variable font needs no separate bold. */
      fonts: z
        .strictObject({
          regular: z.string(),
          bold: z.string().optional(),
          /** Leave small text in Inter and use the font for titles and names only. */
          use: z.enum(['everything', 'titles']).default('everything'),
        })
        .optional(),
      /** Fonts for characters the main font lacks, such as Hebrew or Japanese. */
      fallbackFonts: z.array(z.string()).default([]),
      /** Folder of emoji SVGs named by code point. Found by itself when @twemoji/svg is installed. */
      emoji: z.string().optional(),
      /** A function, or the path of an .html file rendered with Playwright. */
      templates: z
        .record(
          z.string(),
          z.union([z.string(), z.custom<CardTemplate>((v) => typeof v === 'function', 'must be a function or a path')]),
        )
        .default({}),
    })
    .prefault({}),
  /** Files for search engines and language models, made from the page list. */
  siteFiles: z
    .strictObject({
      sitemap: z.boolean().default(true),
      /** Only for sites at the top of a domain. One that is already there is never replaced. */
      robots: z.boolean().default(true),
      llms: z.boolean().default(false),
    })
    .prefault({}),
  /** A list, or the path of a JSON file holding one. */
  pages: z.union([z.string(), z.array(pageSchema)]).default([]),
  /** Folder of built HTML to discover more pages in. */
  scan: z.string().optional(),
  /** URL prefix under which the generated public files are served. Defaults to the folder in site.url. */
  publicPath: z.string().startsWith('/').optional(),
  output: z.string().default('mocha-og-output'),
});

export type UserConfig = z.input<typeof configSchema>;
export type ParsedConfig = z.output<typeof configSchema>;
export type Page = z.output<typeof pageSchema> & {
  /** Changes when the share card does, so apps fetch it again. Worked out by the engine. */
  version?: string;
};
/** Config with pages loaded and the folder that relative paths start from. */
export type Config = Omit<ParsedConfig, 'pages'> & { pages: Page[]; publicPath: string; root: string };
