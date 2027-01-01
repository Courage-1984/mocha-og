import { useEffect, useState } from 'preact/hooks';
import { imageSize } from '../../src/pixels.js';
import { BANNERS, cardPath, pageSlug } from '../../src/social/sizes.js';
import { toBytes, toText } from '../../src/util.js';
import type { Check, Section } from './checks.js';
import { call } from './client.js';
import { STALE, type Draft, type Files, type Preview } from './protocol.js';
import { download, Drop, Picture, Toggle } from './ui.js';

const COVER_NAMES: Record<string, string> = { 'linkedin-personal': 'LinkedIn profile', 'linkedin-company': 'LinkedIn company page', facebook: 'Facebook', x: 'X', youtube: 'YouTube', 'google-business': 'Google Business' };

function PagePicker({ pages, value, onChange }: { pages: Draft[]; value: number; onChange(v: number): void }) {
  return pages.length < 2 ? null : (
    <div class="field picker">
      <label for="page-picker">Page</label>
      <select id="page-picker" value={value} onChange={(e) => onChange(Number(e.currentTarget.value))}>
        {pages.map((p, i) => <option key={i} value={i}>{p.title} ({p.path})</option>)}
      </select>
    </div>
  );
}

/** The favicon follows the visitor's own theme, so pin it to the theme being shown. */
function pinned(svg: Uint8Array | undefined, dark: boolean): Uint8Array | undefined {
  return svg && toBytes(toText(svg).replace('(prefers-color-scheme:dark)', dark ? 'all' : 'not all'));
}

