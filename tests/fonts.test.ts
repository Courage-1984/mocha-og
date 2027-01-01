import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import sharp from 'sharp';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { resolveConfig } from '../src/config/load.js';
import { generate } from '../src/core.js';
import { chooseFonts, facesOf, fontOfWeight, isPacked, isPackedVariable, nearest, styleOf, takeFace } from '../src/fonts/index.js';
import { pin } from '../src/fonts/pin.js';
import { Report } from '../src/util.js';
import { collection, edit, rename, variableFont } from './helpers/fonts.js';

let dir: string;
let variable: Uint8Array;
let light: Uint8Array;
let bold: Uint8Array;
let both: Uint8Array;
beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), 'mocha-og-'));
  variable = await variableFont();
  light = await pin(variable, [['wght', 300]]);
  bold = await pin(variable, [['wght', 700]]);
  both = collection([bold, light]);
  await writeFile(join(dir, 'l.svg'), '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><circle cx="5" cy="5" r="4" fill="#0066cc"/></svg>');
  await Promise.all(Object.entries({ variable, light, bold }).map(([name, data]) => writeFile(join(dir, `${name}.ttf`), data)));
  await writeFile(join(dir, 'both.ttc'), both);
});
afterAll(() => rm(dir, { recursive: true, force: true }));

const packed = (name: string) => readFile(name).then((data) => new Uint8Array(data));
const site = { name: 'Site', url: 'https://a.example', description: 'D' };
async function card(social: object) {
  const report = new Report();
  const config = await resolveConfig({ site, logo: 'l.svg', social: { banners: false, square: false, ...social }, pages: [{ path: '/', title: 'Hamburg', description: 'Small text below it' }] }, dir);
  const { files } = await generate(config, report);
  const head = Buffer.from(files.get('head/index.html')!).toString();
  const ink = async (top: number, height: number) => {
    const { data } = await sharp(files.get('public/og/index.png')!).extract({ left: 60, top, width: 1080, height }).greyscale().raw().toBuffer({ resolveWithObject: true });
    return data.reduce((n, v) => n + (255 - v), 0) / 255;
  };
  return { png: Buffer.from(files.get('public/og/index.png')!), warnings: report.warnings, version: /\?v=(\w+)/.exec(head)![1], ink };
}

