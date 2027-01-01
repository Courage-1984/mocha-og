import { unzipSync } from 'fflate';
import { beforeAll, expect, it } from 'vitest';
import { facesOf } from '../../src/fonts/index.js';
import { pin } from '../../src/fonts/pin.js';
import '../../src/platform/node.js';
import { collection, edit, variableFont } from '../helpers/fonts.js';
import { addLogo, allow, file, menu, page, save, studio } from './setup.js';

let variable: Uint8Array;
let light: Uint8Array;
let bold: Uint8Array;
beforeAll(async () => {
  variable = await variableFont();
  [light, bold] = await Promise.all([pin(variable, [['wght', 300]]), pin(variable, [['wght', 700]])]) as [Uint8Array, Uint8Array];
});

const cards = () => page.getByText('Share images', { exact: true }).click();
const card = () => page.getByAltText('Share image for Home').getAttribute('src');
const redrawn = (old: string | null) => expect.poll(card, { timeout: 20_000 }).not.toBe(old);
/** Stand in for the list that Chrome and Edge give, so that every browser can test it. */
const installed = (fonts: { family: string; style: string; postscriptName: string; data: Uint8Array }[] | 'refused' | 'none') => page.evaluate((fonts) => {
  (window as never as { queryLocalFonts: unknown }).queryLocalFonts = async () => {
    if (fonts === 'refused') throw new DOMException('no', 'NotAllowedError');
    return fonts === 'none' ? [] : fonts.map(({ data, ...rest }) => ({ ...rest, blob: async () => new Blob([Uint8Array.from(atob(data), (c) => c.charCodeAt(0))]) }));
  };
}, typeof fonts === 'string' ? fonts : fonts.map((f) => ({ ...f, data: Buffer.from(f.data).toString('base64') })));

