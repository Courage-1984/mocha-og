import type { Pixels } from '../../src/platform/index.js';
import { MochaError } from '../../src/util.js';

type MakeCanvas = (width: number, height: number) => OffscreenCanvas | HTMLCanvasElement;

const MAX_PIXELS = 50_000_000;
/** An iPhone gives an empty picture, without an error, for canvases over 16.7 million pixels. Its camera makes larger photos than that. */
const MAX_CANVAS = 16_000_000;

/** Decode a picture to straight RGBA, on whichever kind of canvas is at hand. */
export async function toPixels(blob: Blob, canvas: MakeCanvas): Promise<Pixels> {
  const bitmap = await createImageBitmap(blob).catch(() => {
    throw new MochaError('the picture is damaged');
  });
  const area = bitmap.width * bitmap.height;
  if (area > MAX_PIXELS) throw new MochaError('the picture is larger than 50 megapixels');
  const [width, height] = [bitmap.width, bitmap.height].map((n) => Math.floor(n * Math.min(1, Math.sqrt(MAX_CANVAS / area)))) as [number, number];
  const context = canvas(width, height).getContext('2d', { willReadFrequently: true }) as CanvasRenderingContext2D;
  context.imageSmoothingQuality = 'high';
  context.drawImage(bitmap, 0, 0, width, height);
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
