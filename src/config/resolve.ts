import { z } from 'zod';
import { pageKey } from './key.js';
import { platform } from '../platform/index.js';
import { MochaError, toText } from '../util.js';
import { configSchema, pageSchema, type Config } from './schema.js';

export { pageKey };

function parse<T extends z.ZodType>(schema: T, value: unknown, what: string): z.output<T> {
  const result = schema.safeParse(value);
  if (result.success) return result.data;
  throw new MochaError(`${what} is not valid:\n${z.prettifyError(result.error)}`);
}

export async function resolveConfig(input: unknown, root: string): Promise<Config> {
  const parsed = parse(configSchema, input, 'Config');
  let pages = parsed.pages;
  if (typeof pages === 'string') {
    const file = platform().resolve(root, pages);
    let json: unknown;
    try {
      json = JSON.parse(toText(await platform().readFile(file)));
    } catch (e) {
      throw new MochaError(`Cannot read pages file ${file}: ${(e as Error).message}`);
    }
    pages = parse(z.array(pageSchema), json, `Pages file ${file}`);
  }
  const seen = new Set<string>();
  for (const { path } of pages) {
    if (seen.has(pageKey(path))) throw new MochaError(`Page "${path}" is listed twice.`);
    seen.add(pageKey(path));
  }
  const folder = (path: string) => (path.endsWith('/') ? path : `${path}/`);
  const url = new URL(parsed.site.url);
  const site = { ...parsed.site, url: url.origin + folder(url.pathname) };
  return { ...parsed, site, publicPath: folder(parsed.publicPath ?? url.pathname), pages, root };
}
