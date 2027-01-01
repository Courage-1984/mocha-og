import { expect, it } from 'vitest';
import { addLogo, menu, page, save, studio } from './setup.js';

const maker = async (vendor: string) => {
  const pretend = (v: string) => void Object.defineProperty(navigator, 'vendor', { get: () => v, configurable: true });
  await page.addInitScript(pretend, vendor);
  await page.evaluate(pretend, vendor);
};
const reminder = () => page.getByText('Keep a copy of this project.');

studio(() => {
  it('reminds people to export where the browser may delete their project, until they do', async () => {
    await maker('Apple Computer, Inc.');
    await page.getByRole('button', { name: 'Try the example' }).click();
    await page.getByAltText('YouTube cover').waitFor();
    expect(await reminder().count()).toBe(0);
    await menu();
    await page.getByText('can delete it after about a week').waitFor();
    await page.getByRole('button', { name: 'New project' }).click();
    await menu();
    expect(await reminder().count()).toBe(0);
    await addLogo();
    await reminder().waitFor();
    expect((await save('Export it now')).length).toBeGreaterThan(100);
    await reminder().waitFor({ state: 'detached' });
    await page.waitForTimeout(600);
    await page.reload();
    await page.getByAltText('Share image for Home').waitFor();
    expect(await reminder().count()).toBe(0);
  });

  it('can be hidden', async () => {
    await maker('Apple Computer, Inc.');
    await addLogo();
    await page.getByRole('button', { name: 'Hide this' }).click();
    await reminder().waitFor({ state: 'detached' });
  });

  it('does not bother people whose browser keeps projects', async () => {
    await maker('Google Inc.');
    await addLogo();
    expect(await reminder().count()).toBe(0);
    await menu();
    expect(await page.getByText('Saved in this browser only. Export a copy').count()).toBe(1);
  });
});
