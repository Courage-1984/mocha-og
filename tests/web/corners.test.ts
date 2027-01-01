import { strToU8, unzipSync, zipSync } from 'fflate';
import { expect, it } from 'vitest';
import { edit, variableFont } from '../helpers/fonts.js';
import { LOGO, addLogo, allow, file, menu, page, save, studio } from './setup.js';

const site = { name: 'Mini', url: 'https://mini.example' };
const bring = async (config: object, files: Record<string, Uint8Array> = {}) => {
  await menu();
  await page.getByLabel('Import project').setInputFiles(file('p.zip', zipSync({ 'mocha-og.config.json': strToU8(JSON.stringify(config)), 'logo/l.svg': LOGO, ...files })));
};
const html = (head: string) => strToU8(`<!doctype html><html lang="en"><head>${head}</head><body></body></html>`);
const nth = (i: number) => page.locator('.page').nth(i);
const product = (path: string, price: number) => ({ path, title: path, description: 'D', type: 'product', price, currency: 'ZAR' });

studio(() => {
  it('moves a price along when its page changes place with another product', async () => {
    await bring({ site, logo: 'logo/l.svg', pages: [product('/a', 1.5), product('/b', 2), { ...product('/c', 0), price: undefined }] });
    await page.getByText('Pages (3)').click();
    for (const i of [0, 1, 2]) await nth(i).locator('summary').first().click();
    await nth(0).getByLabel('Price').fill('12.');
    await nth(0).getByRole('button', { name: 'Move down' }).click();
    await expect.poll(() => nth(0).getByLabel('Price').inputValue()).toBe('2');
    await expect.poll(() => nth(1).getByLabel('Price').inputValue()).toBe('12');
    await nth(1).getByLabel('Price').fill('');
    await nth(1).getByRole('button', { name: 'Move up' }).click();
    await expect.poll(() => nth(0).getByLabel('Price').inputValue()).toBe('');
    await nth(2).getByRole('button', { name: 'Move up' }).click();
    await expect.poll(() => nth(1).getByLabel('Price').inputValue()).toBe('');
    expect(await nth(2).getByLabel('Price').inputValue()).toBe('2');
  });

  it('leads from a problem to the place where it can be solved', async () => {
    await addLogo();
    await page.getByRole('heading', { name: 'Organisation' }).click();
    await page.getByLabel('Kind', { exact: true }).selectOption('Restaurant');
    await page.getByRole('heading', { name: 'Organisation' }).click();
    await page.getByRole('tab', { name: /Checks/ }).click();
    await page.getByText('Restaurant has no address').waitFor();
    await page.locator('.checks li', { hasText: 'Restaurant' }).getByRole('button', { name: 'Go to setting' }).click();
    await page.getByLabel('Street').waitFor();
    await page.getByText('Pages (1)').click();
    await nth(0).locator('summary').first().click();
    await nth(0).getByLabel('Address on the site').fill('about');
    await page.getByText('Page 1: address: must start with /').first().waitFor();
    await nth(0).getByLabel('Address on the site').fill('');
    await page.getByText('Page 1: the address is empty.').first().waitFor();
    expect(await nth(0).locator('summary code').first().textContent()).toBe('/');
    // Keys that do nothing to tabs leave them alone.
    await page.getByRole('tab', { name: /Checks/ }).press('a');
    expect(await page.getByRole('tab', { name: /Checks/ }).getAttribute('aria-selected')).toBe('true');
  });

  it('copes with font settings made by hand, and with fonts without a name', async () => {
    allow(/./);
    await page.evaluate(() => { delete (window as { queryLocalFonts?: unknown }).queryLocalFonts; Object.defineProperty(window, 'queryLocalFonts', { value: undefined, configurable: true }); });
    await bring({ site, logo: 'logo/l.svg', social: { fonts: { regular: 'fonts/gone.ttf' } } });
    await page.getByText('Font not found: fonts/gone.ttf').first().waitFor();
    await page.getByText('Share images', { exact: true }).click();
    await page.locator('.fonts b', { hasText: 'gone' }).waitFor();
    await page.getByText('Chrome and Edge can also show a list').waitFor();
    const nameless = edit(await variableFont(), 'name', 'rename');
    await page.getByLabel('Change the font file').setInputFiles(file('Mine.ttf', nameless));
    await page.locator('.fonts b', { hasText: 'mine' }).waitFor();
    expect(await page.getByLabel('Everything', { exact: true }).isChecked()).toBe(true);
    await page.getByLabel('Name', { exact: true }).fill('');
    await page.getByText('The name is empty.').first().waitFor();
  });

  it('says which file a project lacks, and what it was given instead of a logo', async () => {
    await menu();
    await page.getByLabel('Import project').setInputFiles(file('alone.json', JSON.stringify({ site, logo: 'logo/mine.svg' })));
    await page.getByText('Logo not found: logo/mine.svg').first().waitFor();
    await page.getByRole('button', { name: 'New project' }).click();
    await menu();
    await page.getByLabel('Add your logo').setInputFiles(file('logo', LOGO));
    await page.getByText('use a PNG, WebP or JPEG picture').first().waitFor();
  });

  it('lets go of a download after a minute', async () => {
    await page.clock.install();
    await page.reload();
    await page.getByRole('button', { name: 'Try the example' }).waitFor();
    await page.evaluate(() => { const real = URL.revokeObjectURL; Object.assign(window, { gone: 0 }); URL.revokeObjectURL = (url) => { (window as never as { gone: number }).gone++; real(url); }; });
    await menu();
    await save('Export project');
    const gone = () => page.evaluate(() => (window as never as { gone: number }).gone);
    expect(await gone()).toBe(0);
    await page.clock.fastForward(61_000);
    expect(await gone()).toBe(1);
  });

  it('keeps an edit made in an old tab when you switch project, and asks about it later', async () => {
    await addLogo();
    await menu();
    await page.getByLabel('Project name').fill('Shared');
    await page.waitForTimeout(700);
    await menu();
    const other = await page.context().newPage();
    await other.goto(page.url());
    await other.getByAltText('Share image for Home').waitFor();
    await other.locator('.menu > summary').click();
    await other.getByLabel('Project name').fill('Shared, newer');
    await other.waitForTimeout(700);
    // In one go, before the pause that comes before saving.
    await menu();
    await page.evaluate(async () => {
      const field = document.querySelector<HTMLInputElement>('#project-name')!;
      field.value = 'Shared, mine';
      field.dispatchEvent(new Event('input', { bubbles: true }));
      await new Promise((done) => setTimeout(done, 50));
      [...document.querySelectorAll('button')].find((b) => b.textContent === 'New project')!.click();
    });
    await page.getByLabel('Add your logo').waitFor();
    await page.waitForTimeout(700);
    expect(await page.getByText('changed in another tab').count()).toBe(0);
    await page.locator('.menu select').selectOption({ label: 'Shared, mine' });
    await page.getByText('changed in another tab').waitFor();
    // Leaving it for what it is, is also a choice.
    await page.getByRole('button', { name: 'New project' }).click();
    await page.getByText('changed in another tab').waitFor({ state: 'detached' });

    await page.locator('.menu select').selectOption({ label: 'Shared, mine' });
    await page.getByRole('button', { name: 'Load that version' }).waitFor();
    allow(/./);
    await page.evaluate(() => { IDBObjectStore.prototype.get = () => { throw new DOMException('broken', 'DataError'); }; });
    await page.getByRole('button', { name: 'Load that version' }).click();
    await page.getByText('That version could not be read.').waitFor();
    await page.getByRole('button', { name: 'Keep this one' }).click();
    await page.getByText('changed in another tab').waitFor({ state: 'detached' });
  });

  it('starts the list of files again when an edit gets in between', async () => {
    const pages = Array.from({ length: 60 }, (_, i) => ({ path: `/p/${i}`, title: `Page ${i}`, description: 'D' }));
    await bring({ site, logo: 'logo/l.svg', pages });
    await page.getByAltText('Share image for Page 0', { exact: true }).waitFor();
    await page.getByText('Pages (60)').click();
    await nth(0).locator('summary').first().click();
    await page.getByRole('tab', { name: 'All files' }).click();
    for (const title of ['One', 'Two', 'Three']) {
      await page.waitForTimeout(500);
      await nth(0).getByLabel(/^Title/).fill(title);
    }
    await page.locator('.files li').first().waitFor({ timeout: 60_000 });
    const files = unzipSync(await save('Download everything'));
    expect(Buffer.from(files['head/p/0.html']!).toString()).toContain('<title>Three</title>');
  });

  it('shows what it can of a site with odd addresses, pages in parts and a project that cannot be built', async () => {
    await page.getByRole('button', { name: 'Check and fix' }).click();
    const add = (files: Record<string, Uint8Array>) => page.getByLabel('Add HTML files or a zip').setInputFiles(file('s.zip', zipSync(files)));
    const pages = {
      'index.html': html('<title>Home</title><meta property="og:image" content="https://x.example/%E0%A4%A.png"><link rel="canonical" href="https://x.example/%E0%A4%A">'),
      'fine.html': html('<meta name="robots" content="noindex"><link rel="icon" href="/icon.svg"><link rel="apple-touch-icon" href="/icon.svg">'),
      'part.html': strToU8('<meta property="og:title" content="Only a part">'), 'icon.svg': LOGO,
    };
    await add(pages);
    await page.getByText('3 pages and 1 other file.').waitFor();
    await expect.poll(() => page.locator('.picker option').allTextContents()).toEqual(expect.arrayContaining(['fine.html']));
    await page.locator('.picker select').selectOption('index.html');
    await page.getByText('This picture is not among the files you added').waitFor();
    await page.getByRole('button', { name: 'Studio', exact: true }).click();
    await addLogo();
    await page.getByRole('button', { name: 'Check and fix' }).click();
    await page.getByText('What happens to each page').click();
    await page.getByText('Because not a full HTML page, no head').waitFor();
    await page.getByRole('button', { name: 'Studio', exact: true }).click();
    await bring({ site, logo: 'logo/l.svg', overrides: { 'logos/logo.png': 'logo/l.svg', 'logos/logo-black.png': 'text.png' } }, { 'text.png': strToU8('x') });
    await page.getByAltText('YouTube cover').waitFor();
    await page.getByRole('button', { name: 'Check and fix' }).click();
    await page.locator('.toast.bad', { hasText: 'Override for logos/logo-black.png is not a picture' }).waitFor();
    await page.getByText('3 pages and 1 other file.').waitFor({ state: 'detached' });
  });

  it('gives the button back when a fixed site could not be made', async () => {
    allow(/./);
    await page.route(/\/assets\/worker-[\w-]+\.js$/, async (route) => {
      const answer = await route.fetch();
      await route.fulfill({ response: answer, body: `{ const send = self.postMessage.bind(self); self.postMessage = (m, ...rest) => send(m.result instanceof Uint8Array ? { id: m.id, error: 'no room left' } : m, ...rest); }\n${await answer.text()}` });
    });
    await page.reload();
    await addLogo();
    await page.getByRole('button', { name: 'Check and fix' }).click();
    await page.getByLabel('Or paste the HTML of one page').fill('<!doctype html><title>Hi</title>');
    await page.getByRole('button', { name: 'Check this page' }).click();
    await page.getByRole('button', { name: 'Download the fixed site' }).click();
    await page.getByText('no room left').waitFor();
    await page.getByRole('button', { name: 'Download the fixed site' }).waitFor();
  });
});
