import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { run } from '../src/cli/run.js';

const home = process.cwd();
const LOGO = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><circle cx="5" cy="5" r="4" fill="#0066cc"/></svg>';
const page = (head: string) => `<!doctype html><html lang="en"><head>${head}</head><body></body></html>`;
const small = { social: { banners: false, square: false } };
const site = { name: 'Site', url: 'https://a.example', description: 'D' };
let dir: string;
/** Every command and option that a test has used. */
const used = new Set<string>();

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'mocha-og-'));
  await writeFile(join(dir, 'logo.svg'), LOGO);
  process.chdir(dir);
});
afterEach(async () => {
  process.chdir(home);
  process.exitCode = undefined;
  await rm(dir, { recursive: true, force: true });
});

async function cli(...args: string[]) {
  args.forEach((arg, i) => (arg.startsWith('-') || i === 0) && used.add(arg));
  const out: string[] = [];
  const err: unknown[] = [];
  const spies = [vi.spyOn(console, 'log').mockImplementation((t) => void out.push(t)), vi.spyOn(console, 'warn').mockImplementation((t) => void err.push(t)), vi.spyOn(console, 'error').mockImplementation((t) => void err.push(t))];
  process.exitCode = undefined;
  await run(args);
  spies.forEach((spy) => spy.mockRestore());
  return { out: out.join('\n'), err: err.map(String).join('\n'), code: process.exitCode ?? 0 };
}
const config = (extra: object = {}, name = 'mocha-og.config.json') => writeFile(join(dir, name), JSON.stringify({ site, logo: 'logo.svg', pages: [{ path: '/', title: 'Home', description: 'D' }], ...small, ...extra }));
const html = async (files: Record<string, string>) => {
  await mkdir(join(dir, 'dist'), { recursive: true });
  for (const [name, text] of Object.entries(files)) await writeFile(join(dir, 'dist', name), text);
};

