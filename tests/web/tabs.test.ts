import { expect, it } from 'vitest';
import { addLogo, menu, page, studio } from './setup.js';

const rename = async (on: typeof page, name: string) => {
  await on.locator('.menu > summary').click();
  await on.getByLabel('Project name').fill(name);
  await on.locator('.menu > summary').click();
};
const stored = (on: typeof page) => on.evaluate(() => new Promise<string[]>((resolve) => {
  const open = indexedDB.open('mocha-og', 1);
  open.onsuccess = () => {
    const all = open.result.transaction('projects').objectStore('projects').getAll();
    all.onsuccess = () => { open.result.close(); resolve(all.result.map((p) => p.name).sort()); };
  };
}));

studio(() => {
  it('does not let one tab silently overwrite what another tab saved', async () => {
    await addLogo();
    await rename(page, 'First');
    await expect.poll(() => stored(page)).toEqual(['First']);
    const other = await page.context().newPage();
    await other.goto(page.url());
    await other.getByAltText('Share image for Home').waitFor();
    await rename(other, 'Second');
    await expect.poll(() => stored(page)).toEqual(['Second']);

    // The first tab still holds the old version. An edit there must not wipe out the new one.
    await rename(page, 'Third');
    await page.getByText('This project was changed in another tab').waitFor();
    await page.waitForTimeout(700);
    expect(await stored(page)).toEqual(['Second']);
    await page.getByRole('button', { name: 'Load that version' }).click();
    await expect.poll(() => page.locator('.menu > summary').textContent()).toBe('Second');

    // And the other way round: keeping this version is fine once it was a choice.
    await rename(page, 'Fourth');
    await expect.poll(() => stored(page)).toEqual(['Fourth']);
    await rename(other, 'Fifth');
    await other.getByRole('button', { name: 'Keep this one' }).click();
    await expect.poll(() => stored(page)).toEqual(['Fifth']);
  });

  it('notices a newer version as soon as you come back to the tab', async () => {
    await addLogo();
    await expect.poll(() => stored(page)).toEqual(['Untitled']);
    const other = await page.context().newPage();
    await other.goto(page.url());
    await other.getByAltText('Share image for Home').waitFor();
    await rename(other, 'Newer');
    await expect.poll(() => stored(page)).toEqual(['Newer']);
    await page.bringToFront();
    await page.evaluate(() => dispatchEvent(new Event('focus')));
    await page.getByRole('button', { name: 'Load that version' }).click();
    await expect.poll(() => page.locator('.menu > summary').textContent()).toBe('Newer');
  });

  it('saves the last edit even when you switch project straight after it', async () => {
    await addLogo();
    await rename(page, 'One');
    await expect.poll(() => stored(page)).toEqual(['One']);
    // In one go, so that it is faster than the pause before saving.
    await page.evaluate(async () => {
      const field = document.querySelector<HTMLInputElement>('#project-name')!;
      field.value = 'One, edited';
      field.dispatchEvent(new Event('input', { bubbles: true }));
      await new Promise((done) => setTimeout(done, 50));
      [...document.querySelectorAll('button')].find((b) => b.textContent === 'New project')!.click();
    });
    await expect.poll(() => stored(page)).toEqual(['One, edited']);
  });
});
