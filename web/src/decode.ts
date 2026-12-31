import type { Pixels } from '../../src/platform/index.js';

const MAX_PIXELS = 50_000_000;

/** Decode a picture to straight RGBA, on whichever kind of canvas is at hand. */
export async function toPixels(blob: Blob, canvas: (width: number, height: number) => OffscreenCanvas | HTMLCanvasElement): Promise<Pixels> {
  const bitmap = await createImageBitmap(blob).catch(() => {
    throw new Error('the picture is damaged');
  });
  const { width, height } = bitmap;
  if (width * height > MAX_PIXELS) throw new Error('the picture is larger than 50 megapixels');
  const context = canvas(width, height).getContext('2d', { willReadFrequently: true }) as CanvasRenderingContext2D;
  context.drawImage(bitmap, 0, 0);
  bitmap.close();
  return { data: new Uint8Array(context.getImageData(0, 0, width, height).data.buffer), width, height };
}
