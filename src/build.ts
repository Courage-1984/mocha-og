import './platform/node.js';
import { createHash } from 'node:crypto';
import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join, relative, resolve, sep } from 'node:path';
import type { Config } from './config/schema.js';
import { check, generate, pagesWithoutFile, planInject, publicFolder, withScanned, type HtmlFiles } from './core.js';
import { isSiteFile } from './html/index.js';
import { fitSiteFiles, siteFiles } from './meta/sitefiles.js';
import type { Palette } from './palette/index.js';
import { decodeHtml, MochaError, Report, toText } from './util.js';

const slashes = (path: string) => path.split(sep).join('/');

export async function readHtml(dir: string, report: Report, config: Pick<Config, 'root' | 'output'>): Promise<HtmlFiles> {
  const output = slashes(relative(dir, resolve(config.root, config.output)));
  const entries = await readdir(dir, { recursive: true, withFileTypes: true }).catch(() => { throw new MochaError(`HTML folder not found: ${dir}`); });
  const names = entries
    .filter((f) => f.isFile() && /\.html?$/i.test(f.name))
    .map((f) => slashes(relative(dir, join(f.parentPath, f.name))))
    .filter((f) => isSiteFile(f, output))
    .sort();
  const html: HtmlFiles = new Map();
  for (const name of names) {
    const text = decodeHtml(await readFile(join(dir, name)));
    if (text === undefined) report.warn(`${name}: skipped, it is not saved as UTF-8.`);
    else html.set(name, text);
  }
  return html;
}

const sha = (data: Uint8Array) => createHash('sha256').update(data).digest('hex');

async function save(file: string, data: Uint8Array | string) {
  await mkdir(dirname(file), { recursive: true });
  await writeFile(file, data);
}

const scanned = async (config: Config, report: Report) =>
  config.scan ? withScanned(config, await readHtml(resolve(config.root, config.scan), report, config), report).config : config;

export interface BuildResult {
  dir: string;
  files: string[];
  palette: Palette;
  warnings: string[];
}

export async function build(input: Config, report = new Report()): Promise<BuildResult> {
  const config = await scanned(input, report);
  const { files, palette } = await generate(config, report);
  const dir = resolve(config.root, config.output);
  for (const [name, data] of files) await save(join(dir, name), data);
  return { dir, files: [...files.keys()], palette, warnings: report.warnings };
}

export interface InjectOptions {
  dryRun?: boolean;
  replace?: boolean;
  force?: boolean;
}

export async function inject(input: Config, dir: string, options: InjectOptions = {}) {
  const report = new Report();
  const html = await readHtml(dir, report, input);
  // Every edit is worked out before writing, so a bad page cannot leave the site half done.
  const { config, edits } = await planInject(input, html, options, report);
  if (!edits.length) throw new MochaError(`No pages to change in ${dir}.`);
  for (const { path } of pagesWithoutFile(input, edits, html)) report.warn(`${path} is in the config but has no HTML file in ${dir}.`);
  for (const { file, kept, skipped } of edits) {
    if (skipped) report.warn(`${file}: skipped, ${skipped}.`);
    else if (kept.length) report.warn(`${file}: kept existing ${kept.join(', ')}.${options.replace ? '' : ` Use --replace to swap them${kept.includes('jsonld') ? ' (JSON-LD is always kept)' : ''}.`}`);
  }
  const changed = edits.filter((e) => e.html !== undefined);
  let copied = 0;
  if (!options.dryRun) {
    const result = await build(config, report);
    // Remembers what was put where, so that our own files can be updated and yours are left alone.
    const record = join(result.dir, 'injected.json');
    const ours: Record<string, string> = await readFile(record, 'utf8').then(JSON.parse).catch(() => ({}));
    const keyOf = (target: string) => slashes(relative(config.root, target));
    const put = async (name: string, target: string, data: Uint8Array) => {
      const key = keyOf(target);
      const current = await readFile(target).catch(() => undefined);
      if (current && !current.equals(data) && !options.force && ours[key] !== sha(current)) return report.warn(`Kept existing ${name}. Use --force to overwrite it.`);
      ours[key] = sha(data);
      if (current?.equals(data)) return;
      await save(target, data);
      copied++;
    };
    const top = siteFiles(config);
    const isTop = (name: string) => top.has(name);
    for (const file of result.files.filter((f) => f.startsWith('public/') && !isTop(f.slice('public/'.length)))) {
      const name = file.slice('public/'.length);
      await put(name, join(dir, publicFolder(config), name), await readFile(join(result.dir, file)));
    }
    const made = new Map<string, string>();
    for (const file of result.files) {
      const name = file.replace(/^(public|root)\//, '');
      if (isTop(name)) made.set(name, toText(await readFile(join(result.dir, file))));
    }
    const existing = new Map<string, Uint8Array>();
    for (const name of await readdir(dir)) if (/^(sitemap[\w.-]*\.xml|robots\.txt)$/i.test(name)) existing.set(name, await readFile(join(dir, name)));
    const fitted = fitSiteFiles(made, existing, (name, data) => ours[keyOf(join(dir, name))] === sha(data) || Boolean(options.force && name === 'sitemap.xml'), config);
    fitted.notes.forEach((note) => report.warn(note));
    for (const [name, data] of fitted.files) await put(name, join(dir, name), data);
    await save(record, `${JSON.stringify(ours, null, 2)}\n`);
    for (const { file, html: text } of changed) await writeFile(join(dir, file), text!);
  }
  return { changed: changed.map((e) => e.file), copied, warnings: report.warnings };
}

/** Check the config and pages, plus the last build if there is one. Writes nothing. */
export async function validate(input: Config): Promise<{ errors: string[]; warnings: string[] }> {
  const report = new Report();
  const config = await scanned(input, report);
  const root = resolve(config.root, config.output, 'public');
  const errors = await check(config, report, (name) => readFile(join(root, name)).catch(() => undefined));
  return { errors, warnings: report.warnings };
}
