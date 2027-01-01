import AxeBuilder from '@axe-core/playwright';
import { expect, it } from 'vitest';
import { menu, page, studio } from './setup.js';

/** Each theme sits in a test file of its own, so that they run at the same time. */
export const access = (colorScheme: 'light' | 'dark') => studio(() => {
  it(`has no accessibility problems in the ${colorScheme} theme and works from the keyboard`, async () => {
    await page.emulateMedia({ colorScheme, reducedMotion: 'reduce' });
    const scan = async (where: string) => {
      const { violations } = await new AxeBuilder({ page: page as never }).exclude('.browser').analyze();
      expect(violations.map((v) => `${where} ${colorScheme}: ${v.id} ${v.nodes[0]!.target}`)).toEqual([]);
    };
    await page.getByRole('button', { name: 'Try the example' }).waitFor();
    await scan('welcome');
    await page.getByRole('button', { name: 'Try the example' }).focus();
    await page.keyboard.press('Enter');
    await page.getByAltText('YouTube cover').waitFor();
    await page.evaluate(() => document.querySelectorAll('details').forEach((d) => { if (!d.classList.contains('menu')) d.open = true; }));
    for (const tab of ['Previews', 'All files', 'Code', 'Checks']) {
      await page.getByRole('tab', { name: tab }).click();
      if (tab === 'All files') await page.locator('.files li').first().waitFor();
      await scan(tab);
    }
    await page.keyboard.press('ArrowRight');
    expect(await page.getByRole('tab', { name: 'Previews' }).getAttribute('aria-selected')).toBe('true');
    await menu();
    await scan('menu');
    await menu();
    await page.getByRole('button', { name: 'Check and fix' }).click();
    await scan('check');
    await page.getByLabel('Or paste the HTML of one page').fill('<!doctype html><html><head><title>Hi</title></head><body></body></html>');
    await page.getByRole('button', { name: 'Check this page' }).click();
    await page.getByRole('heading', { name: 'With mocha-og' }).waitFor();
    await page.getByText('What happens to each page').click();
    await scan('checked');
    await page.getByRole('button', { name: 'Studio' }).click();
    for (const width of [320, 390, 768, 1300]) {
      await page.setViewportSize({ width, height: 800 });
      expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), `sideways scroll at ${width}`).toBeLessThanOrEqual(0);
    }
  });
});
