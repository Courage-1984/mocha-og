import { cp, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import sharp from 'sharp';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { build, validate } from '../src/build.js';
import { resolveConfig } from '../src/config/load.js';
import type { UserConfig } from '../src/config/schema.js';

let root: string;
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'mocha-og-'));
  await cp('examples/demo/logo.svg', join(root, 'logo.svg'));
});
afterEach(() => rm(root, { recursive: true, force: true }));

const config = (extra: Partial<UserConfig> = {}) =>
  resolveConfig({ site: { name: 'Site', url: 'https://a.example' }, logo: 'logo.svg', social: { banners: false }, pages: [{ path: '/', title: 'Home', description: 'Hi' }], ...extra }, root);
const size = async (file: string) => {
  const { width, height } = await sharp(await readFile(join(root, file))).metadata();
  return [width, height];
};

describe('build', () => {
  it('writes every file it refers to, at the stated size', async () => {
    for (const preset of ['lean', 'full'] as const) {
      const c = await config({ icons: { preset }, publicPath: '/static/' });
      const { files } = await build(c);
      expect((await validate(c)).errors).toEqual([]);
      for (const f of files) {
        const wanted = /(\d+)x(\d+)\.png$/.exec(f);
        if (wanted) expect(await size(`mocha-og-output/${f}`), f).toEqual([Number(wanted[1]), Number(wanted[2])]);
      }
    }
    await rm(join(root, 'mocha-og-output/public/icon-192.png'));
    expect((await validate(await config({ publicPath: '/static/' }))).errors).toHaveLength(1);
  });

  it('uses overrides, including inside the ICO, and rejects the wrong size', async () => {
    const red = (n: number) => sharp({ create: { width: n, height: n, channels: 4, background: '#ff0000' } }).png().toBuffer();
    await writeFile(join(root, 'tiny.png'), await red(16));
    await build(await config({ overrides: { 'favicon-16x16.png': 'tiny.png' } }));
    const ico = await readFile(join(root, 'mocha-og-output/public/favicon.ico'));
    expect(ico.includes(await red(16))).toBe(true);
    await expect(build(await config({ overrides: { 'icon-192.png': 'tiny.png' } }))).rejects.toThrow(/192x192/);
    const { warnings } = await build(await config({ overrides: { 'nope.png': 'tiny.png' } }));
    expect(warnings.join()).toContain('nope.png');
  });

  it('warns about cut text and missing glyphs', async () => {
    const { warnings } = await build(await config({ pages: [{ path: '/', title: 'Very long words '.repeat(40), description: '日本' }] }));
    expect(warnings.join('\n')).toMatch(/text was cut/);
    expect(warnings.join('\n')).toMatch(/no glyph/);
  });
});
