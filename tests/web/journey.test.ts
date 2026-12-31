import { unzipSync } from 'fflate';
import { expect, it } from 'vitest';
import { addLogo, file, menu, page, save, square, studio } from './setup.js';

studio(() => {
  it('goes from a logo to a download, and is still there after a reload', async () => {
    await addLogo();
    await page.getByLabel('Name', { exact: true }).fill('Green Dot');
    await page.getByLabel('Web address').fill('https://green.example/app');
    await page.getByText('Share images', { exact: true }).click();
    await page.getByText('Bold', { exact: true }).click();
    await page.getByText('green.example', { exact: true }).first().waitFor();
    const files = unzipSync(await save('Download everything'));
    expect(Object.keys(files)).toEqual(expect.arrayContaining(['public/favicon.ico', 'public/og/index.png', 'public/social/youtube.png', 'head/index.html', 'tokens/tokens.css']));
    expect(Buffer.from(files['head/index.html']!).toString()).toContain('https://green.example/app/og/index.png');
    await page.waitForTimeout(700);
    await page.reload();
    await page.getByAltText('Share image for Home').waitFor();
    expect(await page.getByLabel('Name', { exact: true }).inputValue()).toBe('Green Dot');
  });

  it('replaces a file, refuses a wrong size and can undo', async () => {
    await addLogo();
    await page.getByRole('tab', { name: 'All files' }).click();
    const row = page.locator('.files li', { has: page.getByText('apple-touch-icon.png', { exact: true }) });
    await row.locator('input[type=file]').setInputFiles(file('wrong.png', await square(100)));
    await page.getByText('apple-touch-icon.png must be 180 × 180 pixels, but wrong.png is 100 × 100.').waitFor();
    await row.locator('input[type=file]').setInputFiles(file('right.png', await square(180)));
    await row.getByText('yours').waitFor();
    expect(Buffer.from(unzipSync(await save('Download everything'))['public/apple-touch-icon.png']!)).toEqual(await square(180));
    await row.getByRole('button', { name: 'Undo replace' }).click();
    await row.getByText('yours').waitFor({ state: 'detached' });
  });

  it('adds, edits, undoes and keeps separate projects', async () => {
    await addLogo();
    await page.getByText('Pages (1)').click();
    await page.getByRole('button', { name: 'Add a page' }).click();
    await page.getByText('Pages (2)').waitFor();
    await page.locator('.page').nth(1).locator('summary').first().click();
    await page.locator('.page').nth(1).getByText('Article', { exact: true }).click();
    await page.locator('.page').nth(1).getByLabel('Published').fill('2026-01-02');
    await page.locator('.page').nth(1).getByRole('button', { name: 'Remove page' }).click();
    await page.getByText('Pages (1)').waitFor();
    await page.getByRole('button', { name: 'Undo', exact: true }).click();
    await page.getByText('Pages (2)').waitFor();
    await menu();
    await page.getByLabel('Project name').fill('First');
    await page.getByRole('button', { name: 'New project' }).click();
    await page.getByRole('button', { name: 'Try the example' }).waitFor();
    await page.getByLabel('Open project').selectOption({ label: 'First' });
    await page.getByText('Pages (2)').waitFor();
  });
});
