import sharp from 'sharp';
import { resolveConfig } from '../../src/config/resolve.js';
import { generate } from '../../src/core.js';
import type { OutputOptions } from '../../src/output.js';
import { setPlatform, type Platform } from '../../src/platform/index.js';
import { nodePlatform } from '../../src/platform/node.js';
import { Report, toBytes, toText } from '../../src/util.js';

/** The project's files. They only exist in memory, which keeps these tests quick. */
export const files = new Map<string, Uint8Array>();
const fonts = new Map<string, Promise<Uint8Array>>();
export const memory: Platform = {
  ...nodePlatform,
  resolve: (_root, path) => path,
  async readFile(path) {
    const data = files.get(path);
    if (!data) throw new Error(`no ${path}`);
    return data;
  },
  font(name) {
    if (!fonts.has(name)) fonts.set(name, nodePlatform.font(name));
    return fonts.get(name)!;
  },
};
setPlatform(memory);

export const drawing = (width: number, height: number, body: string, extra = '') => toBytes(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}"${extra}>${body}</svg>`);
export const flat = async (width: number, height: number, background: string, type: 'png' | 'jpeg' | 'webp' = 'png') =>
  new Uint8Array(await sharp({ create: { width, height, channels: 4, background } }).toFormat(type).toBuffer());
/** A picture that does not compress, such as a photo. */
export const noise = async (width: number, height: number, type: 'png' | 'jpeg' = 'png') =>
  new Uint8Array(await sharp({ create: { width, height, channels: 3, background: '#808080', noise: { type: 'gaussian', mean: 128, sigma: 60 } } }).toFormat(type).toBuffer());

files.set('logo.svg', drawing(100, 100, '<circle cx="50" cy="50" r="45" fill="#7c4a2d"/>'));
files.set('wide.svg', drawing(500, 100, '<path d="M5 20h60v60H5zM105 20h60v60h-60zM205 20h60v60h-60zM435 20h60v60h-60z" fill="#0066cc"/>'));

export const site = { name: 'Bean There', url: 'https://a.example', description: 'Small-batch coffee.' };
export const config = (extra: object = {}) => resolveConfig({ site, logo: 'logo.svg', ...extra }, '');

export async function make(extra: object = {}, only?: string | RegExp | ((name: string) => boolean), options: OutputOptions = {}) {
  const report = new Report();
  const wanted = typeof only === 'string' ? (n: string) => n === only : only instanceof RegExp ? (n: string) => only.test(n) : only;
  const { files: made, palette } = await generate(await config(extra), report, { ...(wanted && { only: wanted }), ...options });
  const file = (name: string) => made.get(name) ?? made.get(`public/${name}`)!;
  return {
    made, palette, warnings: report.warnings, file,
    text: (name: string) => toText(file(name)),
    pixels: (name: string) => sharp(file(name)).ensureAlpha().raw().toBuffer({ resolveWithObject: true }),
  };
}
/** Colour of one point, as four numbers. */
export const at = ({ data, info }: { data: Buffer; info: { width: number } }, x: number, y: number) => [...data.subarray((y * info.width + x) * 4, (y * info.width + x) * 4 + 4)];
