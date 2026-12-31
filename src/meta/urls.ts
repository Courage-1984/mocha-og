import type { Config, Page } from '../config/schema.js';
import { cardPath } from '../social/index.js';

export const absolute = (config: Config, file: string) => new URL(config.publicPath + file, config.site.url).href;
export const pageUrl = (config: Config, page: Page) => page.canonical ?? new URL(page.path, config.site.url).href;
export const cardUrl = (config: Config, page: Page) => absolute(config, cardPath(page));
