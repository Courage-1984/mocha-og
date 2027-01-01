import { cp, mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import sharp from 'sharp';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { inject } from '../src/build.js';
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

describe('inject', () => {
  it('scans a site, changes nothing on a dry run or a second run, and keeps existing assets', async () => {
    const dist = join(root, 'dist');
    await mkdir(join(dist, 'about'), { recursive: true });
    const html = (head: string) => `<!doctype html>\n<html>\n<head>\n${head}\n</head>\n<body></body>\n</html>\n`;
    await writeFile(join(dist, 'index.html'), html('<title>Found home</title>'));
    await writeFile(join(dist, 'about/index.html'), html('<title>About us</title><meta name="description" content="Who">'));
    await writeFile(join(dist, '404.html'), html('<title>Gone</title>'));
    await writeFile(join(dist, 'favicon.ico'), 'mine');
    const snapshot = async () => {
      const names = (await readdir(dist, { recursive: true, withFileTypes: true })).filter((f) => f.isFile()).map((f) => join(f.parentPath, f.name)).sort();
      return Promise.all(names.map(async (n) => [n, (await readFile(n)).toString('base64')]));
    };
    const c = await config();

    const before = await snapshot();
    expect((await inject(c, dist, { dryRun: true })).changed).toEqual(['404.html', 'about/index.html', 'index.html']);
    expect(await snapshot()).toEqual(before);

    const first = await inject(c, dist);
    expect(first.warnings.join()).toContain('Kept existing favicon.ico');
    expect(await readFile(join(dist, 'favicon.ico'), 'utf8')).toBe('mine');
    expect(await readFile(join(dist, 'about/index.html'), 'utf8')).toContain('https://a.example/og/about.png');
    expect(await size('dist/og/about.png')).toEqual([1200, 630]);
    expect(await readFile(join(dist, 'index.html'), 'utf8')).toContain('og:title" content="Home"');

    const after = await snapshot();
    expect((await inject(c, dist)).changed).toEqual([]);
    expect(await snapshot()).toEqual(after);

    await inject(c, dist, { replace: true });
    const replaced = await snapshot();
    expect((await inject(c, dist, { replace: true })).changed).toEqual([]);
    expect(await snapshot()).toEqual(replaced);
  });
});