describe('font files', () => {
  it('reads names, weight, slant and axes', () => {
    expect(facesOf(variable)).toEqual([{ index: 0, family: 'Space Grotesk', postscript: 'SpaceGrotesk-Light', weight: 300, italic: false, restricted: false, axes: [{ tag: 'wght', min: 300, normal: 300, max: 700 }] }]);
    expect(facesOf(bold)[0]).toMatchObject({ weight: 700, axes: [] });
  });

  it('reads the licence mark and the slant, and old Mac fonts that have neither', () => {
    expect(facesOf(edit(bold, 'OS/2', 8, 2))[0]!.restricted).toBe(true);
    expect(facesOf(edit(bold, 'OS/2', 8, 4))[0]!.restricted).toBe(false);
    expect(facesOf(edit(bold, 'OS/2', 62, 1))[0]!.italic).toBe(true);
    const old = (style: number) => facesOf(edit(edit(bold, 'head', 44, style), 'OS/2', 'rename'))[0]!;
    expect([old(0), old(1), old(2)].map(({ weight, italic, restricted }) => [weight, italic, restricted])).toEqual([[400, false, false], [700, false, false], [400, true, false]]);
  });

  it('prefers the English name, wherever it was written', () => {
    const family = (...names: Parameters<typeof rename>[1]) => facesOf(rename(light, names))[0]!.family;
    expect(family([3, 0x411, 1, '日本'], [3, 0x409, 1, 'Nihon'], [1, 0, 1, 'Mac'])).toBe('Nihon');
    expect(family([3, 0x411, 1, '日本'], [1, 0, 1, 'Mac'])).toBe('Mac');
    expect(family([1, 11, 1, 'x'], [0, 0, 1, 'Ünï'])).toBe('x');
    expect(family([0, 0, 1, 'Ünï'])).toBe('Ünï');
    expect(family([3, 0x409, 1, 'Some Light'], [3, 0x409, 16, 'Some'])).toBe('Some');
  });

  it('leaves axes other than the weight at their usual value', async () => {
    const at = facesOf(variable)[0]!;
    const other = variable.slice();
    const place = Buffer.from(other).lastIndexOf('wght');
    other.set(Buffer.from('wdth'), Buffer.from(other).indexOf('wght'));
    expect(place).toBeGreaterThan(0);
    const [face] = facesOf(other);
    expect(face!.axes).toEqual([{ ...at.axes[0], tag: 'wdth' }]);
    expect(facesOf(await fontOfWeight(other, 700))[0]!.axes).toEqual([]);
  });

  it('tries again when its tool did not load, and says so when a font cannot be changed', async () => {
    vi.resetModules();
    const [{ setPlatform }, { nodePlatform }, fresh] = await Promise.all([import('../src/platform/index.js'), import('../src/platform/node.js'), import('../src/fonts/pin.js')]);
    setPlatform({ ...nodePlatform, fontTool: async () => { throw new Error('offline'); } });
    await expect(fresh.pin(variable, [['wght', 400]])).rejects.toThrow('offline');
    setPlatform(nodePlatform);
    expect(facesOf(await fresh.pin(variable, [['wght', 400]]))[0]!.weight).toBe(400);
    await expect(fresh.pin(edit(variable, 'glyf', 'rename').slice(0, 300), [['wght', 400]])).rejects.toThrow('This variable font could not be read.');
  });

  it('takes one font out of a collection', async () => {
    expect(facesOf(both).map(({ index, weight }) => [index, weight])).toEqual([[0, 700], [1, 300]]);
    expect(facesOf(takeFace(both, 1))).toEqual(facesOf(light));
    expect(takeFace(bold, 0)).toBe(bold);
    expect(facesOf(await fontOfWeight(both, 700))[0]!.weight).toBe(700);
    expect(facesOf(await fontOfWeight(both, 400))[0]!.weight).toBe(300);
  });

  it('makes plain fonts of a variable one, and remembers them', async () => {
    const [regular, heavy] = [await fontOfWeight(variable, 400), await fontOfWeight(variable, 700)];
    expect([regular, heavy].map((data) => facesOf(data)[0])).toMatchObject([{ weight: 400, axes: [] }, { weight: 700, axes: [] }]);
    expect(await fontOfWeight(variable, 400)).toBe(regular);
    // A font whose boldest weight is lower gives the boldest it has.
    expect(facesOf(await pin(variable, [['wght', 9999]]))[0]!.weight).toBe(700);
  });

  it('knows packed fonts, and which of them are variable', async () => {
    const [plain2, plain1, wide] = await Promise.all(['templates/fonts/fraunces-latin-700-normal.woff2', 'templates/fonts/inter-latin-400-normal.woff', 'node_modules/@fontsource-variable/bricolage-grotesque/files/bricolage-grotesque-latin-wght-normal.woff2'].map(packed)) as [Uint8Array, Uint8Array, Uint8Array];
    expect([plain2, plain1, wide, variable].map(isPacked)).toEqual([true, true, true, false]);
    expect([plain2, plain1, wide, variable].map(isPackedVariable)).toEqual([false, false, true, false]);
    const marked = plain1.slice();
    marked.set(Buffer.from('fvar'), 44);
    expect(isPackedVariable(marked)).toBe(true);
    expect(isPackedVariable(wide.slice(0, 49))).toBe(false);
    expect(await fontOfWeight(plain2, 700)).toBe(plain2);
  });

  it.each([
    ['Regular', 400, false], ['Bold Italic', 700, true], ['SemiBold', 600, false], ['Demi', 600, false], ['Extra Light Oblique', 200, true], ['Semilight', 350, false], ['Light', 300, false],
    ['Medium', 500, false], ['Ultra-Bold', 800, false], ['Black', 900, false], ['Thin', 100, false], ['inter-latin-700-normal', 700, false], ['font2400', 400, false],
  ])('understands the style "%s"', (words, weight, italic) => expect(styleOf(words)).toEqual({ weight, italic }));

  it('prefers upright over slanted, however far the weight is', () => {
    expect(nearest([{ weight: 400, italic: true }, { weight: 900, italic: false }], 400)).toEqual({ weight: 900, italic: false });
  });
});

