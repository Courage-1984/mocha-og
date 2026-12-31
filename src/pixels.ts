import type { Pixels } from './platform/index.js';

const lanczos = (x: number) => {
  if (x === 0) return 1;
  if (Math.abs(x) >= 3) return 0;
  const p = Math.PI * x;
  return (3 * Math.sin(p) * Math.sin(p / 3)) / (p * p);
};

/** For each output position, where to start reading and how much each input counts. */
function weights(from: number, to: number): { start: number; list: Float32Array }[] {
  const ratio = from / to;
  const spread = Math.max(1, ratio);
  return Array.from({ length: to }, (_, i) => {
    const centre = (i + 0.5) * ratio - 0.5;
    const start = Math.max(0, Math.ceil(centre - 3 * spread));
    const end = Math.min(from - 1, Math.floor(centre + 3 * spread));
    const list = new Float32Array(end - start + 1);
    let sum = 0;
    for (let k = 0; k < list.length; k++) sum += list[k] = lanczos((start + k - centre) / spread);
    for (let k = 0; k < list.length; k++) list[k]! /= sum;
    return { start, list };
  });
}

/** Lanczos resize, shared by Node and the browser so both give the same picture. Expects premultiplied alpha. */
export function resize({ data, width, height }: Pixels, toWidth: number, toHeight: number): Pixels {
  if (width === toWidth && height === toHeight) return { data, width, height };
  const middle = new Float32Array(toWidth * height * 4);
  const across = weights(width, toWidth);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < toWidth; x++) {
      const { start, list } = across[x]!;
      let r = 0;
      let g = 0;
      let b = 0;
      let a = 0;
      for (let k = 0, at = (y * width + start) * 4; k < list.length; k++, at += 4) {
        const w = list[k]!;
        r += data[at]! * w;
        g += data[at + 1]! * w;
        b += data[at + 2]! * w;
        a += data[at + 3]! * w;
      }
      const out = (y * toWidth + x) * 4;
      middle[out] = r;
      middle[out + 1] = g;
      middle[out + 2] = b;
      middle[out + 3] = a;
    }
  }
  const row = toWidth * 4;
  const result = new Uint8ClampedArray(row * toHeight);
  const sums = new Float32Array(row);
  weights(height, toHeight).forEach(({ start, list }, y) => {
    sums.fill(0);
    // Whole rows at a time, as memory is read fastest in order.
    for (let k = 0; k < list.length; k++) {
      const w = list[k]!;
      for (let i = 0, at = (start + k) * row; i < row; i++, at++) sums[i]! += middle[at]! * w;
    }
    result.set(sums, y * row);
  });
  return { data: new Uint8Array(result.buffer), width: toWidth, height: toHeight };
}

export function premultiply({ data, width, height }: Pixels): Pixels {
  const out = new Uint8Array(data.length);
  for (let i = 0; i < data.length; i += 4) {
    const a = data[i + 3]!;
    for (let c = 0; c < 3; c++) out[i + c] = Math.round((data[i + c]! * a) / 255);
    out[i + 3] = a;
  }
  return { data: out, width, height };
}

export function unpremultiply({ data, width, height }: Pixels): Pixels {
  const out = new Uint8Array(data.length);
  for (let i = 0; i < data.length; i += 4) {
    const a = data[i + 3]!;
    if (!a) continue;
    for (let c = 0; c < 3; c++) out[i + c] = Math.min(255, Math.round((data[i + c]! * 255) / a));
    out[i + 3] = a;
  }
  return { data: out, width, height };
}

/** Shrink a picture so neither side is over the limit. Takes and gives straight alpha. */
export function shrinkTo(pixels: Pixels, limit: number): Pixels {
  const factor = limit / Math.max(pixels.width, pixels.height);
  if (factor >= 1) return pixels;
  const size = (n: number) => Math.max(1, Math.round(n * factor));
  return unpremultiply(resize(premultiply(pixels), size(pixels.width), size(pixels.height)));
}

/** Width and height from a PNG header. */
export function pngSize(data: Uint8Array): { width: number; height: number } | undefined {
  if (data.length < 24 || data[0] !== 0x89 || data[1] !== 0x50) return undefined;
  const view = new DataView(data.buffer, data.byteOffset);
  return { width: view.getUint32(16), height: view.getUint32(20) };
}
