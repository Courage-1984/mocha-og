import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { chooseFonts, facesOf, isPackedVariable, nearest, styleOf, type FontChoice, type FontFile } from '../../src/fonts/index.js';
import type { SettingsProps } from './settings.js';
import { Choice, Drop } from './ui.js';

/** What Chrome and Edge give for each installed font. Other browsers keep them to themselves. */
interface LocalFont {
  family: string;
  style: string;
  postscriptName: string;
  blob(): Promise<Blob>;
}
const query = () => (window as { queryLocalFonts?: () => Promise<LocalFont[]> }).queryLocalFonts;

const BUILT_IN: [string, string][] = [['inter', 'Inter, plain and clear'], ['bricolage-grotesque', 'Bricolage Grotesque, friendly'], ['space-grotesk', 'Space Grotesk, technical'], ['fraunces', 'Fraunces, warm with serifs'], ['playfair-display', 'Playfair Display, elegant'], ['jetbrains-mono', 'JetBrains Mono, like code']];
const FILES = '.ttf,.otf,.ttc,.otc,.woff,.woff2';
const NO_FONTS = 'The browser shared no fonts. Allow fonts for this page in its site settings and try again, or add a font file instead.';

const bytes = async (font: LocalFont) => new Uint8Array(await (await font.blob()).arrayBuffer());

/** Read the regular and the bold of an installed family. */
async function readFamily(family: string, faces: LocalFont[]): Promise<FontChoice> {
  const styled = faces.map((face) => ({ face, ...styleOf(face.style) }));
  const wanted = [...new Set([nearest(styled, 400).face, nearest(styled, 700).face])];
  const files = await Promise.all(wanted.map(async (face) => ({ name: `${family}.ttf`, data: await bytes(face) })));
  return { ...chooseFonts(files, wanted.map((face) => face.postscriptName)), family };
}

function Installed({ fonts, sample, onPick, onClose }: { fonts: LocalFont[]; sample: string; onPick(family: string, faces: LocalFont[]): void; onClose(): void }) {
  const box = useRef<HTMLDialogElement>(null);
  const [search, setSearch] = useState('');
  const families = useMemo(() => {
    const all = new Map<string, LocalFont[]>();
    for (const font of fonts) if (!/^[.@]/.test(font.family)) all.set(font.family, [...(all.get(font.family) ?? []), font]);
    return [...all].sort(([a], [b]) => a.localeCompare(b));
  }, [fonts]);
  const shown = families.filter(([family]) => family.toLowerCase().includes(search.trim().toLowerCase()));
  useEffect(() => {
    box.current!.showModal();
    box.current!.querySelector('input')!.focus();
  }, []);
  const move = (e: KeyboardEvent) => {
    const step = { ArrowDown: 1, ArrowUp: -1 }[e.key];
    if (!step) return;
    e.preventDefault();
    const stops = [...box.current!.querySelectorAll<HTMLElement>('input, li button')];
    stops[Math.max(0, Math.min(stops.length - 1, stops.indexOf(document.activeElement as HTMLElement) + step))]!.focus();
  };
  return (
    <dialog class="sheet" ref={box} aria-labelledby="installed" onClose={onClose} onKeyDown={move} onClick={(e) => e.target === box.current && box.current!.close()}>
      <div>
        <div class="row between"><h2 id="installed">Fonts on this computer</h2><button type="button" onClick={() => box.current!.close()}>Close</button></div>
        <div class="field"><label for="font-search">Search</label><input id="font-search" type="search" value={search} onInput={(e) => setSearch(e.currentTarget.value)} /></div>
        <p class="hint" role="status">{shown.length === 1 ? '1 font' : `${shown.length} fonts`}. The one you pick is copied into your project, in this browser only.</p>
        <ul>
          {shown.map(([family, faces]) => (
            <li key={family}><button type="button" aria-label={family} onClick={() => onPick(family, faces)}><small>{family}</small><span style={{ fontFamily: `"${family}"` }}>{sample}</span></button></li>
          ))}
        </ul>
      </div>
    </dialog>
  );
}

