// Walks through the published studio in a real browser, on a real or simulated device, and saves pictures of each step.
// usage: node scripts/devices.mjs <safari|iphone|ipad|chrome|edge|firefox|android> [address] [version]
// It talks to each browser through WebDriver, the remote control they all come with, so it needs no packages.
import { execFileSync, spawn } from 'node:child_process';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { crc32, deflateSync } from 'node:zlib';

const [target, address = 'https://courage-1984.github.io/mocha-og/', version] = process.argv.slice(2);
const PORT = Number(process.env.DRIVER_PORT ?? 4723);
const tool = (folder, name) => (process.env[folder] ? join(process.env[folder], name) : name);
const simulator = (kind) => ({ start: ['safaridriver', '-p', PORT], wants: { browserName: 'Safari', platformName: 'iOS', 'safari:useSimulator': true, 'safari:deviceType': kind, ...(version && { 'safari:platformVersion': version }) } });
const TARGETS = {
  safari: { start: ['safaridriver', '-p', PORT], wants: { browserName: 'safari' } },
  iphone: simulator('iPhone'),
  ipad: simulator('iPad'),
  chrome: { start: [tool('CHROMEWEBDRIVER', 'chromedriver'), `--port=${PORT}`], wants: { browserName: 'chrome', 'goog:chromeOptions': { args: ['--headless=new', '--window-size=1300,900'] } } },
  edge: { start: [tool('EDGEWEBDRIVER', 'msedgedriver'), `--port=${PORT}`], wants: { browserName: 'MicrosoftEdge', 'ms:edgeOptions': { args: ['--headless=new', '--window-size=1300,900'] } } },
  firefox: { start: [tool('GECKOWEBDRIVER', 'geckodriver'), '--port', PORT], wants: { browserName: 'firefox', 'moz:firefoxOptions': { args: ['-headless'] } } },
  android: { start: [tool('CHROMEWEBDRIVER', 'chromedriver'), `--port=${PORT}`], wants: { browserName: 'chrome', 'goog:chromeOptions': { androidPackage: 'com.android.chrome' } } },
};
if (!TARGETS[target]) throw new Error(`Give one of ${Object.keys(TARGETS).join(', ')}.`);
/** With SMALL set, a browser on a computer gets a window as narrow as a phone. */
const small = Boolean(process.env.SMALL);
const phone = ['iphone', 'android'].includes(target) || small;
if (small) for (const options of Object.values(TARGETS[target].wants)) if (options.args) options.args = options.args.map((arg) => arg.replace('1300,900', '500,900'));

const ios = ['iphone', 'ipad'].includes(target);

const pause = (ms) => new Promise((done) => setTimeout(done, ms));
let session;
async function ask(method, path, body) {
  const response = await fetch(`http://127.0.0.1:${PORT}${path}`, { method, ...(body && { body: JSON.stringify(body), headers: { 'content-type': 'application/json' } }), signal: AbortSignal.timeout(600_000) });
  const { value } = await response.json();
  if (!response.ok) throw new Error(`${value?.error}: ${value?.message}`.split('\n')[0]);
  return value;
}
const call = (method, path, body) => ask(method, `/session/${session}${path}`, body);
/** Run a function in the page. It may return a promise. */
async function inPage(action, ...args) {
  const script = `const done = arguments[arguments.length - 1]; Promise.resolve().then(() => (${action})(...Array.from(arguments).slice(0, -1))).then((value) => done({ value }), (e) => done({ error: String(e) }));`;
  const { value, error } = await call('POST', '/execute/async', { script, args });
  if (error) throw new Error(error);
  return value;
}
async function until(what, action, ...args) {
  const end = Date.now() + 40_000;
  for (;;) {
    const value = await inPage(action, ...args);
    if (value) return value;
    if (Date.now() > end) throw new Error(`Waited 40 seconds for ${what}.`);
    await pause(250);
  }
}
/**
 * Click the way a person does, so that the browser decides whether it can be reached.
 * In the iOS simulators Safari's driver turns a tap into a long press, often in the wrong place. There this looks whether the button is free to press, and presses it from within the page.
 */
