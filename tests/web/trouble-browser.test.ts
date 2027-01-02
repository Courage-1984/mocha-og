import { strToU8, unzipSync, zipSync } from 'fflate';
import { expect, it } from 'vitest';
import { imageSize } from '../../src/pixels.js';
import { LOGO, addLogo, allow, file, menu, openIn, page, save, square, studio } from './setup.js';

const title = () => page.locator('.page').first().getByLabel(/^Title/);
async function openPage() {
  await page.getByText(/^Pages \(/).click();
  await page.locator('.page summary').first().click();
  await title().waitFor();
}
/** Start again with something changed in the page before its own code runs. */
async function restart(change: () => void) {
  await page.addInitScript(change);
  await page.reload();
}
/** Put code in front of the worker, which init scripts cannot reach. */
async function changeWorker(code: string) {
  await page.route(/\/assets\/worker-[\w-]+\.js$/, async (route) => {
    const answer = await route.fetch().catch(() => undefined);
    if (!answer) return; // The test was over before the worker arrived.
    await route.fulfill({ response: answer, body: `${code}\n${await answer.text()}` });
  });
  await page.reload();
}
/** The saved projects. Can also give each another count of saves, or delete them all, as another tab would. */
const records = (change?: { saves?: number } | 'delete') => page.evaluate((change) => new Promise<any[]>((resolve) => {
  indexedDB.open('mocha-og', 1).onsuccess = ({ target }) => {
    const db = (target as IDBOpenDBRequest).result;
    const store = db.transaction('projects', 'readwrite').objectStore('projects');
    store.getAll().onsuccess = ({ target }) => {
      const all = (target as IDBRequest).result;
      for (const project of all) {
        if (change === 'delete') store.delete(project.id);
        else if (change) store.put({ ...project, ...change });
      }
      store.transaction.oncomplete = () => { db.close(); resolve(all.map((project: any) => ({ ...project, files: undefined }))); };
    };
  };
}), change);

studio(() => {
  it('works without being able to save, and says so where you can see it', async () => {
    allow(/./);
    await restart(() => { IDBFactory.prototype.open = () => { const request = {} as IDBOpenDBRequest; setTimeout(() => (request as never as { onerror(): void }).onerror()); return request; }; });
    await addLogo();
    await page.getByText('This project is not being saved.').waitFor();
    await menu();
    await page.getByText('This browser is not letting the page save').waitFor();
    expect(Object.keys(unzipSync(await save('Export project')))).toContain('logo/mark.svg');
    expect(Object.keys(unzipSync(await save('Export it now')))).toContain('logo/mark.svg');
    await page.evaluate(() => dispatchEvent(new Event('focus')));
    page.once('dialog', (dialog) => void dialog.accept());
    await page.getByRole('button', { name: 'Delete project' }).click();
    await page.getByLabel('Add your logo').waitFor();
  });

  it('says so when the storage is full, and carries on when there is room again', async () => {
    allow(/./);
    await page.evaluate(() => {
      const put = IDBObjectStore.prototype.put;
      IDBObjectStore.prototype.put = function () { this.transaction.abort(); return {} as IDBRequest<IDBValidKey>; };
      (window as never as { room(): void }).room = () => { IDBObjectStore.prototype.put = put; };
    });
    await addLogo();
    await page.getByText('This project is not being saved.').waitFor();
    expect(await records()).toEqual([]);
    await page.evaluate(() => (window as never as { room(): void }).room());
    await openPage();
    await title().fill('Saved after all');
    await page.getByText('This project is not being saved.').waitFor({ state: 'detached' });
    expect((await records())[0].config.pages[0].title).toBe('Saved after all');
  });

  it('works when the browser blocks its small memory', async () => {
    await restart(() => { for (const name of ['getItem', 'setItem'] as const) { const real = Storage.prototype[name]; Storage.prototype[name] = function (this: Storage, ...values: [string, string]) { if (this === localStorage) throw new DOMException('no', 'SecurityError'); return (real as Function).apply(this, values); } as never; } Object.defineProperty(navigator, 'vendor', { get: () => 'Apple Computer, Inc.' }); });
    await addLogo();
    await page.getByText('Keep a copy of this project.').waitFor();
    await expect.poll(async () => (await records()).length).toBe(1);
    await page.reload();
    await page.getByAltText('Share image for Home').waitFor();
  });

  it('saves at once when you leave the page', async () => {
    await addLogo();
    await openPage();
    await page.evaluate(() => {
      const field = document.querySelector<HTMLInputElement>('.page input[id]')!;
      field.value = '/left';
      field.dispatchEvent(new Event('input', { bubbles: true }));
      return new Promise((done) => requestAnimationFrame(() => setTimeout(() => {
        for (const state of ['visible', 'hidden']) { Object.defineProperty(document, 'visibilityState', { value: state, configurable: true }); document.dispatchEvent(new Event('visibilitychange')); }
        setTimeout(done, 100);
      }, 30)));
    });
    expect((await records())[0].config.pages[0].path).toBe('/left');
  });

  it('opens projects from before it counted saves, and notices when one is gone', async () => {
    await addLogo();
    await expect.poll(async () => (await records()).length).toBe(1);
    await page.waitForTimeout(500);
    await records({ saves: undefined });
    await page.reload();
    await page.getByAltText('Share image for Home').waitFor();
    await page.evaluate(() => dispatchEvent(new Event('focus')));
    await openPage();
    expect(await page.getByText('changed in another tab').count()).toBe(0);
    await title().fill('Newer');
    await expect.poll(async () => (await records())[0]).toMatchObject({ saves: 1, config: { pages: [{ title: 'Newer' }] } });
    // Another tab saves it and then deletes it, before this one has chosen.
    await records({ saves: 9 });
    await page.evaluate(() => dispatchEvent(new Event('focus')));
    await page.getByRole('button', { name: 'Load that version' }).waitFor();
    await records('delete');
    await page.getByRole('button', { name: 'Load that version' }).click();
    await page.getByRole('button', { name: 'Load that version' }).waitFor({ state: 'detached' });
    await expect.poll(async () => (await records()).length).toBe(1);
  });

  it('puts an undone removal back only in the project it came from', async () => {
    await addLogo();
    await openPage();
    await page.getByRole('button', { name: 'Remove page' }).click();
    const undo = await page.getByRole('button', { name: 'Undo' }).elementHandle();
    await page.evaluate((button) => {
      const all = [...document.querySelectorAll('button')];
      all.find((b) => b.textContent === 'New project')!.click();
      (button as HTMLElement).click();
    }, undo);
    await page.getByLabel('Add your logo').waitFor();
    await page.waitForTimeout(600);
    expect(await records()).toHaveLength(1);
  });

  it('tells you when copying is blocked', async () => {
    await restart(() => { Object.defineProperty(navigator, 'clipboard', { value: { writeText: () => Promise.reject(new DOMException('no', 'NotAllowedError')) } }); });
    await addLogo();
    await page.getByRole('tab', { name: 'Code' }).click();
    await page.getByRole('button', { name: 'Copy Colours as CSS variables' }).click();
    await page.getByText('Your browser blocked copying. Select the text instead.').waitFor();
  });

  it('draws on the page where workers cannot, as in older Safari', async () => {
    allow(/./);
    await changeWorker('delete self.OffscreenCanvas;');
    await page.getByLabel('Add your logo').setInputFiles(file('l.png', await square(600)));
    await page.getByAltText('Share image for Home').waitFor();
    await openPage();
    await page.getByLabel('Add a picture to the card').setInputFiles(file('p.png', await square(900)));
    await page.getByAltText('Picture on the card').waitFor();
    const files = unzipSync(await save('Download everything'));
    expect(imageSize(files['public/og/index.jpg']!)).toEqual({ type: 'jpeg', width: 1200, height: 630 });
    await page.evaluate(() => { HTMLCanvasElement.prototype.toBlob = (done) => done(null); });
    await title().fill('Cannot be saved as a picture');
    await page.getByText('this browser could not save the picture').first().waitFor();
    await page.getByLabel('Change logo').setInputFiles(file('broken.png', (await square(600)).subarray(0, 60)));
    await page.getByText('the picture is damaged').first().waitFor();
  });

  it('starts its engine again after a crash in the middle of a download', async () => {
    allow(/./);
    await changeWorker(`{ const send = self.postMessage.bind(self); let crashed = false; self.postMessage = (m, ...rest) => {
      if (crashed || !(m.result instanceof Uint8Array)) return send(m, ...rest);
      send({ id: m.id, error: 'unreachable', broken: true });
    }; }`);
    await page.getByRole('button', { name: 'Check and fix' }).click();
    await page.getByLabel('Or paste the HTML of one page').fill('<!doctype html><title>Hi</title>');
    await page.getByRole('button', { name: 'Check this page' }).click();
    await page.getByText('1 page.').waitFor();
    await page.getByRole('button', { name: 'Studio', exact: true }).click();
    await addLogo();
    await page.getByRole('button', { name: 'Download everything' }).click();
    await page.getByText('unreachable').waitFor();
    await openPage();
    await title().fill('Still here');
    await page.getByAltText('Share image for Still here').waitFor();
    // Pages that were added for checking are gone with the old engine, so it asks for them.
    await page.getByRole('button', { name: 'Check and fix' }).click();
    await page.getByText('Add your pages again.').waitFor();
  });

  it('starts drawing after all when the connection was lost while the studio opened', async () => {
    allow(/./);
    let cut = true;
    let tries = 0;
    await openIn({}, (context) => context.route(/index_bg.*\.wasm/, (route) => { tries++; return cut ? route.abort('internetdisconnected') : route.continue(); }));
    await expect.poll(() => tries).toBe(1);
    await page.getByLabel('Add your logo').setInputFiles(file('mark.svg', LOGO));
    await page.getByText(/Could not load a part of the studio/).first().waitFor();
    cut = false;
    await openPage();
    await title().fill('Back again');
    await page.getByAltText('Share image for Back again').waitFor();
    await page.getByText(/Could not load a part of the studio/).first().waitFor({ state: 'detached' });
  });

  it('explains a lost connection, and picks up again', async () => {
    allow(/./);
    await page.getByRole('button', { name: 'Try the example' }).waitFor();
    await page.context().setOffline(true);
    await page.getByRole('button', { name: 'Try the example' }).click();
    await page.getByText('The example could not be loaded. Check your connection.').waitFor();
    await page.context().setOffline(false);
    await addLogo();
    await page.context().setOffline(true);
    await page.getByText('Share images', { exact: true }).click();
    await page.getByLabel('Font for titles').selectOption('fraunces');
    await page.getByText(/Font not found|Could not load/).first().waitFor();
    await page.context().setOffline(false);
    await page.getByLabel('Font for titles').selectOption('jetbrains-mono');
    await page.getByText(/Font not found|Could not load/).first().waitFor({ state: 'detached' });
    await page.getByLabel('Font for titles').selectOption('fraunces');
    await page.getByRole('tab', { name: 'All files' }).click();
    await page.locator('.files li').first().waitFor();
  });

  it('names an emoji it has no picture for', async () => {
    allow(/404/);
    await page.route('**/emoji/1f984.svg', (route) => route.fulfill({ status: 404 }));
    await addLogo();
    await openPage();
    await title().fill('A \u{1f984} came by');
    await page.getByRole('tab', { name: /Checks/ }).click();
    await page.getByText('No emoji picture for').waitFor();
  });

  it('downloads once for a double click, and survives a reload while it works', async () => {
    await page.getByRole('button', { name: 'Try the example' }).click();
    await page.getByAltText('Share image for Coffee').waitFor();
    const downloads: string[] = [];
    page.on('download', (d) => downloads.push(d.suggestedFilename()));
    await page.getByRole('button', { name: 'Download everything' }).dblclick();
    await page.getByText('Downloaded. Upload everything').waitFor();
    await page.waitForTimeout(500);
    expect(downloads).toEqual(['bean-there-assets.zip']);
    await page.getByRole('tab', { name: 'All files' }).click();
    await page.reload();
    await page.getByAltText('YouTube cover').waitFor();
  });

  it('keeps up with a project of 200 pages with long names', async () => {
    const pages = Array.from({ length: 200 }, (_, i) => ({ path: `/p/${i}`, title: `Page ${i} ${'with a very long name '.repeat(6)}`, description: 'D' }));
    await menu();
    await page.getByLabel('Import project').setInputFiles(file('p.zip', zipSync({ 'mocha-og.config.json': strToU8(JSON.stringify({ site: { name: 'Big', url: 'https://big.example' }, logo: 'l.svg', pages })), 'l.svg': LOGO })));
    const start = Date.now();
    await page.locator('.post img').waitFor({ timeout: 60_000 });
    // The page on screen does not wait for the other 199.
    expect(Date.now() - start).toBeLessThan(6000);
    await page.locator('.picker select').selectOption('150');
    await page.getByAltText(/^Share image for Page 150/).waitFor();
    expect(Date.now() - start).toBeLessThan(12_000);
    await page.getByText('Pages (200)').click();
    await page.locator('.page summary').first().click();
    await title().fill('Quick');
    await page.locator('.picker select').selectOption('0');
    await page.getByAltText('Share image for Quick').waitFor();
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
  });

  it('does not keep hold of pictures it no longer shows', async () => {
    await restart(() => {
      const [make, drop] = [URL.createObjectURL, URL.revokeObjectURL];
      const open = new Set<string>();
      Object.assign(window, { openUrls: open });
      URL.createObjectURL = (data) => { const url = make(data); open.add(url); return url; };
      URL.revokeObjectURL = (url) => { open.delete(url); drop(url); };
    });
    const count = () => page.evaluate(() => (window as never as { openUrls: Set<string> }).openUrls.size);
    await addLogo();
    await page.getByAltText('YouTube cover').waitFor();
    await openPage();
    await page.waitForTimeout(500);
    const before = await count();
    for (let i = 0; i < 200; i++) {
      await title().fill(`Edit ${i}`);
      if (i % 20 === 0) await page.getByAltText(`Share image for Edit ${i}`, { exact: true }).waitFor();
    }
    await page.getByAltText('Share image for Edit 199').waitFor();
    await expect.poll(count).toBeLessThanOrEqual(before + 2);
  });
});