/** The two ways to bring in a font. */
function Sources({ label, several, sample, onPick, fail }: { label: string; several?: boolean; sample: string; onPick(font: FontChoice): void; fail(message: string): void }) {
  const [fonts, setFonts] = useState<LocalFont[]>();
  const [busy, setBusy] = useState(false);
  const attempt = async (action: () => Promise<void>, message?: string) => {
    setBusy(true);
    try { await action(); } catch (e) { fail(message ?? (e as Error).message); } finally { setBusy(false); }
  };
  const list = () => attempt(async () => {
    const found = await query()!.call(window);
    if (found.length) setFonts(found);
    else fail(NO_FONTS);
  }, NO_FONTS);
  const pick = (family: string, faces: LocalFont[]) => attempt(async () => {
    setFonts(undefined);
    onPick(await readFamily(family, faces));
  }, `${family} could not be read. Pick another font, or add a font file.`);
  return (
    <>
      <div class="row">
        <Drop class="mini" multiple={several} label={label} accept={FILES} onError={fail} onFiles={(files) => void attempt(async () => onPick(chooseFonts(files)))} />
        {query() && <button type="button" class="mini" disabled={busy} onClick={() => void list()}>{busy ? 'Looking…' : 'Choose from this computer'}</button>}
      </div>
      {fonts && <Installed fonts={fonts} sample={sample} onPick={(family, faces) => void pick(family, faces)} onClose={() => setFonts(undefined)} />}
    </>
  );
}

const at = (path: string) => path.replace(/^\.\//, '');
const fileOf = (path: string, file: FontFile, ending = '') => ({ name: `${path}${ending}.${file.name.split('.').pop()!.toLowerCase()}`, data: file.data });

/** What a font file says about itself, or its file name when it says nothing. */
function about(data: Uint8Array | undefined, path: string) {
  const plain = { family: path.split('/').pop()!.replace(/\.\w+$/, ''), variable: false, restricted: false };
  if (!data) return plain;
  try {
    const { family, axes, restricted } = facesOf(data)[0]!;
    return { family: family || plain.family, variable: axes.length > 0, restricted };
  } catch {
    return { ...plain, variable: isPackedVariable(data) };
  }
}

export function Fonts({ p }: { p: SettingsProps }) {
  const { social = {}, site, pages } = p.config;
  const own: { regular?: string; bold?: string; use?: 'everything' | 'titles' } = social.fonts ?? {};
  const extra: string[] = social.fallbackFonts ?? [];
  const data = own.regular && p.files[at(own.regular)];
  const font = useMemo(() => own.regular && about(data || undefined, own.regular), [data, own.regular]);
  const sample = pages?.[0]?.title || site?.name || 'Your title';
  const lacks = p.preview?.warnings.some((w) => w.includes('have no glyph for')) ?? false;
  const take = (next: FontChoice) => {
    p.set('social.fonts', { use: own.use ?? 'everything' });
    p.attach('social.fonts.regular', 'fonts', fileOf(next.family, next.regular));
    if (next.bold) p.attach('social.fonts.bold', 'fonts', fileOf(next.family, next.bold, '-bold'));
  };
  return (
    <fieldset class="fonts">
      <legend class={font ? undefined : 'sr'}>Font</legend>
      {font ? <>
        <p><b>{font.family}</b>{own.bold ? ', with its bold' : font.variable ? ', with every weight' : ''}</p>
        <Choice label="Use it for" value={own.use ?? 'everything'} options={[['everything', 'Everything'], ['titles', 'Titles only']]} onChange={(v) => p.set('social.fonts.use', v)} />
        {!own.bold && !font.variable && <p class="hint">Titles get an imitated bold. For the real one, add the regular and the bold file together.</p>}
        {font.restricted && <p class="hint bad">The maker of this font does not allow passing it on or embedding it. Check its licence before you use it here.</p>}
      </> : (
        <div class="field">
          <label for="card-font">Font for titles</label>
          <select id="card-font" value={social.font ?? 'inter'} onChange={(e) => p.set('social.font', e.currentTarget.value)}>{BUILT_IN.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select>
        </div>
      )}
      <Sources label={font ? 'Change the font file' : 'Add a font file'} several sample={sample} onPick={take} fail={p.fail} />
      {font && <button type="button" class="quiet" onClick={() => p.remove('Removed your font.', 'social.fonts')}>Remove your font</button>}
      {!query() && <p class="hint desk">Chrome and Edge can also show a list of the fonts on your computer. In this browser, add the file. Windows keeps fonts in C:\Windows\Fonts, and a Mac in the Library/Fonts folders.</p>}
      <details class="more" open={extra.length > 0 || lacks}>
        <summary>Fonts for other scripts</summary>
        <p class="hint">For letters that the font above does not have, such as Hebrew, Arabic or Japanese.</p>
        <Sources label="Add a font for other scripts" sample={sample} fail={p.fail} onPick={(next) => p.attach(`social.fallbackFonts.${extra.length}`, 'fonts', fileOf(next.family, next.regular))} />
        {extra.map((path, i) => <p class="hint" key={path}>{about(p.files[at(path)], path).family} <button type="button" class="quiet" onClick={() => p.remove('Removed the font.', 'social.fallbackFonts', i)}>Remove<span class="sr"> {about(p.files[at(path)], path).family}</span></button></p>)}
      </details>
    </fieldset>
  );
}
