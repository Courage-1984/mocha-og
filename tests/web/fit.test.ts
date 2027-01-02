import { expect, it } from 'vitest';
import { page, studio } from './setup.js';

studio(() => {
  it('shows the project name in full on phones, in a header of two rows, with links large enough to tap', async () => {
    await page.getByRole('button', { name: 'Try the example' }).click();
    await page.getByAltText('YouTube cover').waitFor();
    for (const width of [320, 360, 380, 381, 390, 412, 430]) {
      await page.setViewportSize({ width, height: 800 });
      const name = await page.evaluate(() => {
        const box = document.querySelector('.menu > summary')!;
        const text = box.querySelector('span') ?? box;
        return { hidden: text.scrollWidth - text.clientWidth, header: document.querySelector('header')!.offsetHeight };
      });
      expect(name.hidden, `hidden part of the name at ${width}`).toBeLessThanOrEqual(0);
      expect(name.header, `header at ${width}`).toBeLessThan(115);
      const last = await page.getByRole('tab', { name: 'Checks' }).evaluate((tab) => tab.getBoundingClientRect().right - innerWidth);
      // Letters are a few pixels wider on some systems, so there has to be room to spare.
      expect(last, `the last tab against the edge at ${width}`).toBeLessThanOrEqual(-16);
    }
    await page.getByRole('button', { name: 'Settings', exact: true }).click();
    const small = await page.evaluate(() => {
      document.querySelectorAll('details').forEach((d) => (d.open = true));
      return [...document.querySelectorAll('summary, button, select, .drop')].filter((e) => e.checkVisibility() && e.getBoundingClientRect().height < 32).map((e) => e.textContent);
    });
    expect(small).toEqual([]);
  });

  it('shortens a long project name with dots instead of cutting it off', async () => {
    await page.getByRole('button', { name: 'Try the example' }).click();
    await page.locator('.menu > summary').click();
    await page.getByLabel('Project name').fill('A very long project name that cannot possibly fit in there');
    const styles = await page.evaluate(() => {
      const text = document.querySelector('.menu > summary span')!;
      return { dots: getComputedStyle(text).textOverflow, flex: getComputedStyle(text).display, cut: text.scrollWidth > text.clientWidth };
    });
    expect(styles).toEqual({ dots: 'ellipsis', flex: 'block', cut: true });
  });
});
