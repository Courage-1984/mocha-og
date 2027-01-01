import { execFile } from 'node:child_process';
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { promisify } from 'node:util';
import { afterAll, beforeAll, expect, it } from 'vitest';

const exec = promisify(execFile);
/** The package as npm would install it, in a place where it finds its dependencies. */
const installed = resolve('node_modules/.cache/mocha-og-test');
let dir: string;
beforeAll(async () => {
  await rm(installed, { recursive: true, force: true });
  await mkdir(installed, { recursive: true });
  const { files } = JSON.parse(await readFile('package.json', 'utf8')) as { files: string[] };
  await Promise.all([
    exec(process.execPath, ['node_modules/typescript/bin/tsc', '-p', 'tsconfig.build.json', '--outDir', join(installed, 'dist')]),
    ...['package.json', ...files.filter((f) => f !== 'dist')].map((f) => cp(f, join(installed, f), { recursive: true })),
    mkdtemp(join(tmpdir(), 'mocha-og-')).then((made) => (dir = made)),
  ]);
  await writeFile(join(dir, 'logo.svg'), '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><circle cx="5" cy="5" r="4" fill="#0066cc"/></svg>');
});
afterAll(() => rm(dir, { recursive: true, force: true }));

const start = (...args: string[]) => exec(process.execPath, [join(installed, 'dist/cli/index.js'), ...args], { cwd: dir });

it('works as an installed program, from a new config to a finished site', async () => {
  expect((await start('init')).stdout).toContain('Created mocha-og.config.ts');
  // The new config imports "mocha-og" and is TypeScript, so this also shows that both work.
  expect((await start('validate')).stdout).toContain('0 errors');
  expect((await start('build')).stdout).toMatch(/Wrote \d+ files/);
  await mkdir(join(dir, 'dist'));
  await writeFile(join(dir, 'dist/index.html'), '<!doctype html><html lang="en"><head><title>My Site</title></head><body></body></html>');
  expect((await start('inject', 'dist')).stdout).toContain('changed index.html');
  expect((await start('check', 'dist')).stdout).toContain('0 errors');
  await expect(start('bake')).rejects.toMatchObject({ code: 1, stderr: expect.stringContaining('Unknown command') });
});

it('gives other programs what the README promises', async () => {
  const script = `import * as m from ${JSON.stringify(new URL(`file:///${join(installed, 'dist/index.js').replaceAll('\\', '/')}`).href)}; console.log(Object.keys(m).sort().join(' '))`;
  const { stdout } = await exec(process.execPath, ['--input-type=module', '-e', script]);
  expect(stdout.trim()).toBe('MochaError build defineConfig extractColors h img inject loadConfig parsePalette resolveConfig validate');
});
