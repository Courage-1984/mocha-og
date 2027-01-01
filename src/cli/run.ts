import { existsSync } from 'node:fs';
import { readFile, writeFile } from 'node:fs/promises';
import { relative, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { build, inject, validate } from '../build.js';
import { CONFIG_NAMES, loadConfig } from '../config/load.js';
import { checkAddress, checkFolder, describeAudit } from './check.js';
import '../platform/node.js';
import { extractColors, parsePalette } from '../palette/index.js';
import { parseSvg } from '../svg.js';
import { MochaError } from '../util.js';

const HELP = `mocha-og: favicons, logos, social cards, meta tags and colour tokens from one SVG

Usage: mocha-og <command> [options]

  init               Create mocha-og.config.ts here
  build              Generate everything into the output folder
  inject [dir]       Add head tags and assets to built HTML (default: config.scan)
  check <site>       Check how a folder or a live address looks when shared, and what is wrong
  validate           Check the config, pages and last build
  palette <source>   Print the colours in an SVG, token JSON or Coolors URL

Options:
  -c, --config <file>   Config file to use
      --scan <dir>      build, validate: also find pages in this HTML folder
      --dry-run         inject: list changes without writing
      --replace         inject: replace existing tags instead of keeping them
      --force           inject: overwrite existing asset files
      --all             check: with an address, also check the pages in its sitemap
      --max <n>         check: stop after this many pages (default 50)
      --json            check: print the result as JSON
  -h, --help            Show this help
  -v, --version         Show the version
`;

const CONFIG = `import { defineConfig } from 'mocha-og';

export default defineConfig({
  site: {
    name: 'My Site',
    url: 'https://example.com',
    description: 'One sentence about the site.',
  },
  logo: './logo.svg',
  // Colours come from the logo unless set here.
  // colors: { theme: '#0ea5e9', background: '#ffffff' },
  icons: { preset: 'lean' }, // or 'full' for legacy Apple and Windows sizes
  // Replace any generated file with a hand-made one:
  // overrides: { 'favicon-16x16.png': './icons/16.svg' },
  pages: [
    { path: '/', title: 'My Site', description: 'One sentence about the site.' },
    // { path: '/blog/hello', type: 'article', title: 'Hello', description: '...', author: 'Sam', datePublished: '2026-01-31' },
  ],
});
`;

async function main(args: string[]) {
  const { values, positionals } = parseArgs({
    args,
    allowPositionals: true,
    options: {
      config: { type: 'string', short: 'c' },
      scan: { type: 'string' },
      'dry-run': { type: 'boolean' },
      replace: { type: 'boolean' },
      force: { type: 'boolean' },
      all: { type: 'boolean' },
      max: { type: 'string' },
      json: { type: 'boolean' },
      help: { type: 'boolean', short: 'h' },
      version: { type: 'boolean', short: 'v' },
    },
  });
  const [command, target] = positionals;
  /** Print a warning shared by many pages once. */
  const warn = (list: string[]) => {
    const groups = new Map<string, string[]>();
    for (const w of list) {
      const [, where, message] = /^(\/\S*|\S+\.html?): (.*)$/s.exec(w) ?? [undefined, '', w];
      groups.set(message!, [...(groups.get(message!) ?? []), ...(where ? [where] : [])]);
    }
    for (const [message, where] of groups) {
      const more = where.length > 3 ? ` and ${where.length - 3} more` : '';
      console.warn(`warning: ${where.length ? `${where.slice(0, 3).join(', ')}${more}: ` : ''}${message}`);
    }
  };
  const load = async () => {
    const config = await loadConfig(values.config);
    return values.scan ? { ...config, scan: resolve(values.scan) } : config;
  };

  if (values.version) {
    console.log(JSON.parse(await readFile(new URL('../../package.json', import.meta.url), 'utf8')).version);
  } else if (values.help || !command) {
    console.log(HELP);
  } else if (command === 'init') {
    const existing = CONFIG_NAMES.find((n) => existsSync(n));
    if (existing) throw new MochaError(`${existing} already exists.`);
    await writeFile('mocha-og.config.ts', CONFIG, { flag: 'wx' });
    console.log('Created mocha-og.config.ts. Set your site and logo, then run "mocha-og build".');
  } else if (command === 'build') {
    const result = await build(await load());
    warn(result.warnings);
    const dir = relative('', result.dir) || '.';
    console.log(`Wrote ${result.files.length} files to ${dir}. Open ${dir}/preview.html to check them.`);
  } else if (command === 'inject') {
    const config = await load();
    const dir = target ? resolve(target) : config.scan && resolve(config.root, config.scan);
    if (!dir) throw new MochaError('Which folder? Run "mocha-og inject dist" or set scan in the config.');
    const result = await inject(config, dir, { dryRun: values['dry-run'], replace: values.replace, force: values.force });
    warn(result.warnings);
    result.changed.forEach((f) => console.log(`${values['dry-run'] ? 'would change' : 'changed'} ${f}`));
    console.log(values['dry-run'] ? `${result.changed.length} pages would change. Nothing was written.` : `Changed ${result.changed.length} pages and copied ${result.copied} files.`);
  } else if (command === 'check') {
    if (!target) throw new MochaError('Check what? Give a folder or an address, such as "mocha-og check https://example.com".');
    const max = values.max === undefined ? 50 : Number(values.max);
    if (!Number.isInteger(max) || max < 1) throw new MochaError('--max must be a whole number, 1 or more.');
    const audit = /^https?:\/\//i.test(target) ? await checkAddress(target, { all: values.all, max }) : await checkFolder(resolve(target), values.config);
    console.log(values.json ? JSON.stringify(audit, null, 2) : describeAudit(audit));
    if ([...audit.pages.flatMap((p) => p.findings), ...audit.findings].some((f) => f.level === 'error')) process.exitCode = 1;
  } else if (command === 'validate') {
    const { errors, warnings } = await validate(await load());
    warn(warnings);
    errors.forEach((e) => console.error(`error: ${e}`));
    console.log(`${errors.length} errors, ${warnings.length} warnings.`);
    if (errors.length) process.exitCode = 1;
  } else if (command === 'palette') {
    if (!target) throw new MochaError('Give an SVG, a JSON file or a Coolors URL.');
    const source = /^https?:\/\//.test(target) ? target : await readFile(target, 'utf8').catch(() => { throw new MochaError(`Not found: ${target}`); });
    if (target.toLowerCase().endsWith('.svg')) {
      for (const { hex, share } of await extractColors({ source, color: parseSvg(source) })) console.log(`${hex}  ${(share * 100).toFixed(1)}%`);
    } else {
      for (const { hex, name } of parsePalette(source)) console.log(`${hex}  ${name}`);
    }
  } else {
    throw new MochaError(`Unknown command "${command}". Run "mocha-og --help".`);
  }
}

/** Run one command. Problems are printed, and a failure sets the exit code. */
export const run = (args: string[]) =>
  main(args).catch((e: unknown) => {
    const known = e instanceof MochaError || (e as { code?: string })?.code?.startsWith('ERR_PARSE_ARGS');
    console.error(known ? `error: ${(e as Error).message}` : e);
    process.exitCode = 1;
  });
