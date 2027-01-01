import { strToU8, zipSync } from 'fflate';
import { expect, it } from 'vitest';
import { addLogo, file, page, square, studio } from './setup.js';

const html = (head: string) => strToU8(`<!doctype html>\n<html lang="en"><head>${head}</head><body><script>window.ran = 1</script></body></html>\n`);

studio(() => {
  it('checks a site without a logo, and shows the pictures it really has', async () => {
    await page.getByRole('button', { name: 'Check and fix' }).click();
    const site = {
      'site/index.html': html('<title>Home</title><meta property="og:title" content="Come in"><link rel="canonical" href="https://a.example/"><meta property="og:image" content="https://a.example/img/share.png">'),
      'site/about.html': html('<title>Home</title><meta property="og:image" content="/gone.png">'),
      'site/img/share.png': new Uint8Array(await square(640)),
    };
    await page.getByLabel('Add HTML files or a zip of your site').setInputFiles(file('site.zip', zipSync(site)));
    await page.getByText('2 pages and 1 other file.').waitFor();
    // The page with the most problems comes first.
    expect(await page.getByLabel('Page', { exact: true }).inputValue()).toBe('about.html');
    await page.getByText('The share image has no full address').waitFor();
    await page.getByText('This picture is not among the files you added').waitFor();
    await page.getByText('2 pages have the same title').waitFor();
    await page.getByLabel('Page', { exact: true }).selectOption('index.html');
    await page.getByAltText('Share image, today').waitFor();
    await page.locator('.post b', { hasText: 'Come in' }).waitFor();
    expect(await page.getByRole('heading', { name: 'With mocha-og' }).count()).toBe(0);
    await page.getByRole('button', { name: 'Go to the studio' }).click();
    await page.getByLabel('Add your logo').waitFor();
    expect(await page.evaluate('window.ran')).toBeUndefined();
  });

  it('shows a pasted page before and after', async () => {
    await addLogo();
    await page.getByLabel('Web address').fill('https://green.example/shop/');
    await page.getByRole('button', { name: 'Check and fix' }).click();
    await page.getByLabel('Or paste the HTML of one page').fill('<title>Bare page</title>');
    await page.getByRole('button', { name: 'Check this page' }).click();
    await page.getByText('No picture', { exact: true }).waitFor();
    await page.getByText('There is no share image, so links to this page look bare.').waitFor();
    await page.getByAltText('Share image, with mocha-og').waitFor();
    // A description is the one thing it cannot make up.
    await page.getByText('That leaves 0 broken and 1 worth fixing.').waitFor();
    await page.getByRole('heading', { name: 'Still up to you' }).waitFor();
  });

  it('says so when there is nothing to check', async () => {
    await page.getByRole('button', { name: 'Check and fix' }).click();
    await page.getByLabel('Add HTML files or a zip of your site').setInputFiles(file('a.zip', zipSync({ 'a.txt': strToU8('x') })));
    await page.getByText('No HTML pages found in there.').waitFor();
  });
});
