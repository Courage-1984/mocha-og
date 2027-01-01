import { MochaError } from '../util.js';
import { pin } from './pin.js';

export interface Face {
  /** Place in a font collection, or 0. */
  index: number;
  family: string;
  /** Name that is unique to this face, such as Georgia-Bold. */
  postscript: string;
  weight: number;
  italic: boolean;
  /** What a variable font can change: weight, width and so on. */
  axes: { tag: string; min: number; normal: number; max: number }[];
  /** The maker does not allow the font to be embedded or passed on. */
  restricted: boolean;
}

const tagAt = (view: DataView, at: number) => String.fromCharCode(view.getUint8(at), view.getUint8(at + 1), view.getUint8(at + 2), view.getUint8(at + 3));
const viewOf = (data: Uint8Array) => new DataView(data.buffer, data.byteOffset, data.byteLength);

/** WOFF and WOFF2 are packed. The card renderer unpacks them, but their tables cannot be read here. */
export const isPacked = (data: Uint8Array) => data.length > 4 && /^wOF[F2]$/.test(tagAt(viewOf(data), 0));

type Tables = Map<string, { at: number; length: number }>;
function tablesAt(view: DataView, start: number): Tables {
  const tables: Tables = new Map();
  for (let i = 0; i < view.getUint16(start + 4); i++) {
    const record = start + 12 + i * 16;
    const [at, length] = [view.getUint32(record + 8), view.getUint32(record + 12)];
    if (at + length > view.byteLength) throw new RangeError('table outside the file');
    tables.set(tagAt(view, record), { at, length });
  }
  return tables;
}
const startsOf = (view: DataView) => (tagAt(view, 0) === 'ttcf' ? Array.from({ length: view.getUint32(8) }, (_, i) => view.getUint32(12 + i * 4)) : [0]);

/** Names by their number in the font standard. English ones win over other languages. */
function namesIn(view: DataView, table?: { at: number }): (id: number) => string {
  const found = new Map<number, { rank: number; text: string }>();
  if (table) {
    const texts = table.at + view.getUint16(table.at + 4);
    for (let i = 0; i < view.getUint16(table.at + 2); i++) {
      const [platform, , language, id, length, offset] = Array.from({ length: 6 }, (_, k) => view.getUint16(table.at + 6 + i * 12 + k * 2)) as [number, number, number, number, number, number];
      const rank = platform === 3 && language === 0x409 ? 3 : platform === 1 && language === 0 ? 2 : 1;
      if ((found.get(id)?.rank ?? 0) >= rank) continue;
      const wide = platform !== 1;
      let text = '';
      for (let at = texts + offset; at < texts + offset + length; at += wide ? 2 : 1) text += String.fromCharCode(wide ? view.getUint16(at) : view.getUint8(at));
      found.set(id, { rank, text });
    }
  }
  return (id) => found.get(id)?.text ?? '';
}

/** Every face in a TTF, OTF or font collection. Throws when the file is damaged or something else. */
export function facesOf(data: Uint8Array): Face[] {
  const view = viewOf(data);
  const starts = startsOf(view);
  if (!starts.length) throw new RangeError('an empty collection');
  return starts.map((start, index) => {
    const tables = tablesAt(view, start);
    const [head, os2, fvar] = ['head', 'OS/2', 'fvar'].map((tag) => tables.get(tag)?.at);
    if (head === undefined || !tables.has('cmap')) throw new RangeError('not a font');
    const name = namesIn(view, tables.get('name'));
    // Old Mac fonts have no OS/2 table, only a flag for bold and one for italic.
    const flags = view.getUint16(head + 44);
    const axes = fvar === undefined ? [] : Array.from({ length: view.getUint16(fvar + 8) }, (_, i) => {
      const at = fvar + view.getUint16(fvar + 4) + i * view.getUint16(fvar + 10);
      const value = (k: number) => view.getInt32(at + k) / 65536;
      return { tag: tagAt(view, at), min: value(4), normal: value(8), max: value(12) };
    });
    return {
      index,
      family: name(16) || name(1),
      postscript: name(6),
      weight: os2 === undefined ? (flags & 1 ? 700 : 400) : view.getUint16(os2 + 4),
      italic: os2 === undefined ? Boolean(flags & 2) : Boolean(view.getUint16(os2 + 62) & 0x201),
      axes,
      restricted: os2 !== undefined && (view.getUint16(os2 + 8) & 0xf) === 2,
    };
  });
}

/** Take one face out of a collection, as a font file of its own. */
export function takeFace(data: Uint8Array, index: number): Uint8Array {
  const view = viewOf(data);
  if (tagAt(view, 0) !== 'ttcf') return data;
  const start = startsOf(view)[index]!;
  const tables = [...tablesAt(view, start)];
  const padded = (n: number) => (n + 3) & ~3;
  let at = 12 + tables.length * 16;
  const out = new Uint8Array(tables.reduce((n, [, { length }]) => n + padded(length), at));
  const made = viewOf(out);
  out.set(data.subarray(start, start + at));
  tables.forEach(([, table], i) => {
    made.setUint32(12 + i * 16 + 8, at);
    out.set(data.subarray(table.at, table.at + table.length), at);
    at += padded(table.length);
  });
  return out;
}

