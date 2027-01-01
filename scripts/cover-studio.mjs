// Which studio code do the tests run? Builds a counting version of the studio, tests it and prints what was never reached.
// usage: node scripts/cover-studio.mjs [browser,browser]   (default: chromium)
import { spawn } from 'node:child_process';
import { readdir, readFile, rm } from 'node:fs/promises';
import { relative } from 'node:path';
import coverage from 'istanbul-lib-coverage';

const folder = 'node_modules/.cache/coverage/studio';
const env = { ...process.env, COVERAGE: '1' };
const run = (args, extra = {}) => new Promise((done) => spawn(process.execPath, args, { stdio: 'inherit', env: { ...env, ...extra } }).on('exit', done));
const vitest = 'node_modules/vitest/vitest.mjs';

await rm(folder, { recursive: true, force: true });
if ((await Promise.all([run(['node_modules/typescript/bin/tsc', '-p', 'tsconfig.build.json']), run(['node_modules/vite/bin/vite.js', 'build', 'web', '--logLevel', 'error'])])).some(Boolean)) process.exit(1);
if (await run(['dist/cli/index.js', 'inject', 'web/.cover', '-c', 'web/mocha-og.config.json'])) process.exit(1);
const browsers = (process.argv[2] ?? 'chromium').split(',');
const codes = await Promise.all(browsers.map((browser) => run([vitest, 'run', '-c', 'vitest.web.config.ts', '--maxWorkers', '8', '--reporter', 'dot'], { BROWSERS: browser })));

const map = coverage.createCoverageMap({});
for (const name of await readdir(folder)) map.merge(JSON.parse(await readFile(`${folder}/${name}`, 'utf8')));
const total = coverage.createCoverageSummary();
for (const path of map.files().sort()) {
  const file = map.fileCoverageFor(path);
  total.merge(file.toSummary());
  const source = (await readFile(path, 'utf8')).split('\n');
  const text = ({ start, end }) => (source[start.line - 1] ?? '').slice(start.column, end.line === start.line && Number.isFinite(end.column) ? end.column : undefined).trim().slice(0, 110);
  const missed = [];
  for (const [id, n] of Object.entries(file.f)) if (!n) missed.push([file.fnMap[id].loc.start.line, `function ${text(file.fnMap[id].loc)}`]);
  for (const [id, counts] of Object.entries(file.b)) counts.forEach((n, i) => !n && missed.push([file.branchMap[id].loc.start.line, `branch ${i + 1} of ${text(file.branchMap[id].loc)}`]));
  for (const [id, n] of Object.entries(file.s)) if (!n) missed.push([file.statementMap[id].start.line, `line ${text(file.statementMap[id])}`]);
  if (missed.length) console.log(`\n${relative('', path)}\n${missed.sort(([a], [b]) => a - b).map(([line, what]) => `  ${line}: ${what}`).join('\n')}`);
}
console.log('\nStudio:', ['lines', 'branches', 'functions'].map((kind) => `${kind} ${total[kind].pct}% (${total[kind].covered}/${total[kind].total})`).join(', '));
if (codes.some(Boolean)) process.exitCode = 1;