studio(() => {
  it('takes the regular and the bold of a font together, for everything or for titles only', async () => {
    await addLogo();
    await cards();
    let old = await card();
    await page.getByLabel('Add a font file').setInputFiles([file('b.ttf', bold), file('a.ttf', light)]);
    await page.getByText('Space Grotesk, with its bold').waitFor();
    await redrawn(old);
    expect(await page.getByLabel('Font for titles').count()).toBe(0);
    old = await card();
    await page.getByText('Titles only', { exact: true }).click();
    await redrawn(old);
    await menu();
    const project = unzipSync(await save('Export project'));
    await page.getByText('Exported, with your font inside').waitFor();
    expect(JSON.parse(Buffer.from(project['mocha-og.config.json']!).toString()).social.fonts).toEqual({ use: 'titles', regular: 'fonts/space-grotesk.ttf', bold: 'fonts/space-grotesk-bold.ttf' });
    expect([facesOf(project['fonts/space-grotesk.ttf']!)[0]!.weight, facesOf(project['fonts/space-grotesk-bold.ttf']!)[0]!.weight]).toEqual([300, 700]);
    await menu();
    await page.getByRole('button', { name: 'Remove your font' }).click();
    await page.getByLabel('Font for titles').waitFor();
    await page.getByRole('button', { name: 'Undo' }).click();
    await page.getByText('Space Grotesk, with its bold').waitFor();
  });

  it('uses one variable font for every weight, and loads the tool for it only then', async () => {
    const tool: string[] = [];
    page.on('request', (r) => { if (/harfbuzz/.test(r.url())) tool.push(r.url()); });
    await addLogo();
    await cards();
    const old = await card();
    await page.getByLabel('Add a font file').setInputFiles(file('light.ttf', light));
    await page.getByText('Titles get an imitated bold').waitFor();
    await redrawn(old);
    expect(tool).toEqual([]);
    const plain = await card();
    await page.getByLabel('Change the font file').setInputFiles(file('v.ttf', variable));
    await page.getByText('Space Grotesk, with every weight').waitFor();
    await redrawn(plain);
    expect(tool.length).toBeGreaterThan(0);
    expect(await page.getByText('Titles get an imitated bold').count()).toBe(0);
  });

  it('lists the fonts on this computer, finds one and works from the keyboard', async () => {
    await installed([
      { family: 'Zebra', style: 'Regular', postscriptName: 'Zebra', data: light },
      { family: 'Grot', style: 'Bold', postscriptName: facesOf(bold)[0]!.postscript, data: bold },
      { family: 'Grot', style: 'Light', postscriptName: facesOf(light)[0]!.postscript, data: light },
      { family: 'Grot', style: 'Light Italic', postscriptName: 'x', data: light },
      { family: 'Alpha', style: 'Regular', postscriptName: 'A', data: collection([light, bold]) },
      { family: '.hidden', style: 'Regular', postscriptName: 'h', data: light },
    ]);
    await addLogo();
    await cards();
    await page.getByRole('button', { name: 'Choose from this computer' }).first().click();
    const list = page.getByRole('dialog', { name: 'Fonts on this computer' });
    expect(await list.getByRole('listitem').getByRole('button').evaluateAll((all) => all.map((b) => b.getAttribute('aria-label')))).toEqual(['Alpha', 'Grot', 'Zebra']);
    expect(await list.getByRole('button', { name: 'Zebra' }).locator('span').evaluate((e) => e.style.fontFamily)).toContain('Zebra');
    await page.keyboard.type('gro');
    await list.getByText('1 font.').waitFor();
    await page.keyboard.press('ArrowDown');
    const old = await card();
    await page.keyboard.press('Enter');
    await page.getByText('Space Grotesk, with its bold').waitFor();
    await list.waitFor({ state: 'detached' });
    await redrawn(old);

    await page.getByRole('button', { name: 'Choose from this computer' }).first().click();
    await page.keyboard.press('Escape');
    await list.waitFor({ state: 'detached' });
    await page.getByRole('button', { name: 'Choose from this computer' }).first().click();
    await list.getByRole('button', { name: 'Close' }).click();
    await list.waitFor({ state: 'detached' });
  });

  it('explains what to do when the browser shares no fonts, or a file is no font', async () => {
    await addLogo();
    await cards();
    await page.getByLabel('Add a font file').setInputFiles(file('photo.ttf', new Uint8Array(900)));
    await page.getByText('photo.ttf is not a font that can be read').waitFor();
    for (const answer of ['refused', 'none'] as const) {
      await page.getByRole('button', { name: 'Dismiss' }).click();
      await installed(answer);
      // The button appears with the next change, as the list was added after the page loaded.
      await page.getByText('Plain', { exact: true }).click();
      await page.getByText('Dots', { exact: true }).click();
      await page.getByRole('button', { name: 'Choose from this computer' }).first().click();
      await page.getByText('The browser shared no fonts').waitFor();
    }
  });

  it('warns about fonts that may not be passed on, and about broken ones', async () => {
    allow(/./);
    await addLogo();
    await cards();
    await page.getByLabel('Add a font file').setInputFiles(file('r.ttf', edit(light, 'OS/2', 8, 2)));
    await page.getByText('does not allow passing it on').waitFor();
    await page.getByLabel('Change the font file').setInputFiles(file('odd.ttf', edit(light, 'glyf', 'rename')));
    await page.getByText(/The font .* could not be read/).first().waitFor();
  });

  it('adds fonts for other scripts, and points to them when letters are missing', async () => {
    await addLogo();
    await page.getByText('Pages (1)').click();
    await page.locator('.page summary').first().click();
    await page.getByLabel(/^Title/).first().fill('שלום');
    await page.getByRole('tab', { name: /Checks/ }).click();
    await page.getByText('The card font cannot draw').first().waitFor();
    await page.getByRole('button', { name: 'Go to setting' }).first().click();
    await page.getByLabel('Add a font for other scripts').setInputFiles('node_modules/@fontsource/noto-sans-hebrew/files/noto-sans-hebrew-hebrew-400-normal.woff2');
    await page.getByText('The card font cannot draw').first().waitFor({ state: 'detached' });
    await page.getByRole('button', { name: 'Remove noto-sans-hebrew' }).click();
    await page.getByText('The card font cannot draw').first().waitFor();
  });
});
