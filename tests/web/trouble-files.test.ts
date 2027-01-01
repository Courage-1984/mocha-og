import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';
import sharp from 'sharp';
import { expect, it } from 'vitest';
import { imageSize } from '../../src/pixels.js';
import { LOGO, addLogo, file, menu, page, save, square, studio } from './setup.js';

const site = { name: 'Mini', url: 'https://mini.example' };
const project = (config: object, files: Record<string, Uint8Array> = {}) => file('p.zip', zipSync({ 'mocha-og.config.json': strToU8(JSON.stringify(config)), 'logo/l.svg': LOGO, ...files }));
async function bring(what: ReturnType<typeof file>) {
  await menu();
  await page.getByLabel('Import project').setInputFiles(what);
}
const says = (text: string | RegExp) => page.getByText(text).first().waitFor();
const logo = (name: string, data: Uint8Array) => page.getByLabel('Add your logo').setInputFiles(file(name, data));

studio(() => {
  it('opens a project that has only what is required', async () => {
    await bring(project({ site, logo: 'logo/l.svg' }));
    await page.getByAltText('YouTube cover').waitFor();
    await page.getByText('Pages (0)').waitFor();
    expect(await page.locator('.post').count()).toBe(0);
    await page.getByRole('tab', { name: 'Code' }).click();
    await page.getByRole('heading', { name: 'Colours as CSS variables' }).waitFor();
    expect(await page.locator('.code section').count()).toBe(3);
    await page.getByText('Pages (0)').click();
    await page.getByRole('button', { name: 'Add a page' }).click();
    await page.getByText('Pages (1)').waitFor();
  });

  it('says what is wrong with a project it cannot open, and keeps the open one', async () => {
    await addLogo();
    for (const [name, data, message] of [
      ['a.json', '{', 'mocha-og.config.json is not valid JSON.'],
      ['a.json', '{"site":{"name":"X"},"logo":"l.svg"}', 'The web address is empty.'],
      ['a.json', '{"site":{"name":"X","url":"https://x.example"},"logo":"l.svg","colour":"red"}', /Unrecognized key/],
      ['a.zip', zipSync({ 'other.txt': strToU8('x') }), 'This zip has no mocha-og.config.json.'],
      ['a.zip', 'no zip', 'This zip file cannot be read.'],
      ['a.zip', zipSync({ '../up.txt': strToU8('x') }), 'The zip has an unsafe path'],
    ] as const) {
      await bring(file(name, data));
      await says(message);
      await page.getByRole('button', { name: 'Dismiss' }).click();
      await menu();
    }
    await page.getByAltText('Share image for Home').waitFor();
  });

  it('reads pages from a file, folders around a project, and leaves out what other programs add', async () => {
    const config = { site, logo: 'logo/l.svg', pages: 'pages.json' };
    const inside = { 'deep/nested/mocha-og.config.json': strToU8('{}'), 'deep/mocha-og.config.json': strToU8(JSON.stringify(config)), 'deep/pages.json': strToU8('[{"path":"/","title":"From a file"}]'), 'deep/logo/l.svg': LOGO, 'deep/empty/': new Uint8Array(), '__MACOSX/x': strToU8('x') };
    await bring(file('p.zip', zipSync(inside)));
    await page.getByAltText('Share image for From a file').waitFor();
  });

  it('refuses archives that are too large, without unpacking them', async () => {
    await page.getByRole('button', { name: 'Check and fix' }).click();
    const many = zipSync(Object.fromEntries(Array.from({ length: 5001 }, (_, i) => [`${i}.html`, new Uint8Array()])), { level: 0 });
    await page.getByLabel('Add HTML files or a zip').setInputFiles(file('many.zip', many));
    await says('The zip has more than 5000 files.');
    await page.getByRole('button', { name: 'Dismiss' }).click();
    // A small archive can hold enough to fill a computer's memory.
    const bomb = zipSync({ 'index.html': new Uint8Array(301 * 1024 * 1024) }, { level: 1 });
    expect(bomb.length).toBeLessThan(5_000_000);
    await page.getByLabel('Add HTML files or a zip').setInputFiles(file('bomb.zip', bomb));
    await says('The zip unpacks to more than 300 MB.');
  });

  it('explains pictures it cannot use', async () => {
    const empty = await sharp({ create: { width: 10_000, height: 6_000, channels: 3, background: '#123456' } }).png({ compressionLevel: 1 }).toBuffer();
    for (const [name, data, message] of [
      ['a.png', strToU8('no picture'), 'use a PNG, WebP or JPEG picture'],
      ['b.png', (await square(600)).subarray(0, 60), 'the picture is damaged'],
      ['c.png', empty, 'the picture is larger than 50 megapixels'],
      ['d.svg', strToU8('<svg viewBox="0 0 1 1">'), 'The logo is not an SVG document'],
      ['e.svg', new Uint8Array(), 'The logo is not an SVG document'],
    ] as const) {
      await logo(name, data);
      await says(message);
      await menu();
      await page.getByRole('button', { name: 'New project' }).click();
      await menu();
    }
    await logo('huge.png', new Uint8Array(26 * 1024 * 1024));
    await says('huge.png is larger than 25 MB.');
  });

  it('takes logos and photos of every kind, also larger than an iPhone can draw', async () => {
    const photo = (width: number, height: number) => sharp({ create: { width, height, channels: 3, background: '#334455' } });
    await logo('logo.webp', await sharp(LOGO).resize(700, 700).webp().toBuffer());
    await page.getByAltText('Share image for Home').waitFor();
    await page.getByLabel('Change logo').setInputFiles(file('logo.jpg', await photo(600, 600).jpeg().toBuffer()));
    await page.getByText('Pages (1)').click();
    await page.locator('.page summary').first().click();
    await page.getByLabel('Add a picture to the card').setInputFiles(file('large.jpg', await photo(6000, 4000).jpeg().toBuffer()));
    await page.getByAltText('Picture on the card').waitFor();
    await page.getByRole('tab', { name: 'All files' }).click();
    await page.locator('.files code', { hasText: /^og\/index\.jpg$/ }).waitFor();
    const files = unzipSync(await save('Download everything'));
    expect(imageSize(files['public/og/index.jpg']!)).toEqual({ type: 'jpeg', width: 1200, height: 630 });
    const { data, info } = await sharp(files['public/og/index.jpg']!).raw().toBuffer({ resolveWithObject: true });
    const corner = [...data.subarray((20 * info.width + 1180) * 3, (20 * info.width + 1180) * 3 + 3)];
    [0x33, 0x44, 0x55].forEach((value, i) => expect(Math.abs(corner[i]! - value)).toBeLessThan(6));
  });

  it('checks replacements, and shows when the files cannot be made', async () => {
    await addLogo();
    await page.getByRole('tab', { name: 'All files' }).click();
    const row = (name: string) => page.locator('.files li', { has: page.getByText(name, { exact: true }) });
    await row('site.webmanifest').getByLabel(/Replace/).setInputFiles(file('x.txt', 'x'));
    await says('site.webmanifest can only be replaced by another .webmanifest file.');
    await row('site.webmanifest').getByLabel(/Replace/).setInputFiles(file('mine.webmanifest', '{"name":"Mine"}'));
    await says('site.webmanifest is now yours.');
    await row('icon-192.png').getByLabel(/Replace/).setInputFiles(file('mine.svg', LOGO));
    await says('icon-192.png is now yours.');
    await row('favicon-32x32.png').getByLabel(/Replace/).setInputFiles(file('32.svg', LOGO));
    await says('favicon-32x32.png is now yours.');
    await row('icon-512.png').getByLabel(/Replace/).setInputFiles(file('bad.png', 'x'));
    await says('bad.png cannot be used');
    await bring(project({ site, logo: 'logo/l.svg', overrides: { 'icon-192.png': 'small.png' } }, { 'small.png': await square(20) }));
    await page.locator('.notice').getByText('Override for icon-192.png must be 192x192').waitFor();
    // The previews do not need this file, so only the list and the download can tell.
    await menu();
    await bring(project({ site, logo: 'logo/l.svg', overrides: { 'logos/logo.png': 'small.png' } }, { 'small.png': await square(20) }));
    await page.locator('p.bad', { hasText: 'Override for logos/logo.png must be 1024x1024' }).waitFor();
    await page.getByRole('button', { name: 'Download everything' }).click();
    await page.locator('.toast.bad', { hasText: 'Override for logos/logo.png must be 1024x1024' }).waitFor();
  });

  it('takes files that are dropped on it', async () => {
    const drop = (type: string, withFile: boolean) => page.locator('.drop.main').evaluate((box, [type, text]) => {
      const data = new DataTransfer();
      if (text) data.items.add(new File([text], 'dropped.svg'));
      box.dispatchEvent(new DragEvent(type!, { bubbles: true, cancelable: true, dataTransfer: data }));
    }, [type, withFile ? LOGO.toString() : ''] as const);
    await page.getByLabel('Add your logo').waitFor();
    await drop('dragover', true);
    await page.locator('.drop.main.over').waitFor();
    await drop('dragleave', true);
    await page.locator('.drop.main:not(.over)').waitFor();
    await drop('drop', false);
    expect(await page.getByAltText('logo', { exact: true }).count()).toBe(0);
    await drop('drop', true);
    await page.getByAltText('Share image for Home').waitFor();
  });

  it('copes with sites of odd shapes', async () => {
    await addLogo();
    await page.getByRole('button', { name: 'Check and fix' }).click();
    const html = (head: string) => strToU8(`<!doctype html><html lang="en"><head>${head}</head><body></body></html>`);
    const add = (files: Record<string, Uint8Array>) => page.getByLabel('Add HTML files or a zip').setInputFiles(file('s.zip', zipSync(files)));
    await add({ 'old.html': html('<meta http-equiv="refresh" content="0;url=/">') });
    await says('These pages only send visitors on to other ones');
    await add({ 'site/index.html': html('<meta property="og:image" content="https://elsewhere.example/x.png">'), 'read me.txt': strToU8('x'), 'latin.html': new Uint8Array([60, 116, 105, 116, 108, 101, 62, 0xe9]) });
    await says('(no title)');
    await says('This picture is not among the files you added');
    await page.getByText('What happens to each page').click();
    await says('it is not saved as UTF-8');
    // The second time there is nothing left to do.
    await add({ 'index.html': html('<title>Home</title><meta name="description" content="D">') });
    await page.getByText('1 page will change.').waitFor();
    const first = await save('Download the fixed site');
    expect(Object.keys(unzipSync(first))).toContain('og/index.png');
    await page.getByLabel('Add HTML files or a zip').setInputFiles(file('again.zip', first));
    await says('These pages already have everything.');
    expect(strFromU8(unzipSync(first)['index.html']!)).toContain('mocha-og:start');
    expect(await page.getByRole('button', { name: 'Download the fixed site' }).isDisabled()).toBe(true);
  });
});
