import { z } from 'zod';
import { resolveConfig } from '../../src/config/resolve.js';
import type { Config } from '../../src/config/schema.js';
import { generate, planInject, publicFolder, type HtmlFiles } from '../../src/core.js';
import { loadLogo } from '../../src/logo.js';
import { extractColors } from '../../src/palette/index.js';
import { BANNERS, cardPath } from '../../src/social/index.js';
import { platform } from '../../src/platform/index.js';
import { isSiteFile, ourCards } from '../../src/html/index.js';
import { decodeHtml, hash, MochaError, Report, toBytes, toText } from '../../src/util.js';
import type { Made } from '../../src/output.js';
import { cleanPath, decoded, files, ready } from './platform.js';
import { STALE } from './protocol.js';
import type { Draft, Files, Kind, Message, Preview, Reply, Requests } from './protocol.js';
import { unzip, zip } from './zip.js';

// The page's security policy blocks the code generation zod tries by default.
z.config({ jitless: true });

const post = (reply: Reply) => postMessage(reply);
const pause = () => new Promise((done) => setTimeout(done));
const hashes = new Map<string, string>();
let latest = 0;

/** Every picture drawn so far with the settings that went into it, shared by previews, the file list and downloads. */
const cache = new Map<string, { key: string; made: Made }>();

/** Everything that can change how a file looks, as text. Only files whose text changed are drawn again. */
function keysOf(config: Config): (name: string) => string {
  const { pages, social, site, logo, palette, colors, overrides, icons } = config;
  const base = [[...files.keys()].map((name) => [name, hashes.get(name)]), logo, palette, colors, overrides];
  const { banners: _, square: __, tagline, ...look } = social;
  const byCard = new Map(pages.map((page) => [cardPath(page), page]));
  for (const name of cache.keys()) if (name.startsWith('og/') && !byCard.has(name.replace(/-square\.png$/, '.png'))) cache.delete(name);
  const icon = JSON.stringify([base, icons]);
  const cover = JSON.stringify([base, look, site, tagline]);
  return (name) => {
    if (name.startsWith('og/')) return JSON.stringify([base, look, site, byCard.get(name) ?? byCard.get(name.replace(/-square\.png$/, '.png'))]);
    return name.startsWith('social/') ? cover : icon;
  };
}

/** Thrown when a newer request has made this one pointless. */
class Stale extends Error {
  override message = STALE;
}

let rested = 0;
function build(config: Config, report: Report, { only, stop }: { only?: (name: string) => boolean; stop?: () => boolean } = {}) {
  const keyOf = keysOf(config);
  return generate(config, report, {
    only,
    async keep(name, make) {
      const key = keyOf(name);
      const known = cache.get(name);
      if (known?.key === key) return known.made;
      const made = await make();
      cache.set(name, { key, made });
      return made;
    },
    // Messages only arrive between tasks, so make room for them now and then.
    async pause() {
      if (performance.now() - rested > 16) {
        await pause();
        rested = performance.now();
      }
      if (stop?.()) throw new Stale();
    },
  });
}

async function preview(id: number, draft: Draft): Promise<Preview | undefined> {
  await pause(); // Let newer requests arrive first.
  if (id !== latest) return undefined;
  const config = await resolveConfig(draft, '');
  const first = new Set(['favicon.svg', 'icon-192.png', 'icon-512-maskable.png', 'apple-touch-icon.png', 'social/avatar.png', ...config.pages.map(cardPath)]);
  const covers = new Set(Object.keys(BANNERS).map((name) => `social/${name}.png`));
  const colors = await extractColors(await loadLogo(config, new Report()));
  try {
    for (const done of [false, true]) {
      const report = new Report();
      const { files: made, palette } = await build(config, report, { only: (name) => first.has(name) || (done && covers.has(name)), stop: () => id !== latest });
      const reply: Preview = { files: Object.fromEntries([...made].filter(([name]) => name !== 'preview.html')), palette, warnings: report.warnings, colors, done };
      if (done) return reply;
      post({ id, partial: true, result: reply });
    }
  } catch (e) {
    if (!(e instanceof Stale)) throw e;
  }
  return undefined;
}

let site = new Map<string, Uint8Array>();

/** Drop folders wrapped around the whole site, as zip tools often add one. */
function siteRoot(names: string[]): string {
  const folders = names.filter((n) => /(^|\/)index\.html?$/i.test(n)).map((n) => n.slice(0, n.lastIndexOf('/') + 1));
  const top = folders.sort((a, b) => a.length - b.length)[0] ?? '';
  return names.every((n) => n.startsWith(top)) ? top : '';
}

function pagesOf(config: Config): { html: HtmlFiles; bad: string[] } {
  const html: HtmlFiles = new Map();
  const bad: string[] = [];
  for (const [name, data] of [...site].sort(([a], [b]) => (a < b ? -1 : 1))) {
    if (!/\.html?$/i.test(name) || !isSiteFile(name, cleanPath(config.output))) continue;
    const text = decodeHtml(data);
    if (text === undefined) bad.push(name);
    else html.set(name, text);
  }
  return { html, bad };
}

async function planSite(draft: Draft, replace: boolean) {
  const report = new Report();
  const config = await resolveConfig(draft, '');
  const { html, bad } = pagesOf(config);
  const plan = await planInject(config, html, { replace }, report);
  return { ...plan, html, bad, report, ours: ourCards(html.values()) };
}