async function click(what, action, ...args) {
  if (ios) return until(what, `(...args) => { const el = (${action})(...args); if (!el || el.disabled || !el.getClientRects().length) return false; el.scrollIntoView({ block: 'center' }); const { left, top, width, height } = el.getBoundingClientRect(); const over = document.elementFromPoint(left + width / 2, top + height / 2); if (!over || !(el.contains(over) || over.contains(el))) return false; el.click(); return true; }`, ...args);
  await until(what, `(...args) => { const el = (${action})(...args); document.querySelectorAll('[data-target]').forEach((e) => e.removeAttribute('data-target')); if (!el || el.disabled || !el.getClientRects().length) return false; el.setAttribute('data-target', ''); el.scrollIntoView({ block: 'center' }); return true; }`, ...args);
  const found = await call('POST', '/element', { using: 'css selector', value: '[data-target]' });
  await call('POST', `/element/${Object.values(found)[0]}/click`, {});
}
const button = (name) => click(`the button ${name}`, (name) => [...document.querySelectorAll('button, [role=tab], summary')].find((b) => b.textContent.trim().startsWith(name) && b.getClientRects().length), name);
/** Put a file in a file field. Not every device lets a driver pick one. */
const give = (label, name, type, base64) => inPage(async (label, name, type, base64) => {
  const input = [...document.querySelectorAll('input[type=file]')].find((i) => i.closest('label').textContent.trim().startsWith(label));
  const data = new DataTransfer();
  data.items.add(new File([Uint8Array.from(atob(base64), (c) => c.charCodeAt(0))], name, { type }));
  input.files = data.files;
  input.dispatchEvent(new Event('change', { bubbles: true }));
}, label, name, type, base64);
const type = (label, text) => inPage((label, text) => {
  const field = [...document.querySelectorAll('.settings label, .ways label, .menu label')].find((l) => l.textContent.trim().startsWith(label) && l.htmlFor);
  const input = document.getElementById(field.htmlFor);
  Object.getOwnPropertyDescriptor(Object.getPrototypeOf(input), 'value').set.call(input, text);
  input.dispatchEvent(new Event('input', { bubbles: true }));
  input.dispatchEvent(new Event('change', { bubbles: true }));
}, label, text);
/** Colours at a few places of a picture on the page, which shows whether it was really drawn. */
const colours = (selector) => until(`the picture ${selector}`, async (selector) => {
  const picture = document.querySelector(selector);
  if (!picture?.complete || !picture.naturalWidth) return undefined;
  const canvas = Object.assign(document.createElement('canvas'), { width: 120, height: 63 });
  const context = canvas.getContext('2d');
  context.drawImage(picture, 0, 0, 120, 63);
  return [[3, 3], [60, 30], [115, 30], [115, 59]].map(([x, y]) => [...context.getImageData(x, y, 1, 1).data]);
}, selector);
const source = (selector) => inPage((selector) => document.querySelector(selector)?.src, selector);
const same = (a, b, room = 12) => a.every((v, i) => Math.abs(v - b[i]) <= room);

const results = [];
let pictures = 0;
/** Whether this machine can draw on a canvas at all. The virtual Macs at GitHub cannot, which is not the studio's fault. */
let canvas = true;
async function step(name, action, { needsCanvas = false } = {}) {
  const start = Date.now();
  let problem;
  if (needsCanvas && !canvas) return console.log(`--     ${name}: not possible on this machine`);
  try {
    await action();
    const wide = await inPage(() => document.documentElement.scrollWidth - innerWidth);
    if (wide > 1) throw new Error(`The page is ${wide} pixels wider than the screen.`);
  } catch (e) {
    problem = e.message;
  }
  await call('GET', '/screenshot').then((data) => writeFile(`shots/${target}-${String(++pictures).padStart(2, '0')}.png`, Buffer.from(data, 'base64')), () => undefined);
  results.push(problem);
  console.log(`${problem ? 'FAILED' : 'ok    '} ${name} (${((Date.now() - start) / 1000).toFixed(1)} s)${problem ? `\n       ${problem}` : ''}`);
}
const check = (fine, message) => { if (!fine) throw new Error(message); };

