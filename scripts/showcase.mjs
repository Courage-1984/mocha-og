// Makes the example pictures in docs/, used by the README and the studio's first screen.
// Run "npm run showcase" after changing how cards or icons look.
// Two steps, as the studio's page shows the first pictures and the second step photographs the studio.
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import sharp from 'sharp';
import { preview } from 'vite';
import { generate } from '../dist/core.js';
import { resolveConfig } from '../dist/config/load.js';
import { Report } from '../dist/util.js';

const root = fileURLToPath(new URL('..', import.meta.url));
const docs = `${root}docs/`;
await mkdir(docs, { recursive: true });
const save = async (name, data, width) => writeFile(docs + name, await sharp(data).resize({ width, withoutEnlargement: true }).png({ compressionLevel: 9, palette: true, quality: 92 }).toBuffer());

async function cardsAndIcons() {
  const site = { name: 'Bean There', url: 'https://beanthere.example', description: 'Small-batch coffee, roasted on Tuesdays.' };
  const home = { path: '/', title: 'Coffee roasted on Tuesdays', description: 'Small-batch beans, posted the same day they leave the roaster.' };
  const product = { path: '/', type: 'product', title: 'House blend, 1 kg', description: 'Cocoa, hazelnut, a little orange.', price: 24, currency: 'USD', cta: 'Order a bag' };
  const article = { path: '/', type: 'article', tag: 'Brewing', title: 'Dialling in a new bag without wasting half of it', description: 'Three shots, one variable at a time.', author: 'Robin Vale', datePublished: '2026-03-04' };
  const make = async (social, page, more = {}) => (await generate(await resolveConfig({ site, logo: 'examples/demo/logo.svg', social: { square: false, ...social }, pages: [page], ...more }, root), new Report())).files;

  const cards = {
    split: make({ style: 'split' }, home),
    photo: make({ style: 'photo', font: 'fraunces', banners: false }, { ...product, image: 'examples/demo/latte.svg.png' }),
    centered: make({ style: 'centered', background: 'gradient', font: 'fraunces', banners: false }, home),
    bold: make({ style: 'bold', background: 'grid', font: 'space-grotesk', banners: false }, article),
    clean: make({ style: 'clean', background: 'dots', banners: false }, product),
  };
  // The photo is drawn from an SVG, so that the repo needs no picture with a licence of its own.
  const latte = `${root}examples/demo/latte.svg.png`;
  await writeFile(latte, await sharp(await readFile(`${root}examples/demo/latte.svg`)).resize(1800).png().toBuffer());
  try {
    for (const [name, files] of Object.entries(cards)) {
      const made = await files;
      await save(`card-${name}.png`, made.get('public/og/index.png') ?? made.get('public/og/index.jpg'), 800);
    }
  } finally {
    await rm(latte, { force: true });
  }
  const files = await cards.split;
  await save('icon-tab.png', await sharp(Buffer.from(files.get('public/favicon.svg'))).resize(64).png().toBuffer(), 64);
  await save('icon-phone.png', files.get('public/apple-touch-icon.png'), 180);
  await save('icon-round.png', files.get('public/icon-512-maskable.png'), 192);
  await save('cover.png', files.get('public/social/linkedin-personal.png'), 1000);
}

async function studio() {
  const server = await preview({ root: `${root}web`, configFile: `${root}web/vite.config.ts`, preview: { port: 0 }, logLevel: 'error' });
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({ viewport: { width: 1300, height: 860 }, deviceScaleFactor: 1.5, colorScheme: 'light' });
    await page.goto(server.resolvedUrls.local[0]);
    await page.getByRole('button', { name: 'Try the example' }).click();
    await page.getByAltText('YouTube cover').waitFor();
    await save('studio.png', await page.screenshot(), 1600);

    // GitHub shows this when someone shares the repo. It has to be uploaded by hand, under Settings, Social preview.
    const font = (await readFile(`${root}templates/fonts/bricolage-grotesque-latin-700-normal.woff2`)).toString('base64');
    const inter = (await readFile(`${root}templates/fonts/inter-latin-400-normal.woff`)).toString('base64');
    const logo = (await readFile(`${root}web/logo.svg`)).toString('base64');
    // A fresh page, as the studio's own security policy would block these styles.
    const poster = await browser.newPage({ viewport: { width: 1280, height: 640 }, deviceScaleFactor: 1.5 });
    await poster.setContent(`<!doctype html><style>
      @font-face { font-family: B; src: url(data:font/woff2;base64,${font}) } @font-face { font-family: I; src: url(data:font/woff;base64,${inter}) }
      body { margin: 0; width: 1280px; height: 640px; display: grid; grid-template-columns: 1fr 440px; background: #fff6ea; color: #2a1810; font-family: I }
      main { padding: 76px 56px 76px 80px; display: flex; flex-direction: column; justify-content: space-between } b, h1 { font-family: B; font-weight: 700 } b { font-size: 38px }
      h1 { margin: 0; font-size: 64px; line-height: 1.1; text-wrap: balance } p { margin: 22px 0 0; font-size: 28px; line-height: 1.4; color: #6d5243; max-width: 620px } small { font-size: 25px; color: #6d5243 }
      aside { background: #7a3f22; display: grid; place-items: center } i { width: 290px; height: 290px; border-radius: 64px; background: #fff6ea; display: grid; place-items: center } img { width: 220px }
    </style><main><b>mocha-og</b><div><h1>One logo in, every icon and share image out</h1><p>Favicons, share images and meta tags. A web studio and a command line tool.</p></div><small>Free and open source</small></main><aside><i><img src="data:image/svg+xml;base64,${logo}"></i></aside>`);
    await poster.evaluate(() => document.fonts.ready);
    await save('github-preview.png', await sharp(await poster.screenshot()).resize(1280, 640).png().toBuffer(), 1280);
  } finally {
    await browser.close();
    await server.close();
  }
}

await (process.argv[2] === 'studio' ? studio() : cardsAndIcons());