/** Public files of a build, named as they will sit inside the site. */
async function siteAssets(config: Config, report: Report) {
  const { files: made } = await build(config, report);
  const folder = cleanPath(publicFolder(config));
  return [...made].filter(([n]) => n.startsWith('public/')).map(([n, data]): [string, Uint8Array] => [cleanPath(`${folder}/${n.slice(7)}`), data]);
}

const same = (a: Uint8Array, b: Uint8Array) => a.length === b.length && a.every((v, i) => v === b[i]);

const CONFIG = 'mocha-og.config.json';

const handlers: { [K in Kind]: (payload: Requests[K]['in'], id: number) => Promise<Requests[K]['out']> } = {
  async files({ files: next }) {
    files.clear();
    for (const [name, data] of Object.entries(next)) {
      const path = cleanPath(name);
      files.set(path, data);
      hashes.set(path, hash(data));
    }
  },
  preview: ({ config }, id) => preview(id, config),
  async all({ config }) {
    const report = new Report();
    const asked = latest;
    const result = await build(await resolveConfig(config, ''), report, { stop: () => latest !== asked });
    return { files: Object.fromEntries(result.files), warnings: report.warnings };
  },
  async pack({ config }) {
    return zip((await build(await resolveConfig(config, ''), new Report())).files);
  },
  async size({ data }) {
    const { width, height } = await platform().decode(data);
    return { width, height };
  },
  async loadSite({ files: upload }) {
    site = new Map();
    for (const { name, data } of upload) {
      if (/\.zip$/i.test(name)) for (const [n, d] of unzip(data)) site.set(n, d);
      else site.set(cleanPath(name).split('/').filter((p) => p !== '..').join('/'), data);
    }
    const root = siteRoot([...site.keys()]);
    if (root) site = new Map([...site].map(([n, d]) => [n.slice(root.length), d]));
    const pages = [...site.keys()].filter((n) => /\.html?$/i.test(n)).length;
    if (!pages) throw new MochaError('No HTML pages found in there.');
    return { pages, others: site.size - pages };
  },
  async planSite({ config, replace }) {
    const plan = await planSite(config, replace);
    const listed = new Set(plan.edits.map((e) => e.file));
    const assets = await siteAssets(plan.config, new Report());
    return {
      pages: [
        ...plan.edits.map((e) => ({ file: e.file, kept: e.kept, iconsOnly: e.iconsOnly, status: e.skipped ? ('skipped' as const) : e.html === undefined ? ('same' as const) : ('change' as const), reason: e.skipped })),
        ...plan.bad.map((file) => ({ file, kept: [], status: 'skipped' as const, reason: 'it is not saved as UTF-8' })),
        ...[...plan.html.keys()].filter((f) => !listed.has(f)).map((file) => ({ file, kept: [], status: 'skipped' as const, reason: 'it is a redirect or has no title' })),
      ],
      others: site.size - plan.html.size - plan.bad.length,
      clashes: assets.filter(([n, d]) => site.has(n) && !same(site.get(n)!, d) && !plan.ours(n)).map(([n]) => n),
      warnings: plan.report.warnings,
    };
  },
  async packSite({ config, replace, overwrite }) {
    const plan = await planSite(config, replace);
    const out = new Map(site);
    for (const [name, data] of await siteAssets(plan.config, new Report())) if (overwrite || !out.has(name) || plan.ours(name)) out.set(name, data);
    for (const { file, html } of plan.edits) if (html !== undefined) out.set(file, toBytes(html));
    return zip(out);
  },
  async exportProject({ config }) {
    return zip([[CONFIG, toBytes(`${JSON.stringify(config, null, 2)}\n`)], ...files]);
  },
  async importProject({ name, data }) {
    const entries = /\.json$/i.test(name) ? new Map([[CONFIG, data]]) : unzip(data);
    const at = [...entries.keys()].filter((n) => n === CONFIG || n.endsWith(`/${CONFIG}`)).sort((a, b) => a.length - b.length)[0];
    if (!at) throw new MochaError(`This zip has no ${CONFIG}. Use a project exported from here.`);
    let config: Draft;
    try {
      config = JSON.parse(toText(entries.get(at)!));
    } catch {
      throw new MochaError(`${CONFIG} is not valid JSON.`);
    }
    const root = at.slice(0, -CONFIG.length);
    const own: Files = {};
    for (const [n, d] of entries) if (n !== at && n.startsWith(root)) own[n.slice(root.length)] = d;
    const before = new Map(files);
    files.clear();
    for (const [n, d] of Object.entries(own)) files.set(n, d);
    try {
      const parsed = await resolveConfig(config, '');
      if (typeof config.pages === 'string') config.pages = parsed.pages;
    } finally {
      files.clear();
      for (const [n, d] of before) files.set(n, d);
    }
    return { config, files: own };
  },
};

let queue: Promise<unknown> = Promise.resolve();
onmessage = ({ data }: MessageEvent<Message>) => {
  if ('decoded' in data) return decoded(data as never);
  const { id, kind, payload } = data;
  if (kind === 'preview') latest = id;
  queue = queue.then(async () => {
    try {
      await ready;
      post({ id, result: await (handlers[kind] as (p: unknown, id: number) => Promise<unknown>)(payload, id) });
    } catch (e) {
      if (!(e instanceof MochaError || e instanceof Stale)) console.error(e);
      post({ id, error: (e as Error).message || String(e), broken: e instanceof WebAssembly.RuntimeError });
    }
  });
};
