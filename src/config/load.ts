import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createJiti } from 'jiti';
import '../platform/node.js';
import { MochaError } from '../util.js';
import { resolveConfig } from './resolve.js';
import type { Config, UserConfig } from './schema.js';

export { pageKey, resolveConfig } from './resolve.js';

export const CONFIG_NAMES = ['mocha-og.config.ts', 'mocha-og.config.js', 'mocha-og.config.mjs', 'mocha-og.config.json'];

export const defineConfig = (config: UserConfig): UserConfig => config;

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
    /* istanbul ignore next -- the second half only runs in the built package, which program.test.ts starts */
    const self = fileURLToPath(new URL(import.meta.url.endsWith('.ts') ? '../index.ts' : '../index.js', import.meta.url));
    input = await createJiti(import.meta.url, { alias: { 'mocha-og': self } }).import(path, { default: true });
  }
  return resolveConfig(input, dirname(path));
}
