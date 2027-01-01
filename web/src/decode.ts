import type { Pixels } from '../../src/platform/index.js';

type MakeCanvas = (width: number, height: number) => OffscreenCanvas | HTMLCanvasElement;

const MAX_PIXELS = 50_000_000;

/** Decode a picture to straight RGBA, on whichever kind of canvas is at hand. */
export async function toPixels(blob: Blob, canvas: MakeCanvas): Promise<Pixels> {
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

/** Write a JPEG. Nothing in it is see-through. */
export async function toJpeg({ data, width, height }: Pixels, canvas: MakeCanvas): Promise<Uint8Array> {
  const target = canvas(width, height);
  (target.getContext('2d') as CanvasRenderingContext2D).putImageData(new ImageData(new Uint8ClampedArray(data), width, height), 0, 0);
  const options = { type: 'image/jpeg', quality: 0.92 };
  const blob = 'convertToBlob' in target ? await target.convertToBlob(options) : await new Promise<Blob | null>((done) => target.toBlob(done, options.type, options.quality));
  if (!blob) throw new Error('this browser could not save the picture');
  return new Uint8Array(await blob.arrayBuffer());
}
