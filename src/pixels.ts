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

const halves = new WeakMap<Uint8Array, Pixels>();
/** Average each block of 2 by 2 pixels. Remembered, as a logo is shrunk to many sizes. */
function halve({ data, width, height }: Pixels): Pixels {
  const known = halves.get(data);
  if (known) return known;
  const [w, h] = [width / 2, height / 2];
  const out = new Uint8Array(w * h * 4);
  for (let y = 0, to = 0; y < h; y++) {
    for (let x = 0, from = y * 2 * width * 4; x < w; x++, from += 4) {
      for (let c = 0; c < 4; c++, from++, to++) out[to] = (data[from]! + data[from + 4]! + data[from + width * 4]! + data[from + width * 4 + 4]! + 2) >> 2;
    }
  }
  const half = { data: out, width: w, height: h };
  halves.set(data, half);
  return half;
}

/** Lanczos resize, shared by Node and the browser so both give the same picture. Expects premultiplied alpha. */
export function resize(pixels: Pixels, toWidth: number, toHeight: number): Pixels {
  // Halving first is much faster. The last step still shrinks by at least half, so nothing is lost.
  while (pixels.width >= toWidth * 4 && pixels.height >= toHeight * 4 && pixels.width % 2 === 0 && pixels.height % 2 === 0) pixels = halve(pixels);
  const { data, width, height } = pixels;
  if (width === toWidth && height === toHeight) return pixels;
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

/** No see-through pixels, so the alpha channel can be left out of the file. */
export function isOpaque({ data }: Pixels): boolean {
  for (let i = 3; i < data.length; i += 4) if (data[i] !== 255) return false;
  return true;
}

/** Cut out a part of a picture. */
export function crop({ data, width }: Pixels, left: number, top: number, w: number, h: number): Pixels {
  const out = new Uint8Array(w * h * 4);
  for (let y = 0; y < h; y++) out.set(data.subarray(((y + top) * width + left) * 4, ((y + top) * width + left + w) * 4), y * w * 4);
  return { data: out, width: w, height: h };
}

/** Put a picture on top of another at a position. Both have premultiplied alpha. Changes the lower one. */
export function place(under: Pixels, over: Pixels, left: number, top: number) {
  for (let y = 0; y < over.height; y++) {
    for (let x = 0; x < over.width; x++) {
      const from = (y * over.width + x) * 4;
      const to = ((y + top) * under.width + x + left) * 4;
      const rest = 1 - over.data[from + 3]! / 255;
      for (let c = 0; c < 4; c++) under.data[to + c] = Math.min(255, Math.round(over.data[from + c]! + under.data[to + c]! * rest)); // Sharpening can go past the alpha.
    }
  }
}

export function unpremultiply(pixels: Pixels): Pixels {
  if (isOpaque(pixels)) return pixels;
  const { data, width, height } = pixels;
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

/** Cut a picture to the shape of a box and resize it to fill it. Takes and gives straight alpha. */
export function cover(pixels: Pixels, width: number, height: number): Pixels {
  const factor = Math.max(width / pixels.width, height / pixels.height);
  const [w, h] = [Math.min(pixels.width, Math.round(width / factor)), Math.min(pixels.height, Math.round(height / factor))];
  const part = crop(pixels, (pixels.width - w) >> 1, (pixels.height - h) >> 1, w, h);
  return unpremultiply(resize(premultiply(part), width, height));
}

/** Kind, width and height of a PNG, JPEG, GIF or WebP file, from its first bytes. */
export function imageSize(data: Uint8Array): { type: 'png' | 'jpeg' | 'gif' | 'webp'; width: number; height: number } | undefined {
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  const text = (at: number, length: number) => String.fromCharCode(...data.subarray(at, at + length));
  try {
    if (data[0] === 0x89 && text(1, 3) === 'PNG') return { type: 'png', width: view.getUint32(16), height: view.getUint32(20) };
    if (text(0, 3) === 'GIF') return { type: 'gif', width: view.getUint16(6, true), height: view.getUint16(8, true) };
    if (text(0, 4) === 'RIFF' && text(8, 4) === 'WEBP') {
      const kind = text(12, 4);
      if (kind === 'VP8X') return { type: 'webp', width: 1 + (view.getUint32(24, true) & 0xffffff), height: 1 + (view.getUint32(27, true) & 0xffffff) };
      if (kind === 'VP8L') return { type: 'webp', width: 1 + (view.getUint32(21, true) & 0x3fff), height: 1 + ((view.getUint32(21, true) >> 14) & 0x3fff) };
      return { type: 'webp', width: view.getUint16(26, true) & 0x3fff, height: view.getUint16(28, true) & 0x3fff };
    }
    if (data[0] !== 0xff || data[1] !== 0xd8) return undefined;
    // JPEG: skip from block to block until the one that holds the size.
    for (let at = 2; at < data.length; ) {
      const marker = view.getUint8(at + 1);
      if (view.getUint8(at) !== 0xff) return undefined;
      if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) return { type: 'jpeg', width: view.getUint16(at + 7), height: view.getUint16(at + 5) };
      at += marker === 0xff ? 1 : 2 + view.getUint16(at + 2);
    }
  } catch {
    // Cut off before the size.
  }
  return undefined;
}
