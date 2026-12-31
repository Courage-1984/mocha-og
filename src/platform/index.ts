import type { Config } from '../config/schema.js';

export interface Pixels {
  /** RGBA, four bytes per pixel. */
  data: Uint8Array;
  width: number;
  height: number;
}

/** What the engine needs from its surroundings. Everything else is shared by Node and the browser. */
export interface Platform {
  /** Turn a path from the config into one that readFile accepts. */
  resolve(root: string, path: string): string;
  readFile(path: string): Promise<Uint8Array>;
  /** One of the bundled fonts in templates/fonts. */
  font(name: string): Promise<Uint8Array>;
  /** Look up emoji pictures by code point, or nothing when there are none. */
  emoji(config: Config): ((name: string) => Promise<Uint8Array | undefined>) | undefined;
  /** Draw an SVG. The pixels have premultiplied alpha. */
  render(svg: string): Pixels & { png(): Uint8Array | Promise<Uint8Array> };
  /** Decode a PNG, WebP or JPEG, turned the right way up. The alpha is not premultiplied. */
  decode(data: Uint8Array): Promise<Pixels & { format: string }>;
  encode(pixels: Pixels): Promise<Uint8Array>;
  /** Make a finished PNG smaller without changing how it looks. */
  optimize(png: Uint8Array): Promise<Uint8Array>;
  /** Draw an HTML card template. Needs a separate browser, so only Node has it. */
  screenshot?(html: string, width: number, height: number): Promise<Uint8Array>;
  /** Free anything a build started. */
  close?(): Promise<void>;
}

let current: Platform | undefined;
export const setPlatform = (platform: Platform) => {
  current = platform;
};
export function platform(): Platform {
  if (!current) throw new Error('No platform set. Import mocha-og from its main entry.');
  return current;
}
