import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { LOGO, addLogo, file, menu, page, save, square, studio } from './setup.js';
import { controlsOf, watchControls } from '../helpers/controls.js';
import { variableFont } from '../helpers/fonts.js';

// Every button, link and field of the studio is used here at least once, and what it does is checked.
// The last test fails when one is added without being used, so nothing can slip in untested.
const there = new Set<string>();
const used = new Set<string>();

/** A field by its label. Other things can have the same name, such as the navigation. */
const label = (text: string | RegExp) => page.locator('input, select, textarea').and(page.getByLabel(text, typeof text === 'string' ? { exact: true } : {}));
const picker = () => page.locator('.picker select');
const button = (name: string) => page.getByRole('button', { name, exact: true });
/** Open everything that can be opened, the way a visitor would. */
async function openAll(inside = '.settings') {
  for (;;) {
    const closed = page.locator(`${inside} details:not([open]) > summary:visible`);
    if (!(await closed.count())) return;
    await closed.first().click();
  }
}
async function exported() {
  await menu();
  const files = unzipSync(await save('Export project'));
  await menu();
  return { files, config: JSON.parse(strFromU8(files['mocha-og.config.json']!)) };
}
const firstPage = () => page.locator('.page').first();

studio(() => {
  beforeEach(() => watchControls(page.context(), page));
  afterEach(async () => {
    const names = await controlsOf(page);
    names.there.forEach((n) => there.add(n));
    names.used.forEach((n) => used.add(n));
  });

  it('writes every setting to the right place', async () => {
    await addLogo();
    for (const open of ['Logo', 'Site', 'Colours']) await page.locator('.group > summary', { hasText: open }).click();
    await openAll();
    for (const [slot, name] of [['symbol for small icons', 'icon'], ['black version', 'black'], ['white version', 'white'], ['version for dark browser tabs', 'dark']]) await page.getByLabel(`Add ${slot}`).setInputFiles(file(`${name}.svg`, LOGO));
    const texts: [string, string, string][] = [
      ['Name', 'site.name', 'Bean There'], ['Web address', 'site.url', 'https://bean.example/shop'], ['What the site is about', 'site.description', 'Coffee'],
      ['Language and country', 'site.locale', 'en_ZA'], ['X (Twitter) handle', 'site.twitter', '@bean'],
      ['Main', 'colors.theme', '#112233'], ['Accent', 'colors.accent', '#aa3322'], ['Background', 'colors.background', '#fefefe'], ['Text', 'colors.text', '#101010'],
      ['Line on the profile covers', 'social.tagline', 'Roasted on Tuesdays'], ['Colour behind icons', 'icons.background', '#445566'],
      ['Legal name', 'organization.legalName', 'Bean There Ltd'], ['Public email', 'organization.email', 'hi@bean.example'], ['Public phone number', 'organization.telephone', '+1 555 0100'],
      ['Street', 'organization.address.streetAddress', '1 Main Rd'], ['City', 'organization.address.addressLocality', 'Pretoria'], ['Province or state', 'organization.address.addressRegion', 'Gauteng'],
      ['Postal code', 'organization.address.postalCode', '0001'], ['Country code', 'organization.address.addressCountry', 'ZA'], ['Folder the files are served from', 'publicPath', '/shop/assets/'],
    ];
    for (const [name, , value] of texts) await label(name).fill(value);
    await label('Profile links, one per line').fill('https://x.example/bean\nhttps://y.example/bean');
    await label('Kind').selectOption('LocalBusiness');
    for (const choice of ['Every size, old devices too', 'Rounded', 'Centred', 'Grid']) await page.getByText(choice, { exact: true }).click();
    await label(/^Space around tab icons/).fill('20');
    await label('Font for titles').selectOption('space-grotesk');
    for (const toggle of ['Square share images too', 'Profile covers and avatar', 'Cut empty space around the logo in tab icons']) await label(toggle).uncheck();
    for (const toggle of ['Sitemap, which lists your pages for search engines', 'robots.txt, which lets crawlers in and points to the sitemap']) await label(toggle).uncheck();
    await label('llms.txt, an overview for AI tools').check();

    const { config } = await exported();
    const at = (path: string) => path.split('.').reduce((o, k) => o?.[k], config);
    for (const [name, path, value] of texts) expect(at(path), name).toBe(value);
    expect(config).toMatchObject({
      logo: { src: 'logo/mark.svg', icon: 'logo/icon.svg', black: 'logo/black.svg', white: 'logo/white.svg', dark: 'logo/dark.svg' },
      organization: { type: 'LocalBusiness', sameAs: ['https://x.example/bean', 'https://y.example/bean'] },
      icons: { preset: 'full', shape: 'rounded', padding: 0.2, trim: false },
      social: { style: 'centered', background: 'grid', font: 'space-grotesk', square: false, banners: false },
      siteFiles: { sitemap: false, robots: false, llms: true },
    });

    // And the other way round.
    for (const name of ['symbol for small icons', 'black version', 'white version', 'version for dark browser tabs']) {
      await page.getByLabel(`Change ${name}`).setInputFiles(file('again.svg', LOGO));
      await button(`Remove ${name}`).click();
      await page.getByText(`Removed ${name}.`).waitFor();
    }
    await label('Profile links, one per line').fill('');
    for (const choice of ['What browsers use today', 'None', 'Circle', 'Clean', 'Bold', 'Split', 'Photo', 'Plain', 'Gradient', 'Dots']) await page.getByText(choice, { exact: true }).click();
    await page.getByLabel('Change logo').setInputFiles(file('other.svg', LOGO));
    const after = (await exported()).config;
    expect(after.logo).toEqual({ src: 'logo/other.svg' });
    expect(after.organization.sameAs).toBeUndefined();
    expect(after.social).toMatchObject({ style: 'photo', background: 'dots' });
    expect(after.icons).toMatchObject({ preset: 'lean', shape: 'circle' });
  });

  it('takes colours from the picker, the logo, a link or a file', async () => {
    await addLogo();
    await openAll();
    for (const name of ['Main', 'Accent', 'Background', 'Text']) await label(`${name} colour picker`).fill('#123456');
    await label('Colour behind icons colour picker').fill('#654321');
    await page.getByText('That is hard to read').waitFor();
    const { config } = await exported();
    expect([config.colors, config.icons.background]).toEqual([{ theme: '#123456', accent: '#123456', background: '#123456', text: '#123456' }, '#654321']);
    for (const name of ['Accent', 'Background', 'Text']) await label(name).fill('');
    await page.getByRole('button', { name: 'Use #0b6e4f as main colour' }).click();
    expect(await label('Main').inputValue()).toBe('#0b6e4f');
    await label('Main').fill('');
    await label('Coolors link').fill('https://coolors.co/264653-2a9d8f');
    await button('Use link').click();
    await page.getByText('Using your Coolors link.').waitFor();
    await expect.poll(() => label('Main').getAttribute('placeholder')).toBe('#264653');
    await button('Remove palette').click();
    expect(await label('Coolors link').inputValue()).toBe('');
    await page.getByLabel('Or add a token file').setInputFiles(file('brand.json', '{"brand":"#aa0000"}'));
    await page.getByText('Using palette/brand.json.').waitFor();
    await expect.poll(() => label('Main').getAttribute('placeholder')).toBe('#aa0000');
  });

  it('edits every kind of page, and keeps each in its place', async () => {
    await addLogo();
    await page.getByText('Pages (1)').click();
    await firstPage().locator('summary').first().click();
    await label('Address on the site').waitFor();
    await openAll('.page');
    const on = (text: string | RegExp) => firstPage().getByLabel(text, typeof text === 'string' ? { exact: true } : {});
    const fill = async (values: [string | RegExp, string][]) => { for (const [name, value] of values) await on(name).fill(value); };
    await fill([['Address on the site', '/a'], [/^Title/, 'A title that goes on for longer than sixty characters in total, really'], [/^Description/, 'D'], ['Share title', 'ST'], ['Share description', 'SD'], ['Language of this page', 'af_ZA']]);
    await firstPage().locator('.count.over').waitFor();
    await page.getByText('Article', { exact: true }).click();
    await fill([['Author', 'Robin'], ['Published', '2026-01-02'], ['Updated', '2026-01-03'], ['Label above the title', 'News']]);
    await on(/Add a picture to the card/).setInputFiles(file('p.png', await square(700)));
    await button('Remove picture').click();
    await page.getByText('Removed the picture.').waitFor();
    await button('Undo').click();
    await on(/Change picture on the card/).setInputFiles(file('q.png', await square(600)));
    await button('Add a question').click();
    await fill([['Question 1', 'Q?'], ['Answer 1', 'A.']]);
    await button('Add a question').click();
    await button('Remove question 2').click();
    expect((await exported()).config.pages).toEqual([{
      path: '/a', title: 'A title that goes on for longer than sixty characters in total, really', description: 'D', shareTitle: 'ST', shareDescription: 'SD', locale: 'af_ZA', type: 'article',
      author: 'Robin', datePublished: '2026-01-02', dateModified: '2026-01-03', tag: 'News', image: 'images/q.png', faq: [{ question: 'Q?', answer: 'A.' }],
    }]);
    await page.getByText('Product', { exact: true }).click();
    await fill([['Price', '9,50'], ['Currency', 'ZAR'], ['Button text', 'Buy'], ['Label above the title', 'New']]);
    expect((await exported()).config.pages[0]).toMatchObject({ type: 'product', price: 9.5, currency: 'ZAR', cta: 'Buy', tag: 'New' });
    await page.getByText('Service', { exact: true }).click();
    await page.getByText('App', { exact: true }).click();
    await fill([['Kind of app', 'DesignApplication']]);
    await page.getByText('Page', { exact: true }).click();
    await page.getByText('App', { exact: true }).click();
    expect((await exported()).config.pages[0]).toMatchObject({ type: 'app', category: 'DesignApplication' });

    // A price belongs to its page, also when pages change places.
    await button('Add a page').click();
    await button('Move down').first().click();
    expect(await on('Address on the site').inputValue()).toBe('/page-2');
    expect((await exported()).config.pages.map((p: { path: string; price?: number }) => [p.path, p.price])).toEqual([['/page-2', undefined], ['/a', 9.5]]);
    await page.locator('.page').nth(1).locator('summary').first().click();
    await page.locator('.page').nth(1).getByRole('button', { name: 'Move up' }).click();
    await expect.poll(() => on('Address on the site').inputValue()).toBe('/a');
    expect(await on('Price').inputValue()).toBe('9.5');
    await firstPage().getByRole('button', { name: 'Remove page' }).click();
    await page.getByText('Removed A title that goes').waitFor();
    await on('Address on the site').waitFor();
    await on(/^Title/).fill('');
    await firstPage().getByRole('button', { name: 'Remove page' }).click();
    await page.getByText('Removed the page.').waitFor();
    expect(await page.locator('.page').count()).toBe(0);
    await button('Undo').click();
    expect(await page.locator('.page').count()).toBe(1);
  });

  it('manages fonts', async () => {
    await page.evaluate(() => { (window as never as { queryLocalFonts: unknown }).queryLocalFonts = async () => [{ family: 'Some', style: 'Regular', postscriptName: 'Some', blob: async () => new Blob(['no font']) }]; });
    await addLogo();
    await page.getByText('Share images', { exact: true }).click();
    await page.getByText('Fonts for other scripts', { exact: true }).click();
    for (const which of [0, 1]) {
      await button('Choose from this computer').nth(which).click();
      await label('Search').fill('so');
      await page.getByRole('dialog').getByRole('button', { name: 'Some' }).click();
      await page.getByText('Some could not be read. Pick another font').waitFor();
      await button('Dismiss').click();
    }
    await button('Choose from this computer').first().click();
    await button('Close').click();
    await button('Choose from this computer').first().click();
    await page.getByRole('dialog').getByText('1 font.').click();
    // A click beside the list closes it.
    await page.mouse.click(4, 4);
    await page.getByRole('dialog').waitFor({ state: 'detached' });
    const font = Buffer.from(await variableFont());
    await label('Add a font file').setInputFiles(file('v.ttf', font));
    await page.getByText('Titles only', { exact: true }).click();
    await page.getByText('Everything', { exact: true }).click();
    await label('Change the font file').setInputFiles(file('w.ttf', font));
    await button('Remove your font').click();
    await label('Add a font for other scripts').setInputFiles(file('he.ttf', font));
    await button('Remove Space Grotesk').click();
    expect((await exported()).config.social?.fallbackFonts ?? []).toEqual([]);
  });

  it('shows and hands out results', async () => {
    await page.context().grantPermissions(['clipboard-read', 'clipboard-write']).catch(() => undefined);
    await page.getByRole('button', { name: 'Try the example' }).click();
    await page.getByAltText('YouTube cover').waitFor();
    await picker().selectOption('1');
    await page.getByAltText('Share image for Dialling in').waitFor();
    await label('Show the part every device keeps visible').uncheck();
    expect(await page.locator('.cover .safe').count()).toBe(0);
    await page.getByRole('tab', { name: 'Code' }).click();
    await picker().selectOption('2');
    await page.getByRole('heading', { name: 'Tags for the <head> of /shop/house-blend' }).waitFor();
    for (const name of ['Copy Tags for the <head> of /shop/house-blend', 'Copy Colours as CSS variables', 'Copy Colours for Tailwind CSS 4', 'Copy Colours as design tokens']) {
      await button(name).click();
      await page.getByText(/^(Copied\.|Your browser blocked copying)/).waitFor();
    }
    await page.getByRole('tab', { name: 'All files' }).click();
    const row = (name: string) => page.locator('.files li', { has: page.getByText(name, { exact: true }) });
    await row('og/index.png').waitFor();
    for (const name of ['og/index.png', 'site.webmanifest']) {
      const [download] = await Promise.all([page.waitForEvent('download'), row(name).getByRole('button', { name: /^Download/ }).click()]);
      expect(download.suggestedFilename()).toBe(name.split('/').pop());
    }
    await row('favicon-16x16.png').getByLabel(/Replace/).setInputFiles(file('16.png', await square(16)));
    await page.getByText('favicon-16x16.png is now yours.').waitFor();
    await row('favicon-16x16.png').getByRole('button', { name: /Undo replace/ }).click();
    await page.getByText('favicon-16x16.png is generated again.').waitFor();
    expect(Object.keys(unzipSync(await save('Download everything'))).length).toBeGreaterThan(30);
    await page.getByRole('tab', { name: 'Checks' }).click();
    await page.getByText('No problems found.').waitFor();
    await page.getByRole('tab', { name: 'Previews' }).click();
    await page.getByText('Pages (3)').click();
    for (let i = 0; i < 3; i++) await page.locator('.page').nth(i).locator('summary').first().click();
    await firstPage().getByLabel(/^Description/).fill('');
    await page.getByRole('tab', { name: /Checks 1/ }).click();
    await button('Go to setting').click();
  });

  it('does not bring a project back that was deleted just after an edit', async () => {
    await addLogo();
    await menu();
    await label('Project name').fill('Gone for good');
    // The pause before saving ends while the question is still open.
    page.once('dialog', (dialog) => void setTimeout(() => void dialog.accept(), 1000));
    await button('Delete project').click();
    await expect.poll(() => page.locator('.menu > summary').textContent()).toBe('Untitled');
    await page.waitForTimeout(600);
    await page.reload();
    await page.getByLabel('Add your logo').waitFor();
    expect(await page.locator('.menu > summary').textContent()).toBe('Untitled');
  });

  it('keeps, switches, moves and deletes projects', async () => {
    await addLogo();
    await menu();
    await label('Project name').fill('???');
    const [download] = await Promise.all([page.waitForEvent('download'), button('Export project').click()]);
    expect(download.suggestedFilename()).toBe('project.mocha-og.zip');
    await label('Project name').fill('One');
    await button('New project').click();
    await label('Import project').setInputFiles(file('mini.json', '{"site":{"name":"Two","url":"https://b.example"},"logo":"x.svg"}'));
    await page.getByText('Project imported.').waitFor();
    await label('Open project').selectOption({ label: 'One' });
    await page.getByAltText('Share image for Home').waitFor();
    const answers = ['dismiss', 'accept', 'accept'] as const;
    for (const [i, answer] of answers.entries()) {
      page.once('dialog', (dialog) => void dialog[answer]());
      await button('Delete project').click();
      await expect.poll(() => page.locator('.menu > summary').textContent()).toBe(['One', 'Two', 'Untitled'][i]);
    }
    await menu();
    await page.reload();
    await page.getByLabel('Add your logo').waitFor();
    await page.locator('.brand').click();
    await page.getByLabel('Add your logo').waitFor();
    await openAll('#about');
    expect(await page.getByText('Apps keep a copy and only look again').isVisible()).toBe(true);
  });

  it('checks a site and gives it back fixed', async () => {
    const html = (title: string, extra = '') => `<!doctype html><html lang="en"><head><title>${title}</title>${extra}</head><body></body></html>`;
    await button('Check and fix').click();
    await page.getByText('Check a live address instead').click();
    await label('Or paste the HTML of one page').fill(html('Pasted'));
    await button('Check this page').click();
    await page.getByText('1 page.').waitFor();
    await button('Go to the studio').click();
    await addLogo();
    await button('Check and fix').click();
    // The page is still there, and now it can be fixed.
    await page.getByRole('heading', { name: 'With mocha-og' }).waitFor();
    const site = zipSync({ 'index.html': strToU8(html('Home', '<meta property="og:title" content="Mine">')), '404.html': strToU8(html('Gone')), 'old.html': strToU8('<!doctype html><meta http-equiv="refresh" content="0;url=/"><title>Old</title>'), 'favicon.svg': strToU8('theirs'), 'icon-192.png': strToU8('a'), 'icon-512.png': strToU8('b'), 'apple-touch-icon.png': strToU8('c'), 'sitemap.xml': strToU8('<urlset/>') });
    await label('Add HTML files or a zip of your site').setInputFiles(file('site.zip', site));
    await picker().selectOption('404.html');
    await page.getByText('only its icon matters').first().waitFor();
    await page.getByText("Kept the site's own sitemap.xml").waitFor();
    await page.getByText('Replace it with mine').click();
    await page.getByText('Keep what is there').click();
    await page.getByText('What happens to each page').click();
    await expect.poll(() => page.locator('table').innerText()).toMatch(/404\.html\s+Will change\s+Icons only[\s\S]*index\.html\s+Will change\s+Keeps its own og:title[\s\S]*old\.html\s+Left alone\s+Because it is a redirect/);
    await page.getByLabel(/^Overwrite 4 files the site already has \(.*…\)$/).check();
    const fixed = unzipSync(await save('Download the fixed site'));
    expect(strFromU8(fixed['favicon.svg']!)).toContain('<svg');
    expect(strFromU8(fixed['sitemap.xml']!)).toContain('mocha-og');
    await button('Studio').click();
    await page.getByAltText('Share image for Home').waitFor();
    await page.setViewportSize({ width: 390, height: 800 });
    await button('Settings').click();
    await page.getByLabel('Settings').getByText('Logo', { exact: true }).waitFor();
    await button('Results').click();
    await page.getByAltText('Share image for Home').waitFor();
  });

  // Keep this last.
  it('has a test for every control', () => {
    // These belong to messages that other tests bring up: fonts, tabs and reminder.
    const elsewhere = ['button Load that version', 'button Keep this one', 'button Export it now', 'button Hide this'];
    expect(there.size).toBeGreaterThan(90);
    expect([...there].filter((name) => !used.has(name) && !elsewhere.includes(name)).sort()).toEqual([]);
  });
});