describe('choosing from files', () => {
  const file = (name: string, data: Uint8Array) => ({ name, data });
  it('finds the regular and the bold among several files', () => {
    const made = chooseFonts([file('a.ttf', edit(bold, 'OS/2', 62, 1)), file('b.ttf', bold), file('c.ttf', light)]);
    expect(made).toMatchObject({ family: 'Space Grotesk', regular: { name: 'c.ttf' }, bold: { name: 'b.ttf' }, variable: false, restricted: false });
  });
  it('offers no bold when there is none, or when one file holds all weights', () => {
    expect(chooseFonts([file('c.ttf', light)]).bold).toBeUndefined();
    expect(chooseFonts([file('c.ttf', light), file('d.ttf', edit(light, 'OS/2', 4, 500))]).bold).toBeUndefined();
    expect(chooseFonts([file('v.ttf', variable)])).toMatchObject({ variable: true, regular: { name: 'v.ttf', data: variable } });
  });
  it('takes the named faces out of a collection, and all of them without names', () => {
    const made = chooseFonts([file('both.ttc', both)]);
    expect([facesOf(made.regular.data)[0]!.weight, facesOf(made.bold!.data)[0]!.weight]).toEqual([300, 700]);
    expect(made.regular.name).toMatch(/^SpaceGrotesk.*\.ttf$/);
    const other = chooseFonts([file('x.ttc', collection([edit(light, 'name', 'rename'), bold]))], [facesOf(bold)[0]!.postscript]);
    expect(facesOf(other.regular.data)[0]!.weight).toBe(700);
    expect(other.bold).toBeUndefined();
  });
  it('names a face without a name of its own after the file, and knows packed variable fonts', async () => {
    const nameless = edit(light, 'name', 'rename');
    expect(chooseFonts([file('pair.ttc', collection([nameless, nameless]))]).regular.name).toBe('pair.ttf');
    const wide = await packed('node_modules/@fontsource-variable/bricolage-grotesque/files/bricolage-grotesque-latin-wght-normal.woff2');
    expect(chooseFonts([file('b.woff2', wide)]).variable).toBe(true);
  });
  it('goes by the file name when the file is packed', async () => {
    const [a, b] = await Promise.all(['templates/fonts/inter-latin-400-normal.woff', 'templates/fonts/inter-latin-700-normal.woff'].map(packed)) as [Uint8Array, Uint8Array];
    expect(chooseFonts([file('inter-700.woff', b), file('inter-400.woff', a)])).toMatchObject({ family: 'inter-400', regular: { name: 'inter-400.woff' }, bold: { name: 'inter-700.woff' }, variable: false });
  });
  it('uses the file name when the font has no name, and says so when it is no font at all', () => {
    expect(chooseFonts([file('Mine.ttf', edit(light, 'name', 'rename'))]).family).toBe('Mine');
    expect(() => chooseFonts([file('photo.ttf', new Uint8Array(300))])).toThrow('photo.ttf is not a font');
    expect(() => chooseFonts([file('cut.ttf', light.slice(0, 2000))])).toThrow('cut.ttf is not a font');
    expect(() => chooseFonts([file('none.ttc', collection([]))])).toThrow('none.ttc is not a font');
  });
});

describe('fonts on cards', () => {
  it('gives variable fonts and collections their real weights', async () => {
    const [separate, one, collected] = await Promise.all([{ regular: 'light.ttf', bold: 'bold.ttf' }, { regular: 'variable.ttf' }, { regular: 'both.ttc' }].map((fonts) => card({ fonts })));
    expect(collected!.png.equals(separate!.png)).toBe(true);
    expect(await one!.ink(150, 200)).toBeCloseTo(await separate!.ink(150, 200), 0);
    expect(one!.png.equals(separate!.png)).toBe(false); // The regular is 400 here, not 300.
  });
  it('can leave small text in Inter', async () => {
    const [inter, titles, all] = await Promise.all([{}, { fonts: { regular: 'variable.ttf', use: 'titles' } }, { fonts: { regular: 'variable.ttf' } }].map(card));
    const small = (c: typeof inter) => sharp(c!.png).extract({ left: 0, top: 480, width: 1200, height: 150 }).raw().toBuffer();
    expect((await small(titles)).equals(await small(inter))).toBe(true);
    expect((await small(titles)).equals(await small(all))).toBe(false);
    expect(titles!.png.equals(inter!.png)).toBe(false);
  });
  it('changes the address of share images when the font file changes under the same name', async () => {
    await writeFile(join(dir, 'swap.ttf'), light);
    const before = await card({ fonts: { regular: 'swap.ttf' }, fallbackFonts: ['bold.ttf'] });
    await writeFile(join(dir, 'swap.ttf'), bold);
    expect((await card({ fonts: { regular: 'swap.ttf' }, fallbackFonts: ['bold.ttf'] })).version).not.toBe(before.version);
  });
  it('says which file is not a font, which is missing, and which needs its TTF version', async () => {
    await writeFile(join(dir, 'bad.ttf'), new Uint8Array(500));
    await expect(card({ fonts: { regular: 'bad.ttf' } })).rejects.toThrow(/Cannot read font: .*bad\.ttf/);
    await expect(card({ fonts: { regular: 'none.ttf' } })).rejects.toThrow(/Font not found: .*none\.ttf/);
    await writeFile(join(dir, 'v.woff2'), await packed('node_modules/@fontsource-variable/bricolage-grotesque/files/bricolage-grotesque-latin-wght-normal.woff2'));
    expect((await card({ fonts: { regular: 'v.woff2' } })).warnings.join()).toContain('Use the TTF version');
  });
});
