import { strToU8, unzipSync, zipSync } from 'fflate';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import sharp from 'sharp';
import { expect, it } from 'vitest';
import { build } from '../../src/build.js';
import { loadConfig } from '../../src/config/load.js';
import { imageSize } from '../../src/pixels.js';
import { file, menu, page, save, square, studio } from './setup.js';

/** Largest and average difference between two pictures, on premultiplied colours from 0 to 255. */
async function difference(a: Uint8Array, b: Uint8Array): Promise<{ max: number; average: number }> {
  const [x, y] = await Promise.all([a, b].map((p) => sharp(p).ensureAlpha().raw().toBuffer({ resolveWithObject: true })));
  expect([y!.info.width, y!.info.height]).toEqual([x!.info.width, x!.info.height]);
  let max = 0;
  let sum = 0;
  for (let i = 0; i < x!.data.length; i += 4) {
    const [p, q] = [x!.data[i + 3]!, y!.data[i + 3]!];
    const gaps = [Math.abs(p - q), ...[0, 1, 2].map((c) => Math.abs(x!.data[i + c]! * p - y!.data[i + c]! * q) / 255)];
    max = Math.max(max, ...gaps);
    sum += Math.max(...gaps);
  }
  return { max, average: sum / (x!.data.length / 4) };
}

const shared = {
  site: { name: 'Same — Both', url: 'https://same.example/sub/', description: 'One engine, two places.', locale: 'en_ZA' },
  overrides: { 'favicon-16x16.png': 'overrides/16.png' },
  organization: { type: 'LocalBusiness', address: { addressLocality: 'Pretoria' } },
  pages: [
    { path: '/', title: 'Launch 🎉 day', description: 'D' },
    { path: '/shop', type: 'product', title: 'Thing', description: 'Good', price: 12.5, currency: 'ZAR', cta: 'Buy', image: 'images/photo.png' },
    { path: '/blog/a', type: 'article', title: 'A “quoted” title that is long enough to need two lines', description: 'D', author: 'Zoë', datePublished: '2026-02-03', faq: [{ question: 'Q?', answer: 'A.' }] },
  ],
};

const WIDE = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 500 120"><rect x="5" y="15" width="90" height="90" rx="20" fill="#0066cc"/><path d="M120 30h22v60h-22zM160 30h60v60h-60zM240 30h60v60h-60zM320 30h60v60h-60z" fill="#112233"/></svg>';

/** Each project sits in a test file of its own, so that they run at the same time. */
export const parity = (extra: object) => studio(() => {
  it('makes the same files as the command line tool, and passes projects both ways', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'mocha-web-'));
    try {
      const badge = '<svg xmlns="http://www.w3.org/2000/svg" width="900" height="700"><path d="M450 0 900 350 450 700 0 350z" fill="#f0e6d6"/><path d="M250 300h400v30H250zM300 380h300v12H300z"/></svg>';
      const entries: Record<string, Uint8Array> = {
        'logo/logo.png': await sharp(Buffer.from(badge)).png().toBuffer(),
        'images/photo.png': await sharp(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="1600" height="900"><defs><linearGradient id="g"><stop stop-color="#264653"/><stop offset="1" stop-color="#e9c46a"/></linearGradient></defs><rect width="1600" height="900" fill="url(#g)"/></svg>')).png().toBuffer(),
        'overrides/16.png': await square(16),
      };
      const logo = Buffer.from(await readFile('examples/logi-ink/logo.svg'));
      const config = { ...shared, ...extra };
      const project = zipSync({ 'mocha-og.config.json': strToU8(JSON.stringify(config)), ...entries, 'logo/logo.svg': logo, 'logo/wide.svg': Buffer.from(WIDE) });
      await menu();
      await page.getByLabel('Import project').setInputFiles(file('p.zip', project));
      await page.getByAltText('Share image for Launch 🎉 day').waitFor();
      await menu();
      const web = unzipSync(await save('Download everything'));

      // Build what the studio exports, not what went in.
      await menu();
      const exported = unzipSync(await save('Export project'));
      await menu();
      const root = await mkdtemp(join(dir, 'cli-'));
      for (const [path, data] of Object.entries(exported)) {
        await mkdir(dirname(join(root, path)), { recursive: true });
        await writeFile(join(root, path), data);
      }
      // The command line finds emoji through the project's own packages.
      const settings = await loadConfig('mocha-og.config.json', root);
      settings.social.emoji = join(process.cwd(), 'node_modules/@twemoji/svg');
      const cli = await build(settings);
      expect(Object.keys(web).sort()).toEqual([...cli.files].sort());
      for (const path of cli.files) {
        const ours = await readFile(join(cli.dir, path));
        if (path.endsWith('.png')) {
          // WebKit's canvas rounds see-through edges of PNG logos, and resizing makes that a little larger.
          const { max, average } = await difference(ours, web[path]!);
          expect(max, path).toBeLessThanOrEqual(3);
          expect(average, path).toBeLessThan(0.1);
        } else if (path.endsWith('.jpg')) {
          // Every browser has its own JPEG encoder, so only the picture as a whole can match.
          expect((await difference(ours, web[path]!)).average, path).toBeLessThan(6);
          expect(imageSize(web[path]!), path).toEqual(imageSize(ours));
        } else if (path.endsWith('.ico')) expect(web[path]!.length, path).toBeGreaterThan(500);
        else if (!/\.svg$/.test(path) && path !== 'preview.html') expect(Buffer.from(web[path]!).toString(), path).toBe(ours.toString());
      }
      const sum = (list: Uint8Array[]) => list.reduce((n, d) => n + d.length, 0);
      const sizes = await Promise.all(cli.files.map((f) => readFile(join(cli.dir, f))));
      // Browsers compress faster but less tightly. WebKit comes out about 27% larger, the others less.
      expect(sum(Object.values(web))).toBeLessThan(sum(sizes) * 1.35);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
