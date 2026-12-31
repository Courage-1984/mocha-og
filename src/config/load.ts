import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createJiti } from 'jiti';
import { z } from 'zod';
import { MochaError } from '../util.js';
import { configSchema, pageSchema, type Config, type UserConfig } from './schema.js';

export const CONFIG_NAMES = ['mocha-og.config.ts', 'mocha-og.config.js', 'mocha-og.config.mjs', 'mocha-og.config.json'];

export const defineConfig = (config: UserConfig): UserConfig => config;

/** Compare paths without a trailing slash or index.html. */
export const pageKey = (path: string) => path.replace(/index\.html$/, '').replace(/\/+$/, '') || '/';

function parse<T extends z.ZodType>(schema: T, value: unknown, what: string): z.output<T> {
  const result = schema.safeParse(value);
  if (result.success) return result.data;
  throw new MochaError(`${what} is not valid:\n${z.prettifyError(result.error)}`);
}

export async function resolveConfig(input: unknown, root: string): Promise<Config> {
  const parsed = parse(configSchema, input, 'Config');
  let pages = parsed.pages;
  if (typeof pages === 'string') {
    const file = resolve(root, pages);
    let json: unknown;
    try {
      json = JSON.parse(await readFile(file, 'utf8'));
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

export async function loadConfig(file?: string, cwd = process.cwd()): Promise<Config> {
  const path = file ? resolve(cwd, file) : CONFIG_NAMES.map((n) => resolve(cwd, n)).find((p) => existsSync(p));
  if (!path || !existsSync(path)) {
    throw new MochaError(file ? `Config not found: ${path}` : 'No mocha-og.config file here. Run "mocha-og init" first.');
  }
  let input: unknown;
  if (path.endsWith('.json')) {
    try {
      input = JSON.parse(await readFile(path, 'utf8'));
    } catch (e) {
      throw new MochaError(`Cannot read ${path}: ${(e as Error).message}`);
    }
  } else {
    // The alias lets a config import "mocha-og" even when run through npx.
    const self = fileURLToPath(new URL(import.meta.url.endsWith('.ts') ? '../index.ts' : '../index.js', import.meta.url));
    input = await createJiti(import.meta.url, { alias: { 'mocha-og': self } }).import(path, { default: true });
  }
  return resolveConfig(input, dirname(path));
}