async function walk() {
  await step('opens, and shows the first screen', async () => {
    await call('POST', '/url', { url: address });
    await until('the studio', () => !document.getElementById('first') && document.querySelector('.welcome button'));
    await inPage(() => { window.problems = []; addEventListener('error', (e) => window.problems.push(e.message)); addEventListener('unhandledrejection', (e) => window.problems.push(String(e.reason))); });
  });
  canvas = await inPage(async () => {
    const draw = (target) => { const context = target.getContext('2d'); context.fillStyle = '#ff0000'; context.fillRect(0, 0, 20, 20); return context.getImageData(5, 5, 1, 1).data[0] === 255; };
    try { return draw(Object.assign(document.createElement('canvas'), { width: 20, height: 20 })) && draw(new OffscreenCanvas(20, 20)); } catch { return false; }
  });
  if (!canvas) console.log('       This machine cannot draw on a canvas, not even a red square. Steps with PNG logos and photos are left out.');
  await step('draws the example, covers included', async () => {
    await button('Try the example');
    await until('the covers', () => [...document.querySelectorAll('.cover img')].filter((i) => i.naturalWidth).length === 6);
    if (!canvas) return;
    const [paper, , panel] = await colours('.post img');
    check(!same(paper, panel, 30), 'The share image looks empty.');
  });
  await step('shows settings and results in turn on a phone', async () => {
    const turns = await inPage(() => Boolean(document.querySelector('.panes').getClientRects().length));
    check(turns === phone || target === 'ipad', `The switch is ${turns ? '' : 'not '}there.`);
    if (!turns) return;
    await button('Settings');
    await until('the settings', () => document.querySelector('.settings').getClientRects().length > 0);
    await button('Results');
    await until('the results', () => document.querySelector('.results').getClientRects().length > 0);
  });
  await step('lists files, code and checks', async () => {
    await button('All files');
    await until('the files', () => document.querySelectorAll('.files li').length > 30);
    await button('Code');
    await until('the code', () => document.querySelector('.code pre')?.textContent.includes('og:image'));
    await button('Checks');
    await until('the checks', () => document.querySelector('#results').textContent.includes('No problems found.'));
    await button('Previews');
  });
  await step(canvas ? 'draws a PNG logo of its own' : 'draws an SVG logo of its own', async () => {
    await button('Example');
    await button('New project');
    await button('Untitled');
    await until('the first screen', () => document.querySelector('.welcome .drop'));
    if (canvas) await give('Add your logo', 'logo.png', 'image/png', picture(800, 800, [[0, 0, 0, 0], [11, 110, 79, 255]], (x, y) => Math.hypot(x - 400, y - 400) < 380));
    else await give('Add your logo', 'logo.svg', 'image/svg+xml', Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><circle cx="5" cy="5" r="4" fill="#0b6e4f"/></svg>').toString('base64'));
    await until('the share image', () => document.querySelector('.post img')?.naturalWidth === 1200);
  });
  /** Wide screens show both at once and have no such buttons. */
  const turnTo = async (name) => { if (await inPage(() => document.querySelector('.panes').getClientRects().length > 0)) await button(name); };
  const openPage = async () => {
    await turnTo('Settings');
    await button('Pages (1)');
    await click('the page', () => document.querySelector('.page > summary'));
  };
  const toResults = () => turnTo('Results');
  await step('puts a 20 megapixel photo on a card', async () => {
    const before = await source('.post img');
    await openPage();
    await give('Add a picture to the card', 'photo.png', 'image/png', picture(5600, 3700, [[0x33, 0x44, 0x55, 255]], () => 0));
    await toResults();
    await until('a new share image', (old) => document.querySelector('.post img')?.src !== old && document.querySelector('.post img')?.naturalWidth, before);
    const [, , beside] = await colours('.post img');
    check(same(beside, [0x33, 0x44, 0x55, 255]), `The photo on the card has the colour ${beside}, not 51,68,85.`);
  }, { needsCanvas: true });
  if (!canvas) { await openPage(); await toResults(); }
  await step('changes the title, the style and the font', async () => {
    const first = await source('.post img');
    await type('Title', 'Typed on a real device');
    await until('the new title', (old) => document.querySelector('.post b')?.textContent === 'Typed on a real device' && document.querySelector('.post img').src !== old, first);
    const second = await source('.post img');
    await type('Font for titles', 'fraunces');
    await until('the new font', (old) => document.querySelector('.post img').src !== old, second);
  });
  await step('makes the download', async () => {
    // Saving the file is up to the browser. Here it is caught just before that.
    await inPage(() => {
      const [click, make] = [HTMLAnchorElement.prototype.click, URL.createObjectURL];
      const blobs = new Map();
      URL.createObjectURL = (blob) => { const url = make.call(URL, blob); blobs.set(url, blob); return url; };
      HTMLAnchorElement.prototype.click = function () { if (this.download) window.caught = { name: this.download, blob: blobs.get(this.href) }; else click.call(this); };
    });
    await button('Download');
    const { name, size, zip } = await until('the download', async () => {
      if (!window.caught) return undefined;
      const data = new Uint8Array(await window.caught.blob.arrayBuffer());
      return { name: window.caught.name, size: data.length, zip: data[0] === 0x50 && data[1] === 0x4b };
    });
    check(zip && size > 100_000, `${name} has ${size} bytes and ${zip ? 'is' : 'is not'} a zip.`);
  });
  await step('checks a pasted page, before and after', async () => {
    await button('Check and fix');
    await type('Or paste the HTML', '<!doctype html><html lang="en"><head><title>Pasted</title></head><body></body></html>');
    await button('Check this page');
    await until('both sides', () => document.querySelectorAll('.look-at').length === 2 && document.querySelectorAll('.look-at .post img').length === 1);
  });
  await step('still has the project after a reload', async () => {
    const problems = await inPage(() => window.problems);
    check(!problems.length, `Errors on the page: ${problems.join('; ')}`);
    await pause(1000);
    await call('POST', '/refresh', {});
    await until('the project', () => document.querySelector('.post b')?.textContent === 'Typed on a real device' && document.querySelector('.post img')?.naturalWidth);
  });
}

/** A PNG with one bit per pixel, which chooses between two colours. Packs into a few kilobytes, whatever its size. */
function picture(width, height, colors, at) {
  const part = (name, data) => {
    const body = Buffer.concat([Buffer.from(name), data]);
    const [size, sum] = [Buffer.alloc(4), Buffer.alloc(4)];
    size.writeUInt32BE(data.length);
    sum.writeUInt32BE(crc32(body));
    return Buffer.concat([size, body, sum]);
  };
  const head = Buffer.alloc(13);
  head.writeUInt32BE(width, 0);
  head.writeUInt32BE(height, 4);
  head.set([1, 3, 0, 0, 0], 8);
  const row = 1 + width / 8;
  const rows = Buffer.alloc(row * height);
  if (colors.length > 1) for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) if (at(x, y)) rows[y * row + 1 + (x >> 3)] |= 128 >> (x & 7);
  const parts = [part('IHDR', head), part('PLTE', Buffer.from(colors.flatMap((c) => c.slice(0, 3)))), part('tRNS', Buffer.from(colors.map((c) => c[3]))), part('IDAT', deflateSync(rows)), part('IEND', Buffer.alloc(0))];
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 13, 10, 26, 10]), ...parts]).toString('base64');
}

