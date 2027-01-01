import type { BrowserContext, Page } from 'playwright';

/** Runs in the page. Gives every button, link and field a name that stays the same when its value changes. */
function watch() {
  const CONTROLS = 'button, summary, a[href], input, select, textarea';
  const name = (el: Element): string => {
    const field = el.matches('input, select, textarea');
    const label = el.closest('label') ?? (el.id ? document.querySelector(`label[for="${el.id}"]`) : null);
    let text = el.getAttribute('aria-label') ?? (field ? label?.textContent : el.textContent) ?? '';
    if (el.matches('.page > summary')) text = '(a page)';
    if (el.matches('.menu > summary')) text = '(the project)';
    if (el.closest('.files li')) text = /(Undo replace|Download|Replace)/.exec(text)?.[1] ?? text;
    if (el.closest('.sheet li')) text = '(a font)';
    if (el.closest('.code')) text = text.replace(/ of \/.*/, '');
    const group = el.matches('[type=radio]') ? `${el.closest('fieldset')?.querySelector('legend')?.textContent}: ` : '';
    const plain = text.replace(/\d+\/\d+|\d+%/g, '').replace(/#[0-9a-f]{6}/gi, '#').replace(/\d+/g, '#').replace(/# to look at$/, '').replace(/\s+/g, ' ').trim();
    return `${el.tagName.toLowerCase()} ${group}${plain}`;
  };
  const note = (key: string, names: string[]) => sessionStorage.setItem(key, JSON.stringify([...new Set([...JSON.parse(sessionStorage.getItem(key) ?? '[]'), ...names])]));
  // Leaves out links to other sites, buttons while they are busy, and anything whose text has not arrived yet.
  const look = () => note('controls-there', [...document.querySelectorAll(CONTROLS)].filter((el) => !/^https?:/.test(el.getAttribute('href') ?? '')).map(name).filter((n) => !/(…|^\w+ )$/.test(n)));
  const use = (e: Event) => {
    const el = (e.target as Element).closest?.(CONTROLS);
    if (el) note('controls-used', [name(el)]);
    look();
  };
  // Before the click does its work, as that can change the name or take the control away.
  for (const type of ['click', 'input', 'change']) addEventListener(type, use, true);
  new MutationObserver(look).observe(document, { childList: true, subtree: true });
}

export const watchControls = async (context: BrowserContext, page: Page) => {
  await context.addInitScript(watch);
  await page.reload();
};
export const controlsOf = (page: Page) => page.evaluate(() => ({ there: JSON.parse(sessionStorage.getItem('controls-there') ?? '[]') as string[], used: JSON.parse(sessionStorage.getItem('controls-used') ?? '[]') as string[] }));
