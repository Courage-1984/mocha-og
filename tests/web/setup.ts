import { randomUUID } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { chromium, firefox, webkit, type Browser, type BrowserContext, type Page } from 'playwright';
import sharp from 'sharp';
import { preview, type PreviewServer } from 'vite';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect } from 'vitest';

const engines = { chromium, firefox, webkit };
type Engine = keyof typeof engines;
const names = (process.env.BROWSERS ?? 'chromium').split(',') as Engine[];

export let page: Page;

export const LOGO = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><circle cx="50" cy="50" r="40" fill="#0b6e4f"/></svg>');
export const square = (size: number) => sharp({ create: { width: size, height: size, channels: 4, background: '#ff0000' } }).png().toBuffer();
export const file = (name: string, buffer: Buffer | Uint8Array | string) => ({ name, mimeType: 'application/octet-stream', buffer: Buffer.from(buffer as Buffer) });
export const menu = () => page.locator('.menu > summary').click();
export async function addLogo() {
  await page.getByLabel('Add your logo').setInputFiles(file('mark.svg', LOGO));
  await page.getByAltText('Share image for Home').waitFor();
}
export async function save(button: string) {
  const [download] = await Promise.all([page.waitForEvent('download', { timeout: 60_000 }), page.getByRole('button', { name: button }).click()]);
  return new Uint8Array(await readFile((await download.path())!));
}

/** With COVERAGE set, keep the counts of this test for scripts/cover-studio.mjs. */
async function keepCounts(context: BrowserContext) {
  const found = await Promise.all(context.pages().flatMap((p) => [
    p.evaluate(() => [(globalThis as never as { __coverage__?: unknown }).__coverage__, ...Object.keys(sessionStorage).filter((k) => k.startsWith('counts')).map((k) => JSON.parse(sessionStorage.getItem(k)!))]).catch(() => []),
    ...p.workers().map((w) => w.evaluate(() => [(globalThis as never as { __coverage__?: unknown }).__coverage__]).catch(() => [])),
  ]));
  await mkdir('node_modules/.cache/coverage/studio', { recursive: true });
  await Promise.all(found.flat().filter(Boolean).map((data) => writeFile(`node_modules/.cache/coverage/studio/${randomUUID()}.json`, JSON.stringify(data))));
}

let allowed: RegExp[] = [];
/** Expect an error that a test causes itself. */
export const allow = (message: RegExp) => void allowed.push(message);

/** Run tests on a fresh page of the built studio in each browser. Errors and outside requests fail the test. */
export function studio(run: () => void) {
  describe.each(names)('in %s', (name) => {
    let server: PreviewServer;
    let browser: Browser;
    let context: BrowserContext;
    let problems: string[];
    beforeAll(async () => {
      server = await preview({ root: 'web', configFile: 'web/vite.config.ts', preview: { port: 0 }, logLevel: 'error' });
      browser = await engines[name].launch();
    });
    afterAll(async () => {
      await browser.close();
      await server.close();
    });
    beforeEach(async () => {
      const url = server.resolvedUrls!.local[0]!;
      context = await browser.newContext({ viewport: { width: 1300, height: 900 }, acceptDownloads: true });
      page = await context.newPage();
      page.setDefaultTimeout(20_000);
      // A reload starts the counts again, so the old ones are put aside first.
      if (process.env.COVERAGE) await context.addInitScript(() => addEventListener('pagehide', () => sessionStorage.setItem(`counts${Date.now()}`, JSON.stringify((globalThis as never as { __coverage__?: unknown }).__coverage__ ?? null))));
      problems = [];
      allowed = [];
      // In Firefox, Playwright reports an error of its own when a page reloads while its worker is loading.
      page.on('console', (m) => m.type() === 'error' && !m.text().includes('chrome://juggler/') && problems.push(m.text()));
      page.on('pageerror', (e) => problems.push(e.message));
      page.on('request', (r) => { if (!r.url().startsWith(new URL(url).origin) && !/^(blob|data):/.test(r.url())) problems.push(`outside request: ${r.url()}`); });
      await page.goto(url);
    });
    afterEach(async () => {
      if (process.env.COVERAGE) await keepCounts(context);
      await context.close();
      expect(problems.filter((p) => !allowed.some((a) => a.test(p)))).toEqual([]);
    });
    run();
  });
}