describe('the command line tool', () => {
  it('explains itself and knows its version', async () => {
    const { version } = JSON.parse(await readFile(join(home, 'package.json'), 'utf8'));
    for (const args of [[], ['--help'], ['-h']]) expect((await cli(...args)).out).toContain('Usage: mocha-og <command>');
    for (const arg of ['--version', '-v']) expect((await cli(arg)).out).toBe(version);
  });

  it('makes a config, and never replaces one', async () => {
    expect(await cli('init')).toMatchObject({ code: 0, out: expect.stringContaining('Created mocha-og.config.ts') });
    expect(await cli('init')).toMatchObject({ code: 1, err: 'error: mocha-og.config.ts already exists.' });
  });

  it('builds, also with pages found in a folder, and says where to look', async () => {
    await config({}, 'other.json');
    expect(await cli('build')).toMatchObject({ code: 1, err: expect.stringContaining('Run "mocha-og init" first') });
    expect(await cli('build', '-c', 'missing.json')).toMatchObject({ code: 1, err: expect.stringContaining('Config not found') });
    const plain = await cli('build', '--config', 'other.json');
    expect(plain).toMatchObject({ code: 0, err: '' });
    expect(plain.out).toMatch(/^Wrote \d+ files to mocha-og-output\. Open mocha-og-output\/preview\.html/);
    await html({ 'about.html': page('<title>About</title><meta name="description" content="A">') });
    const more = await cli('build', '-c', 'other.json', '--scan', 'dist');
    expect(Number(/\d+/.exec(more.out)![0])).toBe(Number(/\d+/.exec(plain.out)![0]) + 2);
    await config({ output: '.' }, 'here.json');
    expect((await cli('build', '-c', 'here.json')).out).toContain('files to .. Open ./preview.html');
  });

  it('puts tags into pages, and keeps, replaces or overwrites only when told to', async () => {
    await config();
    expect(await cli('inject')).toMatchObject({ code: 1, err: expect.stringContaining('Which folder?') });
    await html({ 'readme.txt': 'no pages here' });
    expect(await cli('inject', 'dist')).toMatchObject({ code: 1, err: expect.stringContaining('No pages to change in') });
    await html({ 'index.html': page('<title>Home</title><meta property="og:title" content="Old">'), 'favicon.svg': 'mine' });
    const before = await readFile(join(dir, 'dist/index.html'), 'utf8');
    expect(await cli('inject', 'dist', '--dry-run')).toMatchObject({ code: 0, out: 'would change index.html\n1 pages would change. Nothing was written.', err: expect.stringContaining('Use --replace to swap them') });
    expect(await readFile(join(dir, 'dist/index.html'), 'utf8')).toBe(before);
    expect(await cli('inject', 'dist')).toMatchObject({ out: expect.stringMatching(/^changed index\.html\nChanged 1 pages and copied \d+ files\.$/), err: expect.stringContaining('Kept existing favicon.svg. Use --force') });
    expect(await readFile(join(dir, 'dist/favicon.svg'), 'utf8')).toBe('mine');
    await cli('inject', 'dist', '--replace', '--force');
    expect(await readFile(join(dir, 'dist/index.html'), 'utf8')).toContain('og:title" content="Home"');
    expect(await readFile(join(dir, 'dist/favicon.svg'), 'utf8')).toContain('<svg');
    await config({ scan: './dist' });
    expect((await cli('inject')).out).toBe('Changed 0 pages and copied 0 files.');
  });

  it('prints a warning that many pages share once', async () => {
    await config({ pages: [] });
    await html(Object.fromEntries(['a', 'b', 'c', 'd', 'e'].map((n) => [`${n}.html`, page(`<title>${n}</title><meta name="robots" content="index"><meta property="og:title" content="x">`)])));
    const { err } = await cli('inject', 'dist', '--dry-run');
    expect(err.match(/kept existing/g)).toHaveLength(1);
    expect(err).toMatch(/warning: a\.html, b\.html, c\.html and 2 more: kept existing/);
  });

  it('says which pages it skipped or could not find, and that structured data stays', async () => {
    await config({ pages: [{ path: '/', title: 'Home', description: 'D' }, { path: '/gone', title: 'Gone', description: 'D' }, { path: '/part', title: 'Part', description: 'D' }] });
    await html({ 'index.html': page('<title>Home</title><script type="application/ld+json">{}</script>'), 'part.html': 'only a part of a page' });
    const kept = await cli('inject', 'dist', '--dry-run');
    expect(kept.err).toContain('/gone is in the config but has no HTML file in');
    expect(kept.err).toContain('part.html: skipped, not a full HTML page, no head.');
    expect(kept.err).toContain('kept existing jsonld. Use --replace to swap them (JSON-LD is always kept).');
    expect((await cli('inject', 'dist', '--dry-run', '--replace')).err).toMatch(/kept existing jsonld\.(\n|$)/);
  });

  it('checks the config and the last build', async () => {
    await config();
    expect(await cli('validate')).toEqual({ code: 0, out: '0 errors, 1 warnings.', err: 'warning: Nothing built yet, so only the config was checked.' });
    await cli('build');
    expect(await cli('validate')).toEqual({ code: 0, out: '0 errors, 0 warnings.', err: '' });
    const made = (name: string) => join(dir, 'mocha-og-output/public', name);
    await writeFile(made('icon-192.png'), await readFile(made('icon-512.png')));
    await writeFile(made('og/index.png'), 'broken');
    await rm(made('favicon.svg'));
    const { code, err } = await cli('validate');
    expect(code).toBe(1);
    expect(err).toContain('error: /icon-192.png should be 192x192 but is 512x512');
    expect(err).toContain('error: /og/index.png is damaged, or not a picture');
    expect(err).toContain('refers to missing file /favicon.svg');
  });

  it('prints the colours of a logo, a token file or a link', async () => {
    expect((await cli('palette', 'logo.svg')).out).toBe('#0066cc  100.0%');
    await writeFile(join(dir, 'tokens.json'), JSON.stringify({ brand: { $type: 'color', $value: '#123456' } }));
    expect((await cli('palette', 'tokens.json')).out).toContain('#123456  brand');
    expect((await cli('palette', 'https://coolors.co/264653-2a9d8f')).out.split('\n')).toHaveLength(2);
    expect(await cli('palette', 'nothing.svg')).toMatchObject({ code: 1, err: 'error: Not found: nothing.svg' });
    expect(await cli('palette')).toMatchObject({ code: 1, err: expect.stringContaining('Give an SVG') });
  });

  it('is clear about what it does not understand, and shows the details of a crash', async () => {
    expect(await cli('bake')).toMatchObject({ code: 1, err: expect.stringContaining('Unknown command "bake"') });
    expect(await cli('build', '--fast')).toMatchObject({ code: 1, err: expect.stringContaining('--fast') });
    await writeFile(join(dir, 'broken.json'), '{');
    expect(await cli('build', '-c', 'broken.json')).toMatchObject({ code: 1, err: expect.stringContaining('Cannot read') });
    await writeFile(join(dir, 'crash.mjs'), 'throw new TypeError("boom");');
    expect(await cli('build', '-c', 'crash.mjs')).toMatchObject({ code: 1, err: expect.stringContaining('TypeError: boom') });
    await writeFile(join(dir, 'odd.mjs'), 'throw null;');
    expect((await cli('build', '-c', 'odd.mjs')).code).toBe(1);
  });
});

