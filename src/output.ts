import type { Config } from './config/schema.js';
import { platform } from './platform/index.js';
import { compose, parseSvg, rasterize } from './svg.js';
import { MochaError, toBytes, toText, type Report } from './util.js';

type Make<T> = () => T | Promise<T>;

export interface OutputOptions {
  /** Limit the build to some public files, which keeps live previews quick. */
  only?: (name: string) => boolean;
  /** Skip the slow final compression. */
  draft?: boolean;
}

/** Collects files in memory and swaps in the user's overrides. */
export class Output {
  readonly files = new Map<string, Uint8Array>();
  private used = new Set<string>();

  constructor(
    private config: Config,
    private report: Report,
    private options: OutputOptions = {},
  ) {}

  write(path: string, data: Uint8Array | string) {
    this.files.set(path, typeof data === 'string' ? toBytes(data) : data);
  }

  private async override(name: string): Promise<{ file: string; data: Uint8Array } | undefined> {
    const source = this.config.overrides[name];
    if (!source) return undefined;
    this.used.add(name);
    const file = platform().resolve(this.config.root, source);
    try {
      return { file, data: await platform().readFile(file) };
    } catch {
      throw new MochaError(`Override for ${name} not found: ${file}`);
    }
  }

  /** The override for a PNG if there is one, else the generated picture. */
  async png(name: string, width: number, height: number, make: Make<Uint8Array>): Promise<Uint8Array> {
    const finish = (png: Uint8Array) => (this.options.draft ? png : platform().optimize(png));
    const custom = await this.override(name);
    if (!custom) return finish(await make());
    if (custom.file.toLowerCase().endsWith('.svg')) {
      return finish(await rasterize(compose(parseSvg(toText(custom.data)), { width, height })));
    }
    const picture = await platform().decode(custom.data).catch(() => { throw new MochaError(`Override for ${name} is not a picture: ${custom.file}`); });
    if (picture.width !== width || picture.height !== height) {
      throw new MochaError(`Override for ${name} must be ${width}x${height}, but ${custom.file} is ${picture.width}x${picture.height}.`);
    }
    return picture.format === 'png' ? custom.data : platform().encode(picture);
  }

  private wanted(name: string) {
    if (!this.options.only || this.options.only(name)) return true;
    if (this.config.overrides[name]) this.used.add(name);
    return false;
  }

  async emitPng(name: string, width: number, height: number, make: Make<Uint8Array>) {
    if (this.wanted(name)) this.write(`public/${name}`, await this.png(name, width, height, make));
  }

  async emitFile(name: string, make: Make<Uint8Array | string>) {
    if (this.wanted(name)) this.write(`public/${name}`, (await this.override(name))?.data ?? (await make()));
  }

  warnUnusedOverrides() {
    for (const name of Object.keys(this.config.overrides)) {
      if (!this.used.has(name)) this.report.warn(`Override "${name}" matches no generated file. Is the "full" preset needed?`);
    }
  }
}
