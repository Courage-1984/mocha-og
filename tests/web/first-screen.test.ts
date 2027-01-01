import { expect, it } from 'vitest';
import { addLogo, page, studio } from './setup.js';

studio(() => {
  it('explains itself without JavaScript, and steps aside once there is a logo', async () => {
    const html = await (await page.request.get(page.url())).text();
    expect(html).toMatch(/<h1>One logo in[\s\S]*<h2>What you get<\/h2>[\s\S]*<h2>Common questions<\/h2>/);
    expect(html).toMatch(/<title>mocha-og: [^<]{20,60}<\/title>/);
    expect(html).toContain('"@type": "WebApplication"');
    // From the first moment to the last there is exactly one heading: the plain page, then the studio.
    await page.addInitScript(() => {
      const seen: number[] = ((window as never as { seen: number[] }).seen = []);
      const look = () => { if (document.body?.querySelector('#about')) seen.push(document.querySelectorAll('h1').length); requestAnimationFrame(look); };
      look();
    });
    await page.reload();
    await page.getByRole('button', { name: 'Try the example' }).waitFor();
    expect(await page.evaluate(() => [...new Set((window as never as { seen: number[] }).seen)])).toEqual([1]);
    await page.getByRole('heading', { name: 'What you get' }).waitFor();
    const broken = await page.evaluate(async () => {
      const images = [...document.querySelectorAll<HTMLImageElement>('#about img')];
      images.forEach((image) => { image.loading = 'eager'; });
      return Promise.all(images.map((image) => image.decode().then(() => '', () => image.src))).then((list) => ({ count: list.length, failed: list.filter(Boolean) }));
    });
    expect(broken.failed).toEqual([]);
    expect(broken.count).toBeGreaterThanOrEqual(7);
    await addLogo();
    await page.getByRole('heading', { name: 'What you get' }).waitFor({ state: 'hidden' });
  });

  it('shows results first on a phone, with the settings one tap away', async () => {
    await page.setViewportSize({ width: 390, height: 844 });
    await addLogo();
    const card = (await page.getByAltText('Share image for Home').first().boundingBox())!;
    expect(card.y + card.height).toBeLessThan(844);
    await page.getByLabel('Name', { exact: true }).waitFor({ state: 'hidden' });
    await page.getByRole('button', { name: 'Settings', exact: true }).click();
    await page.getByLabel('Web address').fill('nope');
    await page.getByRole('button', { name: 'Results', exact: true }).click();
    await page.getByText('Web address: must be an http(s) URL').waitFor();
    await page.getByRole('button', { name: 'Go to setting' }).click();
    await page.getByLabel('Web address').fill('https://ok.example');
  });
});
