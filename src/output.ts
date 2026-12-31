import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import sharp from 'sharp';
import type { Config } from './config/schema.js';
import { compose, optimizePng, parseSvg, rasterize } from './svg.js';
import { MochaError, type Report } from './util.js';

/** Writes files and swaps in the user's overrides. */
export class Output {
  readonly dir: string;
  readonly files: string[] = [];
  private used = new Set<string>();

  constructor(
    private config: Config,
    private report: Report,
  ) {
    this.dir = resolve(config.root, config.output);
  }

  async write(path: string, data: Buffer | string) {
    const file = join(this.dir, path);
    await mkdir(dirname(file), { recursive: true });
    await writeFile(file, data);
    if (!this.files.includes(path)) this.files.push(path);
  }

  private async override(name: string): Promise<{ file: string; data: Buffer } | undefined> {
    const source = this.config.overrides[name];
    if (!source) return undefined;
    this.used.add(name);
    const file = resolve(this.config.root, source);
    try {
      return { file, data: await readFile(file) };
    } catch {
      throw new MochaError(`Override for ${name} not found: ${file}`);
    }
  }

  /** The override for a PNG if there is one, else the generated picture. */
  async png(name: string, width: number, height: number, make: () => Buffer | Promise<Buffer>): Promise<Buffer> {
    const custom = await this.override(name);
    if (!custom) return optimizePng(await make());
    if (custom.file.toLowerCase().endsWith('.svg')) {
      return optimizePng(rasterize(compose(parseSvg(custom.data.toString('utf8')), { width, height })));
    }
    const meta = await sharp(custom.data).metadata();
    if (meta.width !== width || meta.height !== height) {
      throw new MochaError(`Override for ${name} must be ${width}x${height}, but ${custom.file} is ${meta.width}x${meta.height}.`);
    }
    return meta.format === 'png' ? custom.data : sharp(custom.data).png().toBuffer();
  }

  async emitPng(name: string, width: number, height: number, make: () => Buffer | Promise<Buffer>): Promise<Buffer> {
    const png = await this.png(name, width, height, make);
    await this.write(`public/${name}`, png);
    return png;
  }

  async emitFile(name: string, make: () => Buffer | string | Promise<Buffer | string>) {
    await this.write(`public/${name}`, (await this.override(name))?.data ?? (await make()));
  }

  warnUnusedOverrides() {
    for (const name of Object.keys(this.config.overrides)) {
      if (!this.used.has(name)) this.report.warn(`Override "${name}" matches no generated file. Is the "full" preset needed?`);
    }
  }
}
