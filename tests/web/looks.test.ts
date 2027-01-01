import { unzipSync } from 'fflate';
import { expect, it } from 'vitest';
import { imageSize } from '../../src/pixels.js';
import { addLogo, file, page, save, square, studio } from './setup.js';

studio(() => {
  it('changes card style, font and icon shape, and loads a font only when it is chosen', async () => {
    const fonts: string[] = [];
    page.on('request', (r) => { if (/fraunces/.test(r.url())) fonts.push(r.url()); });
    await addLogo();
    await page.getByText('Share images', { exact: true }).click();
    await page.getByText('Photo', { exact: true }).click();
    await page.getByText('Add a picture to a page, under Pages').waitFor();
    await page.getByText('Pages (1)').click();
    await page.locator('.page summary').first().click();
    await page.getByLabel('Add a picture to the card').setInputFiles(file('photo.png', await square(900)));
    await page.getByLabel('Change picture on the card').waitFor();
    expect(fonts).toEqual([]);
    await page.getByLabel('Font for titles').selectOption('fraunces');
    await page.getByText('Icons', { exact: true }).click();
    await page.getByText('Circle', { exact: true }).click();
    await page.getByLabel('Colour behind icons', { exact: true }).fill('#123456');
    await page.getByLabel('Space around tab icons').fill('25');
    await page.getByRole('tab', { name: 'All files' }).click();
    await page.locator('.files code', { hasText: /^og\/index\.jpg$/ }).waitFor();
    const files = unzipSync(await save('Download everything'));
    expect(imageSize(files['public/og/index.jpg']!)).toEqual({ type: 'jpeg', width: 1200, height: 630 });
    expect(Buffer.from(files['head/index.html']!).toString()).toMatch(/og\/index\.jpg\?v=\w+"[\s\S]*og:image:type" content="image\/jpeg"/);
    expect(Buffer.from(files['public/favicon.svg']!).toString()).toMatch(/rx="256" fill="#123456"/);
    expect(new Set(fonts).size).toBeGreaterThan(0);
  });

  it('points out a logo that is too wide and takes a symbol instead', async () => {
    await page.getByLabel('Add your logo').setInputFiles(file('wide.svg', '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 500 100"><path d="M5 20h60v60H5zM105 20h60v60h-60zM435 20h60v60h-60z" fill="#0066cc"/></svg>'));
    await page.getByAltText('Share image for Home').waitFor();
    await page.getByRole('tab', { name: /Checks/ }).click();
    await page.getByText('so it is hard to read in a browser tab').waitFor();
    await page.getByLabel('Add symbol for small icons').setInputFiles(file('symbol.svg', '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><circle cx="5" cy="5" r="5" fill="#0066cc"/></svg>'));
    await page.getByText('so it is hard to read in a browser tab').waitFor({ state: 'detached' });
  });
});
