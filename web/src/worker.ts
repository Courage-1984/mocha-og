import { z } from 'zod';
import { resolveConfig } from '../../src/config/resolve.js';
import type { Config } from '../../src/config/schema.js';
import { generate, planInject, publicFolder, type HtmlFiles } from '../../src/core.js';
import { loadLogo } from '../../src/logo.js';
import { extractColors } from '../../src/palette/index.js';
import { BANNERS, cardPath } from '../../src/social/index.js';
import { platform } from '../../src/platform/index.js';
import { auditFiles, type SiteAudit } from '../../src/audit/index.js';
import { fileToPath, isSiteFile, ourCards } from '../../src/html/index.js';
import { fitSiteFiles, looksOurs, siteFiles } from '../../src/meta/sitefiles.js';
import { decodeHtml, decodePath, hash, MochaError, Report, toBytes, toText } from '../../src/util.js';
import type { Made } from '../../src/output.js';
import { answered, cleanPath, files, ready } from './platform.js';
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
  const byCard = new Map(pages.flatMap((page) => ['', '-square'].map((suffix) => [cardPath(page, suffix), page])));
  for (const name of cache.keys()) if (name.startsWith('og/') && !byCard.has(name)) cache.delete(name);
  const icon = JSON.stringify([base, icons]);
  const cover = JSON.stringify([base, icons, look, site, tagline]);
  return (name) => {
    if (name.startsWith('og/')) return JSON.stringify([base, look, site, byCard.get(name)]);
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

async function preview(id: number, draft: Draft, page: number): Promise<Preview | undefined> {
  await pause(); // Let newer requests arrive first.
  if (id !== latest) return undefined;
  const config = await resolveConfig(draft, '');
  const keyOf = keysOf(config);
  const shown = config.pages[Math.min(page, config.pages.length - 1)];
  const covers = Object.keys(BANNERS).map((name) => `social/${name}.png`);
  const cards = config.pages.map((page) => cardPath(page));
  // What is on screen comes first, with everything that is still right from last time. Then the covers, then the cards of other pages.
  const wanted = new Set(['favicon.svg', 'icon-192.png', 'icon-512-maskable.png', 'apple-touch-icon.png', 'social/avatar.png', ...(shown ? [cardPath(shown)] : [])]);
  for (const name of [...covers, ...cards]) if (cache.get(name)?.key === keyOf(name)) wanted.add(name);
  const steps = [[], covers, cards].filter((names, i) => !i || names.some((name) => !wanted.has(name)));
  const colors = await extractColors(await loadLogo(config, new Report()));
  try {
    for (const names of steps) {
      names.forEach((name) => wanted.add(name));
      const done = names === steps.at(-1);
      const report = new Report();
      const { files: made, palette } = await build(config, report, { only: (name) => wanted.has(name), stop: () => id !== latest });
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

const OUTPUT = 'mocha-og-output';
function pagesOf(files: Map<string, Uint8Array>, output = OUTPUT): { html: HtmlFiles; bad: string[] } {
  const html: HtmlFiles = new Map();
  const bad: string[] = [];
  for (const [name, data] of [...files].sort(([a], [b]) => (a < b ? -1 : 1))) {
    if (!/\.html?$/i.test(name) || !isSiteFile(name, cleanPath(output))) continue;
    const text = decodeHtml(data);
    if (text === undefined) bad.push(name);
    else html.set(name, text);
  }
  return { html, bad };
}

/** Work out the site with our tags and files in it. Files the site already has are kept unless told otherwise. */
async function fixSite(draft: Draft, replace: boolean, overwrite: boolean) {
  const config = await resolveConfig(draft, '');
  const { html, bad } = pagesOf(site, config.output);
  const report = new Report();
  const plan = await planInject(config, html, { replace }, report);
  const { files: made } = await build(plan.config, new Report());
  const folder = cleanPath(publicFolder(config));
  const ours = ourCards(html.values());
  const out = new Map(site);
  const clashes: string[] = [];
  const top = siteFiles(plan.config);
  const forTop = new Map<string, string>();
  for (const [path, data] of made) if (top.has(path.replace(/^(public|root)\//, ''))) forTop.set(path.replace(/^(public|root)\//, ''), toText(data));
  const fitted = fitSiteFiles(forTop, site, (name, data) => looksOurs(name, data) || (overwrite && name === 'sitemap.xml'), config);
  const files = [
    ...[...made].filter(([path]) => path.startsWith('public/') && !top.has(path.slice(7))).map(([path, data]) => [cleanPath(`${folder}/${path.slice(7)}`), data] as const),
    ...fitted.files,
  ];
  for (const [name, data] of files) {
    const old = site.get(name);
    if (old && !same(old, data) && !ours(name) && !looksOurs(name, old)) {
      clashes.push(name);
      if (!overwrite) continue;
    }
    out.set(name, data);
  }
  for (const { file, html: text } of plan.edits) if (text !== undefined) out.set(file, toBytes(text));
  return { config, out, html, bad, clashes, edits: plan.edits, notes: fitted.notes };
}

/** The site before and after, kept for showing pictures from it. */
const looked: { before?: SiteAudit; after?: SiteAudit; files?: Map<string, Uint8Array> } = {};
const audit = (files: Map<string, Uint8Array>, address?: string) => auditFiles(pagesOf(files).html, async (path) => files.get(path), address);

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
  preview: ({ config, page }, id) => preview(id, config, page),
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
    const pages = [...site.keys()].filter((n) => /\.html?$/i.test(n) && isSiteFile(n, OUTPUT)).length;
    if (!pages) throw new MochaError('No HTML pages found in there.');
    return { pages, others: site.size - pages };
  },
  async auditSite({ config, replace }) {
    // After a crash the engine starts empty.
    if (!site.size) throw new MochaError('Add your pages again.');
    looked.before = await audit(site);
    looked.after = looked.files = undefined;
    if (!config) return { before: looked.before };
    const fixed = await fixSite(config, replace, false);
    looked.files = fixed.out;
    looked.after = await audit(fixed.out, fixed.config.site.url);
    const listed = new Set(fixed.edits.map((e) => e.file));
    return {
      before: looked.before,
      after: looked.after,
      plan: {
        pages: [
          ...fixed.edits.map((e) => ({ file: e.file, kept: e.kept, iconsOnly: e.iconsOnly, status: e.skipped ? ('skipped' as const) : e.html === undefined ? ('same' as const) : ('change' as const), reason: e.skipped })),
          ...fixed.bad.map((file) => ({ file, kept: [], status: 'skipped' as const, reason: 'it is not saved as UTF-8' })),
          ...[...fixed.html.keys()].filter((f) => !listed.has(f)).map((file) => ({ file, kept: [], status: 'skipped' as const, reason: 'it is a redirect or has no title' })),
        ],
        clashes: fixed.clashes,
        notes: fixed.notes,
      },
    };
  },
  async sitePictures({ name, after }) {
    const files = after ? looked.files : site;
    const page = (after ? looked.after : looked.before)?.pages.find((p) => p.name === name);
    const found = (address?: string) => {
      if (!address || !page || !files) return undefined;
      // The part of the address after the site's folder is the name of the file.
      const path = decodePath(new URL(address).pathname);
      const folder = new URL(page.url).pathname.slice(0, new URL(page.url).pathname.length - encodeURI(fileToPath(name).slice(1)).length);
      const file = new URL(address).origin === new URL(page.url).origin && path.startsWith(folder) ? path.slice(folder.length) : '';
      const data = files.get(file);
      return data && { name: file, data };
    };
    return { image: found(page?.facts.image), icon: found(page?.facts.icon) };
  },
  async packSite({ config, replace, overwrite }) {
    return zip((await fixSite(config, replace, overwrite)).out);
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
ready().catch(() => undefined);
onmessage = ({ data }: MessageEvent<Message>) => {
  if ('answer' in data) return answered(data as never);
  const { id, kind, payload } = data;
  if (kind === 'preview') latest = id;
  queue = queue.then(async () => {
    try {
      // The project's files have to arrive in any case, as they are sent only once.
      if (kind !== 'files') await ready();
      post({ id, result: await (handlers[kind] as (p: unknown, id: number) => Promise<unknown>)(payload, id) });
    } catch (e) {
      if (!(e instanceof MochaError || e instanceof Stale)) console.error(e);
      post({ id, error: (e as Error).message, broken: e instanceof WebAssembly.RuntimeError });
    }
  });
};
