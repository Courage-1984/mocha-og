import { readFile } from 'node:fs/promises';

/** Space Grotesk with every weight and only basic letters, under the Open Font License in templates/fonts. */
export const variableFont = async () => new Uint8Array(await readFile('tests/fixtures/space-grotesk-variable.ttf'));

const view = (data: Uint8Array) => new DataView(data.buffer, data.byteOffset, data.byteLength);

/** Change a 16-bit value in a table, or hide the whole table. */
export function edit(font: Uint8Array, tag: string, at: number | 'rename', value = 0): Uint8Array {
  const out = font.slice();
  const v = view(out);
  for (let i = 0; i < v.getUint16(4); i++) {
    const record = 12 + i * 16;
    if (String.fromCharCode(...out.subarray(record, record + 4)) !== tag) continue;
    if (at === 'rename') out[record] = 88;
    else v.setUint16(v.getUint32(record + 8) + at, value);
  }
  return out;
}

/** Put fonts together in one collection file. */
export function collection(fonts: Uint8Array[]): Uint8Array {
  const head = 12 + fonts.length * 4;
  const starts: number[] = [];
  let size = head;
  for (const font of fonts) { starts.push(size); size += (font.length + 3) & ~3; }
  const out = new Uint8Array(size);
  const v = view(out);
  out.set(new TextEncoder().encode('ttcf'));
  v.setUint32(4, 0x10000);
  v.setUint32(8, fonts.length);
  fonts.forEach((font, i) => {
    v.setUint32(12 + i * 4, starts[i]!);
    out.set(font, starts[i]!);
    for (let t = 0; t < view(font).getUint16(4); t++) {
      const at = starts[i]! + 12 + t * 16 + 8;
      v.setUint32(at, v.getUint32(at) + starts[i]!);
    }
  });
  return out;
}
