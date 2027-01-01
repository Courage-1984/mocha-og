import { describe, expect, it } from 'vitest';
import { loadLogo } from '../src/logo.js';
import { chroma, toHex } from '../src/palette/color.js';
import { parsePalette, resolvePalette } from '../src/palette/index.js';
import { Report, toBytes } from '../src/util.js';
import { config, drawing, files } from './helpers/engine.js';

const palette = async (extra: object) => {
  const report = new Report();
  const settings = await config(extra);
  return { ...(await resolvePalette(settings, await loadLogo(settings, new Report()), report)), warnings: report.warnings.join('\n') };
};
const json = (value: unknown) => parsePalette(JSON.stringify(value));

describe('reading a palette', () => {
  it('only takes links it understands, and valid JSON', () => {
    for (const link of ['https://coolors.co/', 'https://coolors.co/nope', 'https://other.example/264653', 'https://notcoolors.co/264653']) expect(() => parsePalette(link)).toThrow('Only Coolors');
    expect(parsePalette('https://coolors.co/palette/264653-2A9D8F')).toEqual([{ name: 'color-1', hex: '#264653' }, { name: 'color-2', hex: '#2a9d8f' }]);
    expect(() => parsePalette('{')).toThrow('not valid JSON');
    for (const nothing of [{}, null, 5, { a: 'nope', b: { $value: '{not.there}' }, c: { colorSpace: 'srgb' } }]) expect(() => json(nothing)).toThrow('No colours found');
  });

  it('follows references, and does not follow them in circles', () => {
    expect(json({ base: { value: '#abcdef' }, link: { value: '{base}' }, loop: { value: '{loop}' }, deep: { value: '{base.value.more}' } })).toEqual([{ name: 'base', hex: '#abcdef' }, { name: 'link', hex: '#abcdef' }]);
  });

  it('reads colour spaces, also with parts left out', () => {
    const space = (colorSpace: string, ...components: unknown[]) => ({ $value: { colorSpace, components } });
    const made = json({ a: space('hsl', 0, 100, 50), b: space('oklch', 0.5, 'none', 'none'), c: space('srgb', 1, 0, 'none'), d: space('display-p3', 1, 1, 1), e: space('nonsense', 1, 1, 1) });
    expect(Object.fromEntries(made.map(({ name, hex }) => [name, hex]))).toMatchObject({ a: '#ff0000', c: '#ff0000', d: '#ffffff' });
    expect(made.find((s) => s.name === 'b')!.hex).toMatch(/^#(..)\1\1$/);
    expect(made.some((s) => s.name === 'e')).toBe(false);
  });

  it('reads Figma variables, named or not', () => {
    const value = { r: 1, g: 0, b: 0 };
    const variables = { one: { name: 'Brand/Main', valuesByMode: { m: value } }, two: { valuesByMode: { m: { type: 'VARIABLE_ALIAS', id: 'one' } } }, three: { valuesByMode: { m: { type: 'VARIABLE_ALIAS', id: 'gone' } } }, four: { valuesByMode: { m: 12 } } };
    expect(json({ meta: { variables } })).toEqual([{ name: 'Brand/Main', hex: '#ff0000' }, { name: 'two', hex: '#ff0000' }]);
  });
});

describe('choosing colours', () => {
  it('takes them from a file or a link, by name where there is one', async () => {
    files.set('tokens.json', toBytes(JSON.stringify({ brand: '#123456', 'accent colour': '#cc0000', surface: '#fafafa', fg: '#222222' })));
    expect(await palette({ palette: 'tokens.json' })).toEqual({ theme: '#123456', accent: '#cc0000', background: '#fafafa', text: '#222222', warnings: '' });
    expect(await palette({ palette: 'https://coolors.co/264653-2a9d8f' })).toMatchObject({ theme: '#264653', accent: '#2a9d8f' });
    await expect(palette({ palette: 'gone.json' })).rejects.toThrow('Palette not found: gone.json');
    expect(await palette({ palette: 'tokens.json', colors: { theme: 'rebeccapurple' } })).toMatchObject({ theme: '#663399' });
  });

  it('copes with grey, light and one-colour logos', async () => {
    files.set('grey.svg', drawing(10, 10, '<circle cx="5" cy="5" r="4" fill="#555555"/>'));
    files.set('light.svg', drawing(10, 10, '<circle cx="5" cy="5" r="4" fill="#ffe680"/>'));
    files.set('block.svg', drawing(10, 10, '<rect width="10" height="10" fill="#336699"/>'));
    expect(await palette({ logo: 'grey.svg' })).toMatchObject({ theme: '#555555', accent: '#555555', background: '#ffffff' });
    expect(await palette({ logo: 'light.svg' })).toMatchObject({ background: '#0a0a0a', text: '#ffffff' });
    expect(await palette({ logo: 'block.svg' })).toMatchObject({ theme: '#000000', background: '#336699' });
  });

  it('warns about colours that are hard to see, but only about an accent you chose', async () => {
    expect((await palette({ colors: { theme: '#eeeeee', background: '#ffffff', text: '#cccccc', accent: '#dddddd' } })).warnings.match(/Low contrast: (text|theme|accent)/g)).toHaveLength(3);
    expect((await palette({ colors: { theme: '#000000', background: '#ffffff' } })).warnings).toBe('');
  });

  it('refuses what is no colour', () => {
    expect(() => toHex('bean')).toThrow('"bean" is not a colour.');
    expect([chroma('bean'), chroma('#808080') < 0.001, chroma('#ff0000') > 0.2]).toEqual([0, true, true]);
  });
});
