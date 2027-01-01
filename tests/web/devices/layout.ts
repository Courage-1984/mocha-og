import { expect } from 'vitest';
import { page } from '../setup.js';

/** Runs in the page. Everything that would bother someone on this screen. */
function problemsHere({ touch, covered }: { touch: boolean; covered: boolean }): string[] {
  const found: string[] = [];
  /** Text for screen readers only takes up one pixel. */
  const shown = (e: Element) => e.checkVisibility({ opacityProperty: true, visibilityProperty: true }) && !e.closest('.sr') && e.getBoundingClientRect().width > 1;
  const name = (e: Element) => `${e.tagName.toLowerCase()} "${(e.getAttribute('aria-label') ?? e.textContent ?? '').trim().replace(/\s+/g, ' ').slice(0, 40)}"`;
  /** The box that reacts to a click: for a hidden input that is its label. */
  const target = (e: Element) => {
    const label = e.closest('label') ?? (e.matches('[type=file]') ? e.parentElement : null);
    return label && e.matches('input') ? label : e;
  };
  const inScroller = (e: Element) => { for (let p = e.parentElement; p; p = p.parentElement) if (/auto|scroll|hidden|clip/.test(getComputedStyle(p).overflowX)) return true; return false; };

  const sideways = document.documentElement.scrollWidth - document.documentElement.clientWidth;
  if (sideways > 0) found.push(`the page scrolls sideways by ${sideways}`);

  const controls = [...document.querySelectorAll('button, a[href], input, select, textarea, summary')].filter((e) => shown(target(e)));
  for (const e of controls) {
    const box = target(e).getBoundingClientRect();
    const inText = e.matches('a') && getComputedStyle(e).display === 'inline';
    if (!inText && (box.height < 24 || box.width < 24)) found.push(`${name(target(e))} is ${Math.round(box.width)} by ${Math.round(box.height)}, too small to hit`);
    if (touch && !inText && box.height < 32) found.push(`${name(target(e))} is ${Math.round(box.height)} high, too small for a finger`);
    if (touch && e.matches('select, textarea, input:not([type=radio], [type=checkbox], [type=color], [type=range], [type=file])') && parseFloat(getComputedStyle(e).fontSize) < 16) found.push(`${name(target(e))} makes an iPhone zoom in, with letters of ${getComputedStyle(e).fontSize}`);
    if ((box.right > innerWidth + 1 || box.left < -1) && !inScroller(target(e))) found.push(`${name(target(e))} is partly off the screen`);
  }

  for (const e of document.querySelectorAll('body *')) {
    if (!shown(e) || ![...e.childNodes].some((n) => n.nodeType === 3 && n.textContent!.trim())) continue;
    const style = getComputedStyle(e);
    // WebKit makes 11.999999 of it.
    if (parseFloat(style.fontSize) < 11.9) found.push(`${name(e)} has letters of ${style.fontSize}`);
    // Text may end in dots or scroll, but not simply stop.
    if (e.clientWidth && e.scrollWidth > e.clientWidth + 1 && /hidden|clip/.test(style.overflowX) && style.textOverflow !== 'ellipsis') found.push(`${name(e)} is cut off`);
    if (e.clientHeight && e.scrollHeight > e.clientHeight + 3 && /hidden|clip/.test(style.overflowY) && style.textOverflow !== 'ellipsis') found.push(`${name(e)} is cut off at the bottom`);
  }

  if (covered) {
    const from = scrollY;
    for (const e of controls) {
      const box = target(e);
      box.scrollIntoView({ block: 'center', behavior: 'instant' });
      const { left, top, width, height } = box.getBoundingClientRect();
      const at = document.elementFromPoint(left + width / 2, top + height / 2);
      if (!at || !(box.contains(at) || at.contains(box) || at.closest('label') === box)) found.push(`${name(box)} is covered by ${at ? name(at) : 'nothing'}`);
    }
    scrollTo({ top: from, behavior: 'instant' });
  }
  return [...new Set(found)];
}

/** Expect everything on the screen to be reachable and readable. */
export async function looksRight(where: string, { touch = false, covered = true } = {}) {
  expect(await page.evaluate(problemsHere, { touch, covered }), where).toEqual([]);
}
