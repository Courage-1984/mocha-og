import { isOpaque } from '../../src/pixels.js';
import type { Pixels } from '../../src/platform/index.js';

const SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const CRC = Uint32Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c;
});

function chunk(type: string, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(data.length + 12);
  const view = new DataView(out.buffer);
  view.setUint32(0, data.length);
  for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
  out.set(data, 8);
  let crc = 0xffffffff;
  for (let i = 4; i < data.length + 8; i++) crc = CRC[(crc ^ out[i]!) & 0xff]! ^ (crc >>> 8);
  view.setUint32(data.length + 8, ~crc >>> 0);
  return out;
}

function join(parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}

const HEADER = (width: number, height: number, opaque: boolean) => {
  const data = new Uint8Array(13);
  const view = new DataView(data.buffer);
  view.setUint32(0, width);
  view.setUint32(4, height);
  data.set([8, opaque ? 2 : 6, 0, 0, 0], 8); // 8 bits per channel, RGB or RGBA
  return chunk('IHDR', data);
};

async function deflate(data: Uint8Array): Promise<Uint8Array> {
  // Written directly, not through a Blob: WebKit sometimes fails to read those back when it is busy.
  const { readable, writable } = new CompressionStream('deflate');
  const writer = writable.getWriter();
  const written = writer.write(data as BufferSource).then(() => writer.close());
  const [packed] = await Promise.all([new Response(readable).arrayBuffer(), written]);
  return new Uint8Array(packed);
}

/** Drop the alpha channel. */
function toRgb(data: Uint8Array): Uint8Array {
  const out = new Uint8Array((data.length / 4) * 3);
  for (let from = 0, to = 0; from < data.length; from += 4, to += 3) {
    out[to] = data[from]!;
    out[to + 1] = data[from + 1]!;
    out[to + 2] = data[from + 2]!;
  }
  return out;
}

/**
 * Encode straight RGBA, without the alpha channel when nothing is see-through.
 * Unless it has to be fast, tries both plain rows and differences, and keeps the smaller. In the second, each row stores the difference to the pixel on its left or above, whichever is smaller.
 */
export async function encodePng(pixels: Pixels, fast: boolean): Promise<Uint8Array> {
  const { width, height } = pixels;
  const opaque = isOpaque(pixels);
  const data = opaque ? toRgb(pixels.data) : pixels.data;
  const size = opaque ? 3 : 4;
  const row = width * size;
  const raw = new Uint8Array((row + 1) * height);
  const plain = new Uint8Array(raw.length);
  const words = new Uint32Array(pixels.data.buffer, pixels.data.byteOffset, width * height);
  for (let y = 0; y < height; y++) {
    const at = y * row;
    const out = y * (row + 1);
    let same = y > 0;
    for (let x = y * width; same && x < (y + 1) * width; x++) same = words[x] === words[x - width];
    if (same) {
      raw[out] = plain[out] = 2; // Same as the row above, so every difference is zero.
      continue;
    }
    plain.set(data.subarray(at, at + row), out + 1);
    let left = 0;
    let above = 0;
    for (let x = 0; x < row; x++) {
      const v = data[at + x]!;
      left += Math.abs(((v - (x >= size ? data[at + x - size]! : 0)) << 24) >> 24);
      above += Math.abs(((v - (y ? data[at + x - row]! : 0)) << 24) >> 24);
    }
    const up = above < left;
    raw[out] = up ? 2 : 1;
    for (let x = 0; x < row; x++) {
      const before = up ? (y ? data[at + x - row]! : 0) : x >= size ? data[at + x - size]! : 0;
      raw[out + 1 + x] = data[at + x]! - before;
    }
  }
  const [a, b] = await Promise.all([deflate(raw), fast ? undefined : deflate(plain)]);
  return join([Uint8Array.from(SIGNATURE), HEADER(width, height, opaque), chunk('IDAT', !b || a.length < b.length ? a : b), chunk('IEND', new Uint8Array())]);
}
