import type { Config } from './config/schema.js';
import { platform } from './platform/index.js';
import { compose, parseSvg, rasterize } from './svg.js';
import { MochaError, Report, toBytes, toText } from './util.js';

/** Makes a file. Problems go to the report it is given, so they stay with that file. */
type Make<T> = (report: Report) => T | Promise<T>;

export interface Made {
  data: Uint8Array;
  warnings: string[];
}

export interface OutputOptions {
  /** Limit the build to some public files, which keeps live previews quick. */
  only?: (name: string) => boolean;
  /** Reuse a picture from an earlier build, or make it and remember it. */
  keep?: (name: string, make: () => Promise<Made>) => Promise<Made>;
  /** Called before each file. Throw here to stop a build that is no longer needed. */
  pause?: () => Promise<void>;
}

/** Drawing uses one thread, but compressing does not, so a few files at a time is faster. */
const AT_ONCE = 6;

/** Collects files in memory and swaps in the user's overrides. Files are queued first and made by `run`. */
export class Output {
  readonly files = new Map<string, Uint8Array>();
  private used = new Set<string>();
  private jobs: (() => Promise<void>)[] = [];
  private notes = new Map<string, string[]>();

  constructor(
    private config: Config,
    private report: Report,
    private options: OutputOptions = {},
  ) {}

  write(path: string, data: Uint8Array | string) {
    this.files.set(path, typeof data === 'string' ? toBytes(data) : data);
  }

  private async override(name: string): Promise<{ file: string; data: Uint8Array } | undefined> {
    const source = this.source(name);
    if (!source) return undefined;
    this.uses(name);
    const file = platform().resolve(this.config.root, source);
    try {
      return { file, data: await platform().readFile(file) };
    } catch {
      throw new MochaError(`Override for ${name} not found: ${file}`);
    }
  }

  /** A card with a picture is a .jpg, but an override written for its .png name still counts. */
  private source(name: string): string | undefined {
    return this.config.overrides[name] ?? this.config.overrides[name.replace(/\.jpg$/, '.png')];
  }

  /** The override for a picture if there is one, else the generated picture. */
  async png(name: string, width: number, height: number, make: Make<Uint8Array>): Promise<Uint8Array> {
    const draw = async (): Promise<Made> => {
      const report = new Report();
      return { data: await this.picture(name, width, height, () => make(report)), warnings: report.warnings };
    };
    const { data, warnings } = await (this.options.keep ? this.options.keep(name, draw) : draw());
    this.notes.set(name, warnings);
    return data;
  }

  private async picture(name: string, width: number, height: number, make: () => Uint8Array | Promise<Uint8Array>): Promise<Uint8Array> {
    const custom = await this.override(name);
    if (!custom) return make();
    const as = name.endsWith('.jpg') ? 'jpeg' : 'png';
    if (custom.file.toLowerCase().endsWith('.svg')) return rasterize(compose(parseSvg(toText(custom.data)), { width, height }), as);
    const picture = await platform().decode(custom.data).catch(() => { throw new MochaError(`Override for ${name} is not a picture: ${custom.file}`); });
    if (picture.width !== width || picture.height !== height) {
      throw new MochaError(`Override for ${name} must be ${width}x${height}, but ${custom.file} is ${picture.width}x${picture.height}.`);
    }
    return picture.format === as ? custom.data : platform().encode(picture, as);
  }

  /** Note that an override belongs to this build, even when its file is not made this time. */
  uses(name: string) {
    for (const key of [name, name.replace(/\.jpg$/, '.png')]) if (this.config.overrides[key]) this.used.add(key);
  }

  private queue(name: string, make: () => Promise<Uint8Array | string>) {
    this.uses(name);
    if (this.options.only && !this.options.only(name)) return;
    // Taking the place now keeps the list in order, whichever file is finished first.
    this.write(`public/${name}`, '');
    this.jobs.push(async () => this.write(`public/${name}`, await make()));
  }

  emitPng(name: string, width: number, height: number, make: Make<Uint8Array>) {
    this.queue(name, () => this.png(name, width, height, make));
  }

  emitFile(name: string, make: Make<Uint8Array | string>) {
    this.queue(name, async () => (await this.override(name))?.data ?? (await make(this.report)));
  }

  /** Make everything that was queued. */
  async run() {
    const jobs = this.jobs.splice(0);
    let failed = false;
    const work = async () => {
      for (let job = jobs.shift(); job && !failed; job = jobs.shift()) {
        await this.options.pause?.();
        await job();
      }
    };
    await Promise.all(Array.from({ length: AT_ONCE }, () => work().catch((e) => { failed = true; throw e; })));
    for (const name of [...this.notes.keys()].sort()) for (const w of this.notes.get(name)!) this.report.warn(w);
  }

  warnUnusedOverrides() {
    for (const name of Object.keys(this.config.overrides)) {
      if (!this.used.has(name)) this.report.warn(`Override "${name}" matches no generated file. Is the "full" preset needed?`);
    }
  }
}
