import type { Config, Page } from '../config/schema.js';
import { cardPath } from '../social/sizes.js';

/** Folder the site lives in: "/" or, for example, "/repo/". */
export const basePath = (config: Config) => new URL(config.site.url).pathname;
export const absolute = (config: Config, file: string) => new URL(config.publicPath + file, config.site.url).href;
export const pageUrl = (config: Config, page: Page) =>
  page.canonical ?? new URL(config.site.url + page.path.replace(/^\/+/, '')).href;
export const cardUrl = (config: Config, page: Page) => absolute(config, cardPath(page)) + (page.version ? `?v=${page.version}` : '');
