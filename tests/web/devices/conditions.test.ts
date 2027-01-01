import AxeBuilder from '@axe-core/playwright';
import { devices } from 'playwright';
import { expect, it } from 'vitest';
import { addLogo, file, openIn, page, square, studio } from '../setup.js';
import { looksRight } from './layout.js';

const example = async () => {
  await page.getByRole('button', { name: 'Try the example' }).click();
  await page.getByAltText('YouTube cover').waitFor({ state: 'attached' });
};
const openAll = () => page.evaluate(() => document.querySelectorAll<HTMLDetailsElement>('.settings details').forEach((d) => (d.open = true)));
const axe = async (where: string) => {
  const { violations } = await new AxeBuilder({ page: page as never }).exclude('.browser').analyze();
  expect(violations.map((v) => `${where}: ${v.id} ${v.nodes[0]!.target}`)).toEqual([]);
};

studio(() => {
  it('stays usable in high contrast, where the browser takes over the colours', async () => {
    await openIn({ forcedColors: 'active', viewport: { width: 1300, height: 900 } });
    await example();
    await openAll();
    await looksRight('high contrast');
    const seen = await page.evaluate(() => {
      const look = (e: Element) => { const s = getComputedStyle(e); return [s.backgroundColor, s.borderTopColor, s.borderBottomWidth, s.borderBottomColor, s.outlineStyle, s.outlineColor, s.fontWeight].join(); };
      const pair = (on: string, off: string) => look(document.querySelector(on)!) !== look(document.querySelector(off)!);
      return {
        choice: pair('.choice :checked + span', '.choice input:not(:checked) + span'), look: pair('.looks :checked ~ .look', '.looks input:not(:checked) ~ .look'), tab: pair('.tabs [aria-selected=true]', '.tabs [aria-selected=false]'),
        place: pair('nav [aria-current]', 'nav button:not([aria-current])'),
        drawings: getComputedStyle(document.querySelector('.look.bold')!).backgroundColor, swatch: getComputedStyle(document.querySelector('.swatch')!).backgroundColor,
      };
    });
    expect(seen).toMatchObject({ choice: true, look: true, tab: true, place: true });
    // Colours that carry meaning keep it: the small drawings and the colours found in the logo.
    expect(seen.drawings).toBe('rgb(124, 74, 45)');
    expect(seen.swatch).toMatch(/^rgb\((?!255, 255, 255|0, 0, 0)/);
  });

  it('moves nothing when people asked for less movement', async () => {
    await openIn({ reducedMotion: 'reduce' });
    await page.getByLabel('Add your logo').setInputFiles(file('l.png', await square(600)));
    for (let i = 0; i < 10; i++) {
      expect(await page.evaluate(() => document.getAnimations().length)).toBe(0);
      await page.waitForTimeout(100);
    }
  });

  it('grows with the letter size someone chose in the browser', async () => {
    for (const viewport of [{ width: 1300, height: 900 }, { width: 390, height: 800 }]) {
      await openIn({ viewport });
      await example();
      const size = () => page.evaluate(() => parseFloat(getComputedStyle(document.querySelector('.results h2')!).fontSize));
      const before = await size();
      // The size in the browser's settings is what "medium" and percentages start from.
      expect(await page.evaluate(() => [...document.styleSheets].flatMap((s) => [...s.cssRules]).filter((r): r is CSSStyleRule => r instanceof CSSStyleRule && r.selectorText === ':root').map((r) => r.style.fontSize).filter(Boolean))).toEqual(['100%']);
      await page.evaluate(() => { document.documentElement.style.fontSize = '150%'; });
      expect(await size()).toBeCloseTo(before * 1.5, 1);
      await looksRight(`large letters at ${viewport.width}`);
      if (viewport.width < 900) await page.getByRole('button', { name: 'Settings', exact: true }).click();
      await openAll();
      await looksRight(`large letters in the settings at ${viewport.width}`);
    }
  });

  it('keeps what you typed, and your place, when you turn the phone', async () => {
    const phone = devices['iPhone 17']!;
    const { userAgent: _, defaultBrowserType: __, ...options } = phone;
    await openIn(options);
    await addLogo();
    await page.getByRole('button', { name: 'Settings', exact: true }).tap();
    await page.getByRole('heading', { name: 'Pages (1)' }).tap();
    await page.locator('.page > summary').first().tap();
    const title = page.locator('.page').first().getByLabel(/^Title/);
    await title.fill('Half a sen');
    const { width, height } = options.viewport!;
    for (const viewport of [{ width: height, height: width }, { width, height }]) {
      await page.setViewportSize(viewport);
      expect(await title.inputValue()).toBe('Half a sen');
      expect(await title.evaluate((e) => e === document.activeElement)).toBe(true);
      await looksRight(`turned to ${viewport.width}`, { touch: true });
    }
    await title.fill('Half a sentence');
    await page.getByRole('button', { name: 'Results', exact: true }).tap();
    await page.getByAltText('Share image for Half a sentence').waitFor();
  });

  it('can be used with the keyboard alone, and always shows where you are', async () => {
    const lost = (where: string) => page.evaluate(async (where) => {
      // WebKit scrolls to the place a moment later.
      for (let i = 0; i < 3; i++) await new Promise((done) => requestAnimationFrame(done));
      const e = document.activeElement!;
      if (e === document.body) return '';
      const marked = [e, e.closest('label'), e.closest('.drop'), e.nextElementSibling].some((x) => x && getComputedStyle(x).outlineStyle !== 'none' && parseFloat(getComputedStyle(x).outlineWidth) >= 2);
      const { top, bottom } = (e.closest('label') ?? e).getBoundingClientRect();
      const label = e.closest('label') ?? document.querySelector(`label[for="${e.id}"]`);
      const name = `${where}: ${e.tagName} ${(e as HTMLInputElement).type ?? ''} "${(e.getAttribute('aria-label') ?? label?.textContent ?? e.textContent ?? '').trim().slice(0, 30)}"`;
      return !marked ? `${name} has no mark` : bottom < 0 || top > innerHeight ? `${name} is off the screen` : '';
    }, where);
    await page.getByRole('button', { name: 'Try the example' }).waitFor();
    const found = new Set<string>();
    const tab = async (times: number, where: string) => { for (let i = 0; i < times; i++) { await page.keyboard.press('Tab'); const problem = await lost(where); if (problem) found.add(problem); } };
    await tab(18, 'the first screen');
    await page.getByRole('button', { name: 'Try the example' }).focus();
    await page.keyboard.press('Enter');
    await page.getByAltText('YouTube cover').waitFor();
    await openAll();
    await page.locator('.brand').focus();
    await tab(75, 'the studio');
    expect([...found]).toEqual([]);
    // Choices change with the arrows, sections open with Enter.
    await page.locator('.looks input:checked').first().focus();
    await page.keyboard.press('ArrowRight');
    expect(await page.locator('.looks input:checked').first().evaluate((e) => e.closest('label')!.textContent)).toBe('Centred');
    await page.locator('.menu > summary').focus();
    await page.keyboard.press('Enter');
    await page.getByLabel('Project name').waitFor();
  });

  it('shows the same day everywhere, whatever the clock says', async () => {
    for (const timezoneId of ['Pacific/Kiritimati', 'Pacific/Pago_Pago']) {
      await openIn({ timezoneId, locale: 'de-DE' });
      await example();
      const text = await page.getByRole('tab', { name: 'Code' }).click().then(() => page.locator('.picker select').selectOption('1')).then(() => page.locator('.code pre').first().textContent());
      expect(text).toContain('"datePublished": "2026-03-04"');
    }
  });

  it('shows something useful on a slow connection, before the studio has arrived', async () => {
    await openIn({}, async (context) => context.route(/\.(js|wasm|woff2?)$/, async (route) => { await new Promise((done) => setTimeout(done, 1500)); await route.continue().catch(() => undefined); }));
    await page.getByRole('heading', { name: 'One logo in, every icon and share image out' }).waitFor({ timeout: 1400 });
    await page.getByText('Are my files uploaded anywhere?').waitFor();
    await example();
  });

  it('has no accessibility problems on a phone, in either theme', async () => {
    const { userAgent: _, defaultBrowserType: __, ...options } = devices['Pixel 7']!;
    for (const colorScheme of ['light', 'dark'] as const) {
      await openIn({ ...options, colorScheme, reducedMotion: 'reduce' });
      await page.getByRole('button', { name: 'Try the example' }).waitFor();
      await axe(`first screen, ${colorScheme}`);
      await example();
      await axe(`results, ${colorScheme}`);
      await page.getByRole('button', { name: 'Settings', exact: true }).click();
      await openAll();
      await page.getByLabel('Address on the site').first().waitFor();
      await axe(`settings, ${colorScheme}`);
    }
  });
});