/** Start a simulator and wait until it is really ready. Safari's driver gives up too soon when it has to do that itself. */
async function boot(kind) {
  const simctl = (...args) => execFileSync('xcrun', ['simctl', ...args], { encoding: 'utf8', timeout: 600_000 });
  const { devices } = JSON.parse(simctl('list', 'devices', 'available', '--json'));
  const found = Object.entries(devices).flatMap(([runtime, list]) => list.filter((d) => d.name.startsWith(kind)).map((d) => ({ ...d, version: /iOS-(.*)$/.exec(runtime)?.[1]?.replaceAll('-', '.') })))
    .filter((d) => d.version && (!version || d.version === version)).sort((a, b) => b.version.localeCompare(a.version, 'en', { numeric: true }));
  if (!found.length) throw new Error(`There is no ${kind}${version ? ` with iOS ${version}` : ''} here. There are: ${Object.entries(devices).filter(([, list]) => list.length).map(([runtime]) => runtime.split('.').pop()).join(', ')}`);
  const [device] = found;
  const start = Date.now();
  try { simctl('boot', device.udid); } catch { /* it is running already */ }
  simctl('bootstatus', device.udid, '-b');
  // The first start of Safari takes long, so it gets that over with now.
  for (let tries = 1; ; tries++) {
    try { simctl('openurl', device.udid, 'https://example.com/'); break; } catch (e) { if (tries >= 8) throw e; await pause(15_000); }
  }
  await pause(20_000);
  console.log(`${device.name} with iOS ${device.version}, ready after ${Math.round((Date.now() - start) / 1000)} s`);
  TARGETS[target].wants['safari:deviceUDID'] = device.udid;
  return () => { try { simctl('terminate', device.udid, 'com.apple.mobilesafari'); } catch { /* it was not running */ } };
}