/** The upright face nearest to a weight. */
export const nearest = <T extends { weight: number; italic: boolean }>(faces: T[], weight: number): T =>
  faces.reduce((best, face) => {
    const off = (f: T) => Math.abs(f.weight - weight) + (f.italic ? 1000 : 0);
    return off(face) < off(best) ? face : best;
  });

const made = new WeakMap<Uint8Array, Map<number, Promise<Uint8Array>>>();
/** A plain font of one weight from any font file, collections and variable fonts included. */
export function fontOfWeight(data: Uint8Array, weight: 400 | 700): Promise<Uint8Array> {
  const known = made.get(data) ?? new Map<number, Promise<Uint8Array>>();
  made.set(data, known);
  if (!known.has(weight)) known.set(weight, plain(data, weight));
  return known.get(weight)!;
}
async function plain(data: Uint8Array, weight: number): Promise<Uint8Array> {
  if (isPacked(data)) return data;
  let face: Face;
  try {
    const faces = facesOf(data);
    face = nearest(faces.filter(({ family }) => family === faces[0]!.family), weight);
  } catch {
    // Unusual but perhaps still fine. The renderer has the last word.
    return data;
  }
  const single = takeFace(data, face.index);
  return face.axes.length ? pin(single, face.axes.map(({ tag, min, normal, max }) => [tag, tag === 'wght' ? Math.min(max, Math.max(min, weight)) : normal])) : single;
}

/** The order of table names in the WOFF2 standard, up to the one that marks a variable font. */
const FVAR_IN_WOFF2 = 47;
/** Whether a font has adjustable weights that cannot be used, because the file is packed. */
export function isPackedVariable(data: Uint8Array): boolean {
  if (!isPacked(data)) return false;
  try {
    const view = viewOf(data);
    const count = view.getUint16(12);
    if (tagAt(view, 0) === 'wOFF') return Array.from({ length: count }, (_, i) => tagAt(view, 44 + i * 20)).includes('fvar');
    let at = 48;
    const number = () => { let n = 0, byte; do { byte = view.getUint8(at++); n = n * 128 + (byte & 127); } while (byte & 128); return n; };
    for (let i = 0; i < count; i++) {
      const flags = view.getUint8(at++);
      const known = flags & 63;
      if (known === 63) at += 4;
      if (known === FVAR_IN_WOFF2) return true;
      number();
      // glyf and loca are changed by default, other tables only when their flag says so.
      if ((known === 10 || known === 11) === (flags >> 6 === 0)) number();
    }
  } catch { /* damaged, which the renderer reports */ }
  return false;
}

export interface FontFile { name: string; data: Uint8Array }
export interface FontChoice {
  family: string;
  regular: FontFile;
  /** Only when there is a real bold in another file. */
  bold?: FontFile;
  /** One file that holds every weight. */
  variable: boolean;
  restricted: boolean;
}

const WORDS: [RegExp, number][] = [
  [/thin|hairline/, 100], [/(extra|ultra)[\s-]?light/, 200], [/(semi|demi)[\s-]?light/, 350], [/light/, 300], [/medium/, 500],
  [/(semi|demi)[\s-]?bold|demi/, 600], [/(extra|ultra)[\s-]?bold|heavy/, 800], [/black/, 900], [/bold/, 700],
];
/** Weight and slant from words such as "SemiBold Italic" or a file name such as inter-700.woff2. */
export function styleOf(words: string): { weight: number; italic: boolean } {
  const text = words.toLowerCase();
  return { weight: WORDS.find(([word]) => word.test(text))?.[1] ?? Number(/(?<!\d)[1-9]00(?!\d)/.exec(text)?.[0] ?? 400), italic: /italic|oblique|kursiv/.test(text) };
}

/** Pick the regular and the bold from the files someone added. `want` names faces inside collections. */
export function chooseFonts(files: FontFile[], want?: string[]): FontChoice {
  const faces = files.flatMap((file) => {
    const stem = file.name.replace(/\.\w+$/, '');
    if (isPacked(file.data)) return [{ file, index: 0, family: stem, postscript: '', axes: isPackedVariable(file.data) ? [{}] : [], restricted: false, ...styleOf(stem) }];
    try {
      return facesOf(file.data).map((face) => ({ ...face, file, family: face.family || stem }));
    } catch {
      throw new MochaError(`${file.name} is not a font that can be read. Use a TTF, OTF, TTC, WOFF or WOFF2 file.`);
    }
  });
  const named = faces.filter((face) => want?.includes(face.postscript));
  const from = named.length ? named : faces;
  const regular = nearest(from, 400);
  const bold = nearest(from.filter((face) => isPacked(face.file.data) || face.family === regular.family), 700);
  const single = (face: (typeof faces)[number]): FontFile => {
    const data = takeFace(face.file.data, face.index);
    return data === face.file.data ? face.file : { name: `${face.postscript || face.file.name.replace(/\.\w+$/, '')}.ttf`, data };
  };
  const variable = regular.axes.length > 0;
  return {
    family: regular.family,
    regular: single(regular),
    ...(bold.file !== regular.file || bold.index !== regular.index ? bold.weight >= 600 && !bold.italic && { bold: single(bold) } : {}),
    variable,
    restricted: regular.restricted,
  };
}