describe('check', () => {
  let address: string;
  const server = createServer((request, response) => {
    const at = request.url!;
    if (at === '/sitemap.xml') return response.end(`<urlset>${['/', '/two', '/three', '/gone'].map((p) => `<url><loc>${address}${p}</loc></url>`).join('')}</urlset>`);
    if (at === '/gone' || at === '/robots.txt' || /\.(svg|png|ico)$/.test(at)) return response.writeHead(404).end();
    response.setHeader('content-type', 'text/html').end(page(`<title>Page ${at}</title>`));
  });
  beforeAll(() => new Promise<void>((done) => server.listen(0, '127.0.0.1', () => { address = `http://127.0.0.1:${(server.address() as { port: number }).port}`; done(); })));
  afterAll(() => new Promise<unknown>((done) => server.close(done)));

  it('reads a folder, as text or JSON, and fails when something is broken', async () => {
    expect(await cli('check')).toMatchObject({ code: 1, err: expect.stringContaining('Check what?') });
    await html({ 'index.html': page('<title>Home</title><link rel="icon" href="/gone.png">') });
    const text = await cli('check', 'dist');
    expect(text.code).toBe(1);
    expect(text.out).toMatch(/error: [\s\S]*Checked 1 page: [1-9]\d* errors?/);
    expect(JSON.parse((await cli('check', 'dist', '--json')).out).pages[0].facts.title).toBe('Home');
    await config();
    await cli('inject', 'dist', '--replace');
    expect((await cli('check', 'dist')).code).toBe(0);
  });

  it('reads an address, or the pages in its sitemap up to a limit', async () => {
    for (const max of ['0', 'many', '1.5']) expect((await cli('check', 'dist', '--max', max)).err).toContain('--max must be a whole number');
    expect(JSON.parse((await cli('check', address, '--json')).out).pages).toHaveLength(1);
    const all = JSON.parse((await cli('check', `${address}/`, '--all', '--json')).out);
    expect(all.pages).toHaveLength(3);
    expect(JSON.stringify(all.findings)).toContain('/gone answers with error 404');
    const two = JSON.parse((await cli('check', `${address}/`, '--all', '--max', '2', '--json')).out);
    expect(two.pages).toHaveLength(2);
    expect(two.findings.map((f: { message: string }) => f.message)).toContain('Only the first 2 pages were checked.');
    expect(JSON.stringify(all.findings)).not.toContain('Only the first');
  });
});

describe('this file', () => {
  // Keep this last. It fails when a command or an option is added without a test.
  it('has a test for every command and option', async () => {
    const help = (await cli('--help')).out;
    const commands = [...help.matchAll(/^ {2}([a-z]+) /gm)].map((m) => m[1]!);
    const options = [...help.matchAll(/--[a-z-]+/g)].map((m) => m[0]);
    expect(commands.length).toBeGreaterThan(5);
    expect([...new Set([...commands, ...options])].filter((word) => !used.has(word))).toEqual([]);
  });
});