await mkdir('shots', { recursive: true });
const [program, ...args] = TARGETS[target].start;
if (target === 'android') {
  // The driver has to match the Chrome on the device, which is often an older one.
  const installed = /versionName=(\d+)/.exec(execFileSync('adb', ['shell', 'dumpsys', 'package', 'com.android.chrome'], { encoding: 'utf8' }))?.[1];
  const text = (url) => fetch(url).then((r) => r.text());
  const exact = await text(`https://googlechromelabs.github.io/chrome-for-testing/LATEST_RELEASE_${installed}`);
  console.log(`Chrome on the device: ${installed}. Driver: ${exact}.`);
  const zip = await fetch(`https://storage.googleapis.com/chrome-for-testing-public/${exact}/linux64/chromedriver-linux64.zip`);
  await mkdir('driver', { recursive: true });
  await writeFile('driver/driver.zip', Buffer.from(await zip.arrayBuffer()));
  execFileSync('unzip', ['-qoj', 'driver/driver.zip', '-d', 'driver']);
}
const driver = spawn(target === 'android' ? './driver/chromedriver' : program, args.map(String), { stdio: 'inherit' });
driver.on('error', (e) => { console.error(`${program} did not start: ${e.message}`); process.exit(1); });
try {
  for (let tries = 0; ; tries++) {
    try { await ask('GET', '/status'); break; } catch (e) { if (tries > 60) throw e; await pause(500); }
  }
  const quitSafari = ios ? await boot(target === 'ipad' ? 'iPad' : 'iPhone') : undefined;
  let made;
  for (let tries = 1; !made; tries++) {
    try {
      made = await ask('POST', '/session', { capabilities: { alwaysMatch: TARGETS[target].wants } });
    } catch (e) {
      if (tries >= 3 || !quitSafari) throw e;
      console.log(`Safari did not answer (${tries}): ${e.message.slice(0, 160)}`);
      quitSafari();
      await pause(5000);
    }
  }
  session = made.sessionId;
  const { browserName, browserVersion, platformName } = made.capabilities;
  console.log(`${browserName} ${browserVersion} on ${platformName}${made.capabilities['safari:deviceName'] ? `, ${made.capabilities['safari:deviceName']} ${made.capabilities['safari:platformVersion'] ?? ''}` : ''}`);
  await call('POST', '/timeouts', { script: 120_000, pageLoad: 120_000 });
  await walk();
} catch (e) {
  results.push(e.message);
  console.error(`FAILED ${e.message}`);
} finally {
  if (session) await ask('DELETE', `/session/${session}`).catch(() => undefined);
  driver.kill();
}
const bad = results.filter(Boolean).length;
console.log(`\n${results.length - bad} of ${results.length} steps passed.`);
process.exit(bad ? 1 : 0);
