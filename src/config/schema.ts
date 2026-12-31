import { z } from 'zod';
import type { CardTemplate } from '../social/types.js';

const color = z.string().min(1);
const isoDate = z.string().refine((s) => !Number.isNaN(Date.parse(s)), 'must be an ISO 8601 date');
const httpUrl = z.string().refine((s) => /^https?:\/\//.test(s) && URL.canParse(s), 'must be an http(s) URL');

export const pageSchema = z.strictObject({
  /** Site-relative path, such as "/" or "/blog/hello". */
  path: z.string().startsWith('/'),
  title: z.string().min(1),
  description: z.string().default(''),
  type: z.enum(['website', 'article', 'product', 'service']).default('website'),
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
    locale: z.string().regex(/^[a-z]{2,3}_[A-Z]{2}$/, 'must look like en_US').default('en_US'),
    /** X/Twitter handle, including the @. */
    twitter: z.string().startsWith('@').optional(),
  }),
  logo: z.union([
    z.string(),
    z.strictObject({ src: z.string(), black: z.string().optional(), white: z.string().optional() }),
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
  icons: z.strictObject({ preset: z.enum(['lean', 'full']).default('lean') }).prefault({}),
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
      square: z.boolean().default(true),
      banners: z.boolean().default(true),
      tagline: z.string().optional(),
      /** TTF, OTF or WOFF files (not WOFF2). */
      fonts: z.strictObject({ regular: z.string(), bold: z.string() }).optional(),
      /** A function, or the path of an .html file rendered with Playwright. */
      templates: z
        .record(
          z.string(),
          z.union([z.string(), z.custom<CardTemplate>((v) => typeof v === 'function', 'must be a function or a path')]),
        )
        .default({}),
    })
    .prefault({}),
  /** A list, or the path of a JSON file holding one. */
  pages: z.union([z.string(), z.array(pageSchema)]).default([]),
  /** Folder of built HTML to discover more pages in. */
  scan: z.string().optional(),
  /** URL prefix under which the generated public files are served. */
  publicPath: z.string().startsWith('/').default('/'),
  output: z.string().default('mocha-og-output'),
});

export type UserConfig = z.input<typeof configSchema>;
export type ParsedConfig = z.output<typeof configSchema>;
export type Page = z.output<typeof pageSchema>;
/** Config with pages loaded and the folder that relative paths start from. */
export type Config = Omit<ParsedConfig, 'pages'> & { pages: Page[]; root: string };