export function Previews({ config, preview, page, setPage }: { config: Draft; preview: Preview; page: number; setPage(v: number): void }) {
  const [safe, setSafe] = useState(true);
  const files = preview.files;
  const pages: Draft[] = config.pages ?? [];
  const current = pages[Math.min(page, pages.length - 1)];
  const site = config.site;
  const shareTitle = current?.shareTitle || current?.title;
  const host = URL.canParse(site.url) ? new URL(site.url).host : site.url;
  const vector = files['public/favicon.svg'];
  const icon = (dark: boolean) => vector ? <Picture data={pinnedOnce(vector, dark)} name="favicon.svg" alt="" /> : <Picture data={files['public/icon-192.png']} name="icon.png" alt="" />;
  const card = current && files[`public/${cardPath(current as never)}`];
  const crumbs = (current?.path ?? '/').split('/').filter(Boolean);
  const cut = (text: string, max: number) => (text.length > max ? `${text.slice(0, max).trimEnd()}…` : text);
  return (
    <div class="previews">
      <PagePicker pages={pages} value={page} onChange={setPage} />
      {current && (
        <section>
          <h3>When someone shares a link</h3>
          <div class="shares">
            <figure class="post">
              <Picture data={card} name={card ? cardPath(current as never) : 'card.png'} alt={`Share image for ${current.title}`} />
              <div><small>{host}</small><b>{shareTitle}</b><p>{current.shareDescription || current.description}</p></div>
              <figcaption>Large card, as on LinkedIn, Facebook and Slack</figcaption>
            </figure>
            <figure class="chat">
              <div class="bubble"><Picture data={card} name={card ? cardPath(current as never) : 'card.png'} alt="" /><b>{cut(shareTitle, 65)}</b><small>{host}</small></div>
              <figcaption>Chat, as on WhatsApp and iMessage</figcaption>
            </figure>
          </div>
        </section>
      )}
      <section>
        <h3>In a browser tab</h3>
        <div class="browsers">
          {[false, true].map((dark) => (
            <figure key={String(dark)}>
              <div class={dark ? 'browser dark' : 'browser'}><div class="tab">{icon(dark)}<span>{current?.title ?? site.name}</span><i aria-hidden="true">×</i></div></div>
              <figcaption>{dark ? 'Dark' : 'Light'} browser</figcaption>
            </figure>
          ))}
        </div>
      </section>
      <section>
        <h3>On a phone</h3>
        <div class="phone">
          <figure><Picture class="ios" data={files['public/apple-touch-icon.png']} name="a.png" alt="iPhone home screen icon" /><figcaption>iPhone</figcaption></figure>
          <figure><Picture class="round" data={files['public/icon-512-maskable.png']} name="a.png" alt="Android round icon" /><figcaption>Android, round</figcaption></figure>
          <figure><Picture class="squircle" data={files['public/icon-512-maskable.png']} name="a.png" alt="Android rounded square icon" /><figcaption>Android, rounded</figcaption></figure>
          <figure><Picture class="round" data={files['public/social/avatar.png']} name="a.png" alt="Profile picture" /><figcaption>Profile picture</figcaption></figure>
        </div>
      </section>
      {current && (
        <section>
          <h3>In search results</h3>
          <div class="search">
            <div class="who">{icon(false)}<span>{site.name}<small>{[host, ...crumbs].join(' › ')}</small></span></div>
            <b>{cut(current.title, 60)}</b>
            <p>{cut(current.description || 'With no description, search engines pick text from the page.', 158)}</p>
          </div>
        </section>
      )}
      {(config.social?.banners ?? true) && (
        <section>
          <h3>Profile covers</h3>
          <Toggle label="Show the part every device keeps visible" checked={safe} onChange={setSafe} />
          <div class="covers">
            {Object.entries(BANNERS).map(([name, { width, height, safe: area }]) => (
              <figure key={name}>
                <div class="cover" style={{ aspectRatio: `${width} / ${height}` }}>
                  <Picture data={files[`public/social/${name}.png`]} name="a.png" alt={`${COVER_NAMES[name]} cover`} />
                  {safe && <span class="safe" style={{ width: `${(area.width / width) * 100}%`, height: `${(area.height / height) * 100}%` }} />}
                </div>
                <figcaption>{COVER_NAMES[name]} <small>{width} × {height}</small></figcaption>
              </figure>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
const pins = new WeakMap<Uint8Array, [Uint8Array, Uint8Array]>();
function pinnedOnce(svg: Uint8Array, dark: boolean) {
  if (!pins.has(svg)) pins.set(svg, [pinned(svg, false)!, pinned(svg, true)!]);
  return pins.get(svg)![dark ? 1 : 0];
}

const kb = (n: number) => (n < 1024 ? `${n} B` : `${Math.round(n / 1024)} KB`);
const PARTS = ['favicon-16x16.png', 'favicon-32x32.png', 'favicon-48x48.png'];

interface FilesProps {
  config: Draft;
  tidyConfig: Draft;
  projectFiles: Files;
  replace(name: string, file: { name: string; data: Uint8Array }): void;
  restore(name: string): void;
  fail(message: string): void;
}
export function AllFiles({ config, tidyConfig, projectFiles, replace, restore, fail }: FilesProps) {
  const [files, setFiles] = useState<Files>();
  const [error, setError] = useState('');
  useEffect(() => {
    let live = true;
    const load = (): void => {
      if (!live) return;
      call('all', { config: tidyConfig }).then(
        (r) => { if (live) { setFiles(r.files); setError(''); } },
        (e) => (e.message === STALE ? load() : live && setError(e.message)),
      );
    };
    const timer = setTimeout(load, 300);
    return () => { live = false; clearTimeout(timer); };
  }, [JSON.stringify(tidyConfig), projectFiles]);
  if (error) return <p class="hint bad">{error}</p>;
  if (!files) return <p role="status">Making every file…</p>;
  const overrides = config.overrides ?? {};
  const swap = async (name: string, file: { name: string; data: Uint8Array }) => {
    try {
      const wanted = PARTS.includes(name) ? { width: parseInt(name.slice(8)), height: parseInt(name.slice(8)) } : files[`public/${name}`] && imageSize(files[`public/${name}`]!);
      const svg = /\.svg$/i.test(file.name);
      const ext = name.split('.').pop()!;
      if (wanted) {
        if (!svg) {
          const real = await call('size', { data: file.data });
          if (real.width !== wanted.width || real.height !== wanted.height) return fail(`${name} must be ${wanted.width} × ${wanted.height} pixels, but ${file.name} is ${real.width} × ${real.height}.`);
        }
      } else if (!file.name.toLowerCase().endsWith(`.${ext}`)) return fail(`${name} can only be replaced by another .${ext} file.`);
      replace(name, file);
    } catch (e) {
      fail(`${file.name} cannot be used: ${(e as Error).message}.`);
    }
  };
  const names = Object.keys(files).filter((n) => n !== 'preview.html');
  const inPublic = names.filter((n) => n.startsWith('public/')).map((n) => n.slice(7));
  const parts = PARTS.filter((n) => !inPublic.includes(n));
  const groups: [string, string[]][] = [
    ['Icons and site files', [...inPublic.filter((n) => !n.includes('/')), ...parts]],
    ['Logos', inPublic.filter((n) => n.startsWith('logos/'))],
    ['Share images', inPublic.filter((n) => n.startsWith('og/'))],
    ['Profile images', inPublic.filter((n) => n.startsWith('social/'))],
    ['Head tags and colour tokens', names.filter((n) => !n.startsWith('public/'))],
  ];
  return (
    <div class="files">
      <p class="hint">Everything in <code>public</code> goes on your site. Replaced files are kept when settings change.</p>
      {groups.filter(([, list]) => list.length).map(([title, list]) => (
        <section key={title}>
          <h3>{title}</h3>
          <ul>
            {list.map((name) => {
              const full = files[`public/${name}`] ? `public/${name}` : name;
              const part = parts.includes(name);
              const own = overrides[name] && projectFiles[overrides[name].replace(/^\.\//, '')];
              const data = part ? own : files[full];
              const size = data && imageSize(data);
              return (
                <li key={name}>
                  <span class={data && /\.(png|jpg|svg|ico)$/.test(name) ? 'thumb' : 'thumb none'}>{data && /\.(png|jpg|svg|ico)$/.test(name) && <Picture data={data} name={part ? overrides[name] : name} alt="" />}</span>
                  <span class="what"><code>{name}</code><small>{part ? 'Inside favicon.ico' : `${size ? `${size.width} × ${size.height}, ` : ''}${kb(files[full]!.length)}`}{overrides[name] ? ', yours' : ''}</small></span>
                  <span class="row">
                  {(full !== name || part) && <Drop class="mini" label="Replace" accept={/\.(png|jpg)$/.test(name) ? '.png,.webp,.jpg,.jpeg,.svg' : `.${name.split('.').pop()}`} onError={fail} onFiles={([f]) => void swap(name, f!)}><span class="sr">{name}: </span></Drop>}
                  {overrides[name] && <button type="button" class="quiet" onClick={() => restore(name)}>Undo replace<span class="sr"> of {name}</span></button>}
                  {!part && <button type="button" class="quiet" onClick={() => download(files[full]!, name.split('/').pop()!)}>Download<span class="sr"> {name}</span></button>}
                  </span>
                </li>
              );
            })}
          </ul>
        </section>
      ))}
    </div>
  );
}

export function Code({ config, preview, page, setPage, say }: { config: Draft; preview: Preview; page: number; setPage(v: number): void; say(m: string): void }) {
  const pages: Draft[] = config.pages ?? [];
  const current = pages[Math.min(page, pages.length - 1)];
  const blocks: [string, string][] = [
    ...(current ? [[`Tags for the <head> of ${current.path}`, `head/${pageSlug(current.path)}.html`] as [string, string]] : []),
    ['Colours as CSS variables', 'tokens/tokens.css'],
    ['Colours for Tailwind CSS 4', 'tokens/tailwind.css'],
    ['Colours as design tokens', 'tokens/tokens.json'],
  ];
  return (
    <div class="code">
      <PagePicker pages={pages} value={page} onChange={setPage} />
      {blocks.map(([title, name]) => {
        const text = preview.files[name] ? toText(preview.files[name]) : '';
        return (
          <section key={name}>
            <div class="row between"><h3>{title}</h3><button type="button" onClick={() => navigator.clipboard.writeText(text).then(() => say('Copied.'), () => say('Your browser blocked copying. Select the text instead.'))}>Copy<span class="sr"> {title}</span></button></div>
            <pre tabIndex={0} aria-label={title}>{text}</pre>
          </section>
        );
      })}
    </div>
  );
}

export function Checks({ checks, go }: { checks: Check[]; go(section: Section): void }) {
  if (!checks.length) return <p>No problems found.</p>;
  return (
    <ul class="checks">
      {checks.map((c) => <li key={c.text} class={c.error ? 'error' : ''}><span>{c.error && <b>Needs fixing: </b>}{c.text}</span>{c.section && <button type="button" class="quiet" onClick={() => go(c.section!)}>Go to setting</button>}</li>)}
    </ul>
  );
}
