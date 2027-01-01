import sharp from 'sharp';
import { expect } from 'vitest';
import { imageSize } from '../../src/pixels.js';

/** Largest and average difference between two pictures, on premultiplied colours from 0 to 255. */
export async function difference(a: Uint8Array, b: Uint8Array): Promise<{ max: number; average: number }> {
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

/** The PNG files inside an .ico file. */
function partsOf(ico: Uint8Array): Uint8Array[] {
  const view = new DataView(ico.buffer, ico.byteOffset, ico.byteLength);
  return Array.from({ length: view.getUint16(4, true) }, (_, i) => {
    const [length, at] = [view.getUint32(6 + i * 16 + 8, true), view.getUint32(6 + i * 16 + 12, true)];
    return ico.subarray(at, at + length);
  });
}

/** Expect the studio and the command line tool to have made the same files. */
export async function sameFiles(studio: Record<string, Uint8Array>, tool: Record<string, Uint8Array>, about = '') {
  for (const [path, ours] of Object.entries(tool)) {
    const name = `${about} ${path}`;
    const theirs = studio[path]!;
    if (/\.(png|ico)$/.test(path)) {
      const [a, b] = path.endsWith('.ico') ? [partsOf(ours), partsOf(theirs)] : [[ours], [theirs]];
      expect(b.length, name).toBe(a.length);
      for (const [i, part] of a.entries()) {
        // WebKit's canvas rounds see-through edges of PNG logos, and resizing makes that a little larger.
        const { max, average } = await difference(part, b[i]!);
        expect(max, name).toBeLessThanOrEqual(3);
        expect(average, name).toBeLessThan(0.1);
      }
    } else if (path.endsWith('.jpg')) {
      // Every browser has its own JPEG encoder, so only the picture as a whole can match.
      expect((await difference(ours, theirs)).average, name).toBeLessThan(6);
      expect(imageSize(theirs), name).toEqual(imageSize(ours));
    } else if (!/\.svg$/.test(path) && path !== 'preview.html') expect(Buffer.from(theirs).toString(), name).toBe(Buffer.from(ours).toString());
  }
}
