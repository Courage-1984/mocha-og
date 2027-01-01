import { expect, it } from 'vitest';
import { addLogo, allow, file, LOGO, menu, page, studio } from './setup.js';

studio(() => {
  it('keeps a price as it is typed, with a point or a comma', async () => {
    await addLogo();
    await page.getByText('Pages (1)').click();
    await page.locator('.page summary').first().click();
    await page.locator('.page').getByText('Product', { exact: true }).click();
    const price = page.getByLabel('Price');
    for (const [typed, amount] of [['12.05', '12.05'], ['12,50', '12.5'], ['1,200', '1200']] as const) {
      await price.fill('');
      await price.pressSequentially(typed);
      expect(await price.inputValue()).toBe(typed);
      await page.getByLabel('Currency').fill('USD');
      await page.getByRole('tab', { name: 'Code' }).click();
      await page.getByText(`"price": ${amount},`).waitFor();
    }
    await price.fill('about ten');
    await page.getByText('Use numbers only, such as 12.50').waitFor();
  });

  it('undoes one removal without losing later edits or changing project', async () => {
    await addLogo();
    await page.getByText('Pages (1)').click();
    await page.getByRole('button', { name: 'Add a page' }).click();
    await page.locator('.page').nth(1).locator('summary').first().click();
    await page.locator('.page').nth(1).getByRole('button', { name: 'Remove page' }).click();
    await page.getByLabel('Name', { exact: true }).fill('Typed later');
    await page.getByRole('button', { name: 'Undo', exact: true }).click();
    await page.getByText('Pages (2)').waitFor();
    expect(await page.getByLabel('Name', { exact: true }).inputValue()).toBe('Typed later');
    await page.locator('.page').nth(1).locator('summary').first().click();
    await page.locator('.page').nth(1).getByRole('button', { name: 'Remove page' }).click();
    await page.getByRole('button', { name: 'Undo', exact: true }).waitFor();
    await menu();
    await page.getByRole('button', { name: 'New project' }).click();
    expect(await page.getByRole('button', { name: 'Undo', exact: true }).count()).toBe(0);
  });

  it('does not pile up empty projects', async () => {
    await addLogo();
    await menu();
    await page.getByLabel('Project name').fill('Real one');
    for (let i = 0; i < 3; i++) {
      await page.getByRole('button', { name: 'New project' }).click();
      await page.waitForTimeout(500);
    }
    expect(await page.getByLabel('Open project').locator('option').allInnerTexts()).toEqual(['Real one', 'Untitled']);
    await page.reload();
    await page.getByAltText('Share image for Home').waitFor();
  });

  it('says in plain words what is missing, and waits for both halves of a question', async () => {
    await addLogo();
    await page.getByText('Pages (1)').click();
    await page.locator('.page summary').first().click();
    await page.getByRole('button', { name: 'Add a question' }).click();
    await page.getByLabel('Question 1', { exact: true }).fill('Do you ship?');
    await page.waitForTimeout(600);
    expect(await page.locator('.notice').count()).toBe(0);
    await page.locator('.page').getByLabel(/^Title/).fill('');
    await page.getByText('Page 1: the title is empty.').waitFor();
  });

  it('recovers when the drawing engine cannot be loaded at first', async () => {
    allow(/worker|Failed to load|ERR_|script/i);
    await page.route(/\/assets\/worker-/, (route) => route.abort());
    await page.reload();
    await page.getByLabel('Add your logo').setInputFiles(file('mark.svg', LOGO));
    await page.getByText('The drawing engine stopped.').first().waitFor();
    await page.unroute(/\/assets\/worker-/);
    await page.getByLabel('Name', { exact: true }).fill('Second try');
    await page.getByAltText('Share image for Home').waitFor();
  });

  it('opens again after a version that saved an emptied list of profile links as text', async () => {
    await addLogo();
    await expect.poll(() => page.evaluate(() => new Promise((done) => {
      const open = indexedDB.open('mocha-og', 1);
      open.onsuccess = () => {
        const store = open.result.transaction('projects', 'readwrite').objectStore('projects');
        store.getAll().onsuccess = ({ target }) => {
          const [project] = (target as IDBRequest).result;
          if (project) store.put({ ...project, config: { ...project.config, organization: { sameAs: '' } } });
          done(Boolean(project));
        };
      };
    }))).toBe(true);
    await page.reload();
    await page.getByRole('heading', { name: 'Organisation' }).click();
    expect(await page.getByLabel('Profile links, one per line').inputValue()).toBe('');
  });
});
