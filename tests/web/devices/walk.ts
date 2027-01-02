import { strFromU8, unzipSync } from 'fflate';
import { devices, type BrowserContextOptions, type Locator } from 'playwright';
import { expect, it } from 'vitest';
import { LOGO, file, openIn, page, studio } from '../setup.js';
import { looksRight } from './layout.js';

const known = (name: string): BrowserContextOptions => {
  const { userAgent: _, defaultBrowserType: __, ...rest } = devices[name]!;
  return rest;
};
const window = (width: number, height: number, deviceScaleFactor = 1): BrowserContextOptions => ({ viewport: { width, height }, deviceScaleFactor });

/** Phones, folding phones, tablets and computers, from the smallest to the largest still in use. */
const SCREENS: [name: string, options: BrowserContextOptions][] = [
  ...['iPhone SE', 'iPhone SE (3rd gen)', 'iPhone 13 Mini', 'iPhone 17', 'iPhone 17 landscape', 'iPhone 17 Pro Max', 'Pixel 7', 'Pixel 10 Pro XL', 'Galaxy S24', 'Galaxy S24 landscape', 'Galaxy A55',
    'Galaxy Z Flip 7', 'Galaxy Z Fold 7 Cover', 'Galaxy Z Fold 7', 'iPad Mini', 'iPad Mini landscape', 'iPad Pro 11', 'iPad Pro 11 landscape', 'Galaxy Tab S9'].map((name): [string, BrowserContextOptions] => [name, known(name)]),
  ['a small laptop', window(1280, 720)], ['a laptop at 200%', window(640, 400, 2)], ['a laptop at 125%', window(1229, 691, 1.25)], ['a desktop', window(1920, 1080)], ['a 4K screen', window(3840, 2160)], ['an ultrawide screen', window(3440, 1440)], ['a screen on its side', window(1080, 1920)],
];

/** The whole studio, the way someone with this screen would go through it. */
async function walk(name: string, options: BrowserContextOptions, dark: boolean) {
  await openIn({ ...options, colorScheme: dark ? 'dark' : 'light', locale: 'de-DE' });
  const touch = Boolean(options.hasTouch);
  const press = async (what: Locator) => { await what.scrollIntoViewIfNeeded(); await (touch ? what.tap() : what.click()); };
  const button = (text: string) => page.getByRole('button', { name: text, exact: true });
  const right = (where: string, covered = true) => looksRight(`${name}, ${where}`, { touch, covered });
  const narrow = () => page.locator('.panes').isVisible();
  const settings = async () => { if (await narrow()) await press(button('Settings')); };
  const results = async () => { if (await narrow()) await press(button('Results')); };

  await button('Try the example').waitFor();
  await right('the first screen');
  await press(button('Try the example'));
  await page.getByAltText('YouTube cover').waitFor({ state: 'attached' });
  // What people came for is on the screen without scrolling.
  const top = await page.locator('.results').evaluate((e) => e.getBoundingClientRect().top);
  expect(top, `${name}: results start at ${top}`).toBeLessThan(page.viewportSize()!.height);
  await right('the previews');
  for (const [tab, ready] of [['All files', '.files li'], ['Code', '.code pre'], ['Checks', '#results p'], ['Previews', '.post img']] as const) {
    await press(page.getByRole('tab', { name: tab }));
    await page.locator(ready).first().waitFor();
    await right(tab);
  }

  await settings();
  await page.evaluate(() => document.querySelectorAll<HTMLDetailsElement>('.settings details').forEach((d) => (d.open = true)));
  await page.getByLabel('Address on the site').first().waitFor();
  await page.evaluate(() => document.querySelectorAll<HTMLDetailsElement>('.settings details').forEach((d) => (d.open = true)));
  await right('all settings');
  await press(page.locator('.menu > summary'));
  await right('the project menu', false);
  await press(button('New project'));
  await press(page.locator('.menu > summary'));

  await page.getByLabel('Add your logo').setInputFiles(file('mark.svg', LOGO));
  await settings();
  await page.evaluate(() => { (window as never as { queryLocalFonts: unknown }).queryLocalFonts = async () => Array.from({ length: 40 }, (_, i) => ({ family: `A font with a long name ${i}`, style: 'Regular', postscriptName: `F${i}`, blob: async () => new Blob(['x']) })); });
  await press(page.getByRole('heading', { name: 'Share images' }));
  await press(page.locator('.looks label', { hasText: 'Bold' }));
  await press(button('Choose from this computer').first());
  await page.getByRole('dialog').waitFor();
  await right('the list of fonts', false);
  await press(button('Close'));
  await press(page.getByRole('heading', { name: 'Pages (1)' }));
  await press(page.locator('.page > summary').first());
  const title = page.locator('.page').first().getByLabel(/^Title/);
  await press(title);
  await title.fill('Typed on a small keyboard');
  await results();
  await page.getByAltText('Share image for Typed on a small keyboard').waitFor();
  const [download] = await Promise.all([page.waitForEvent('download', { timeout: 60_000 }), press(page.getByRole('button', { name: /^Download/ }).first())]);
  const files = unzipSync(new Uint8Array(await (await import('node:fs/promises')).readFile((await download.path())!)));
  expect(strFromU8(files['head/index.html']!)).toContain('Typed on a small keyboard');
  await page.getByText('Downloaded. Upload everything').waitFor();
  await right('a message at the bottom', false);
  // The message also closes by itself after 4 seconds, which a busy computer can reach first.
  if (await button('Dismiss').count()) await press(button('Dismiss')).catch(async (e) => { if (await button('Dismiss').count()) throw e; });
  await button('Dismiss').waitFor({ state: 'detached' });

  await press(button('Check and fix'));
  await page.getByLabel('Or paste the HTML of one page').fill('<!doctype html><html lang="en"><head><title>A pasted page</title></head><body></body></html>');
  await press(button('Check this page'));
  await page.getByRole('heading', { name: 'With mocha-og' }).waitFor();
  await page.locator('.look-at .post img').waitFor();
  await page.evaluate(() => document.querySelectorAll('details').forEach((d) => { if (!d.classList.contains('menu')) d.open = true; }));
  await right('Check and fix');
  await page.reload();
  await page.getByAltText('Share image for Typed on a small keyboard').waitFor({ state: 'attached' });
}

/** Each part sits in a test file of its own, so that they run at the same time. */
export const walks = (part: number, parts: number) => studio(() => {
  for (const [i, [name, options]] of SCREENS.entries()) if (i % parts === part) it(`works on ${name}`, () => walk(name, options, i % 4 >= 2));
});
