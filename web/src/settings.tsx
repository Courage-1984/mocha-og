import type { ComponentChildren } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';
import { contrast } from '../../src/palette/color.js';
import type { Section } from './checks.js';
import type { Draft, Files, Preview } from './protocol.js';
import { Choice, Drop, Field, Looks, NumberField, Picture, Slider, Toggle } from './ui.js';

export interface SettingsProps {
  config: Draft;
  files: Files;
  preview?: Preview;
  focus?: { section: Section; at: number };
  /** Change the config at a path such as "site.name". */
  set(path: string, value: unknown): void;
  /** Store a file and point a config path at it. */
  attach(path: string, folder: string, file: { name: string; data: Uint8Array }): void;
  /** Take out a value, or one item of a list, with a way to undo it. */
  remove(message: string, path: string, index?: number): void;
  fail(message: string): void;
}
const PICTURES = '.svg,.png,.webp,.jpg,.jpeg';
export const logoSpec = (config: Draft) => (typeof config.logo === 'string' ? { src: config.logo } : (config.logo ?? {}));
const at = (path: string) => path.replace(/^\.\//, '');

function Group({ id, title, open, focus, children }: { id: Section; title: string; open?: boolean; focus?: SettingsProps['focus']; children: ComponentChildren }) {
  const box = useRef<HTMLDetailsElement>(null);
  useEffect(() => {
    if (focus?.section !== id || !box.current) return;
    box.current.open = true;
    box.current.querySelector('summary')!.focus();
    box.current.scrollIntoView({ block: 'start' });
  }, [focus]);
  return (
    <details class="group" ref={box} open={open}>
      <summary><h2>{title}</h2></summary>
      <div class="body">{children}</div>
    </details>
  );
}

function LogoSlot({ slot, label, p }: { slot: 'src' | 'icon' | 'black' | 'white' | 'dark'; label: string; p: SettingsProps }) {
  const path = logoSpec(p.config)[slot];
  const data = path ? p.files[at(path)] : undefined;
  return (
    <div class="slot">
      <Drop class={slot === 'src' ? 'main' : `small on-${slot}`} label={path ? `Change ${label}` : `Add ${label}`} accept={PICTURES} onError={p.fail} onFiles={([f]) => p.attach(`logo.${slot}`, 'logo', f!)}>
        {data && <Picture data={data} name={path!} alt={label} />}
      </Drop>
      {path && slot !== 'src' && <button type="button" class="quiet" onClick={() => p.remove(`Removed ${label}.`, `logo.${slot}`)}>Remove {label}</button>}
    </div>
  );
}

function Colour({ name, label, p, path = `colors.${name}` }: { name: 'theme' | 'accent' | 'background' | 'text'; label: string; p: SettingsProps; path?: string }) {
  const own: string = path.split('.').reduce<any>((o, k) => o?.[k], p.config) ?? '';
  const shown = p.preview?.palette[name] ?? '#888888';
  return (
    <div class="colour">
      <input type="color" aria-label={`${label} colour picker`} value={/^#[0-9a-f]{6}$/i.test(own) ? own : shown} onInput={(e) => p.set(path, e.currentTarget.value)} />
      <Field label={label} value={own} placeholder={shown} onChange={(v) => p.set(path, v)} />
    </div>
  );
}

const STYLES: [string, string][] = [['clean', 'Clean'], ['bold', 'Bold'], ['split', 'Split'], ['centered', 'Centred'], ['photo', 'Photo']];
const BACKGROUNDS: [string, string][] = [['plain', 'Plain'], ['gradient', 'Gradient'], ['dots', 'Dots'], ['grid', 'Grid']];
const FONTS: [string, string][] = [['inter', 'Inter, plain and clear'], ['bricolage-grotesque', 'Bricolage Grotesque, friendly'], ['space-grotesk', 'Space Grotesk, technical'], ['fraunces', 'Fraunces, warm with serifs'], ['playfair-display', 'Playfair Display, elegant'], ['jetbrains-mono', 'JetBrains Mono, like code']];
const FONT_FILES = '.ttf,.otf,.woff,.woff2';

const TYPES: [string, string][] = [['website', 'Page'], ['article', 'Article'], ['product', 'Product'], ['service', 'Service'], ['app', 'App']];

function PageForm({ index, p }: { index: number; p: SettingsProps }) {
  const page = p.config.pages[index];
  const count = p.config.pages.length;
  const set = (key: string, value: unknown) => p.set(`pages.${index}.${key}`, value);
  const move = (to: number) => {
    const pages = [...p.config.pages];
    pages.splice(to, 0, ...pages.splice(index, 1));
    p.set('pages', pages);
  };
  const text = (key: string, label: string, extra: object = {}) => <Field label={label} value={page[key]} onChange={(v) => set(key, v)} {...extra} />;
  const sold = page.type === 'product' || page.type === 'service' || page.type === 'app';
  const faq: { question: string; answer: string }[] = page.faq ?? [];
  return (
    <details class="page">
      <summary>{page.title || 'Untitled page'} <code>{page.path || '/'}</code></summary>
      <div class="body">
        {text('path', 'Address on the site', { placeholder: '/about', hint: 'The part after your domain, starting with /' })}
        {text('title', 'Title', { max: 60 })}
        {text('description', 'Description', { area: true, max: 160 })}
        <details class="more">
          <summary>Different words when shared</summary>
          <p class="hint">Shown in link previews and on the card. Leave empty to use the title and description.</p>
          {text('shareTitle', 'Share title', { placeholder: page.title })}
          {text('shareDescription', 'Share description', { area: true, placeholder: page.description })}
          {text('locale', 'Language of this page', { placeholder: p.config.site?.locale || 'en_US' })}
        </details>
        <Choice label="Kind of page" value={page.type ?? 'website'} options={TYPES} onChange={(v) => set('type', v)} />
        {page.type === 'article' && <>
          {text('author', 'Author')}
          <div class="pair">{text('datePublished', 'Published', { type: 'date' })}{text('dateModified', 'Updated', { type: 'date' })}</div>
        </>}
        {sold && <>
          <div class="pair">
            <NumberField label="Price" value={page.price} onChange={(v) => set('price', v)} />
            {text('currency', 'Currency', { placeholder: 'ZAR' })}
          </div>
          {page.type === 'app' ? text('category', 'Kind of app', { placeholder: 'BusinessApplication', hint: 'One of the names Google lists, such as GameApplication or UtilitiesApplication.' }) : text('cta', 'Button text', { placeholder: 'Get a quote' })}
        </>}
        {page.type && !['website', 'app'].includes(page.type) && text('tag', 'Label above the title', { placeholder: 'New' })}
        <Drop class="small" label={page.image ? 'Change picture on the card' : 'Add a picture to the card'} accept=".png,.webp,.jpg,.jpeg" onError={p.fail} onFiles={([f]) => p.attach(`pages.${index}.image`, 'images', f!)}>
          {page.image && <Picture data={p.files[at(page.image)]} name={page.image} alt="Picture on the card" />}
        </Drop>
        {page.image && <button type="button" class="quiet" onClick={() => p.remove('Removed the picture.', `pages.${index}.image`)}>Remove picture</button>}
        <fieldset class="faq">
          <legend>Questions and answers</legend>
          <p class="hint">Added to the page's tags once both boxes are filled. Google stopped showing these in its results in 2026, but other services can still read them.</p>
          {faq.map((f, i) => (
            <div key={i}>
              <Field label={`Question ${i + 1}`} value={f.question} onChange={(v) => set(`faq.${i}.question`, v)} />
              <Field label={`Answer ${i + 1}`} area value={f.answer} onChange={(v) => set(`faq.${i}.answer`, v)} />
              <button type="button" class="quiet" onClick={() => p.remove('Removed the question.', `pages.${index}.faq`, i)}>Remove question {i + 1}</button>
            </div>
          ))}
          <button type="button" onClick={() => set('faq', [...faq, { question: '', answer: '' }])}>Add a question</button>
        </fieldset>
        <div class="row">
          <button type="button" disabled={index === 0} onClick={() => move(index - 1)}>Move up</button>
          <button type="button" disabled={index === count - 1} onClick={() => move(index + 1)}>Move down</button>
          <button type="button" class="quiet" onClick={() => p.remove(`Removed ${page.title || 'the page'}.`, 'pages', index)}>Remove page</button>
        </div>
      </div>
    </details>
  );
}

export function Settings(p: SettingsProps) {
  const { config, preview, set, fail } = p;
  const { site = {}, organization: org = {}, social = {} } = config;
  const [link, setLink] = useState('');
  const palette = preview?.palette;
  const ratio = palette ? contrast(palette.text, palette.background) : 0;
  const text = (path: string, label: string, extra: object = {}) => {
    const value = path.split('.').reduce<any>((o, k) => o?.[k], config);
    return <Field label={label} value={value} onChange={(v) => set(path, v)} {...extra} />;
  };
  const isLink = /^https?:/.test(config.palette ?? '');
  return (
    <section class="settings" aria-label="Settings">
      <Group id="logo" title="Logo" open focus={p.focus}>
        <LogoSlot slot="src" label="logo" p={p} />
        <p class="hint">SVG works best. PNG, WebP and JPEG are fine from 512 pixels. Leave out the background if you can.</p>
        <LogoSlot slot="icon" label="symbol for small icons" p={p} />
        <p class="hint">Wide logos are hard to read in a browser tab. Add just the symbol here if you have one.</p>
        <details class="more">
          <summary>Versions for special cases</summary>
          <p class="hint">These are made for you. Add your own if you have better ones.</p>
          <LogoSlot slot="black" label="black version" p={p} />
          <LogoSlot slot="white" label="white version" p={p} />
          <LogoSlot slot="dark" label="version for dark browser tabs" p={p} />
        </details>
      </Group>
      <Group id="site" title="Site" open focus={p.focus}>
        {text('site.name', 'Name')}
        {text('site.url', 'Web address', { type: 'url', placeholder: 'https://example.com', hint: 'Include the folder if the site lives in one, as on GitHub Pages.' })}
        {text('site.description', 'What the site is about', { area: true })}
        <div class="pair">
          {text('site.locale', 'Language and country', { placeholder: 'en_US' })}
          {text('site.twitter', 'X (Twitter) handle', { placeholder: '@name' })}
        </div>
      </Group>
      <Group id="colours" title="Colours" open focus={p.focus}>
        {preview && preview.colors.length > 0 && (
          <div class="found">
            <p>Found in your logo. Pick one as the main colour:</p>
            <div class="row">
              {preview.colors.slice(0, 6).map(({ hex }) => <button key={hex} type="button" class="swatch" aria-label={`Use ${hex} as main colour`} title={hex} style={{ backgroundColor: hex }} onClick={() => set('colors.theme', hex)} />)}
            </div>
          </div>
        )}
        <div class="pair">
          <Colour name="theme" label="Main" p={p} />
          <Colour name="accent" label="Accent" p={p} />
          <Colour name="background" label="Background" p={p} />
          <Colour name="text" label="Text" p={p} />
        </div>
        <p class="hint">Leave a box empty to have the colour picked for you.</p>
        {palette && <p class={ratio < 4.5 ? 'hint bad' : 'hint'}>Text on background: {ratio.toFixed(1)} to 1. {ratio < 4.5 ? 'That is hard to read; aim for 4.5 or more.' : 'Easy to read.'}</p>}
        <details class="more">
          <summary>Bring in a palette</summary>
          <form class="inline" onSubmit={(e) => { e.preventDefault(); set('palette', link.trim()); }}>
            <Field label="Coolors link" value={link} placeholder="https://coolors.co/264653-2a9d8f" onChange={setLink} />
            <button>Use link</button>
          </form>
          <Drop class="small" label="Or add a token file (JSON, including Figma variables)" accept=".json" onError={fail} onFiles={([f]) => p.attach('palette', 'palette', f!)} />
          {config.palette && <p class="hint">Using {isLink ? 'your Coolors link' : config.palette}. <button type="button" class="quiet" onClick={() => { p.remove('Removed the palette.', 'palette'); setLink(''); }}>Remove palette</button></p>}
        </details>
      </Group>
      <Group id="cards" title="Share images" focus={p.focus}>
        <Looks label="Style" value={social.style ?? 'clean'} options={STYLES} colors={palette} onChange={(v) => set('social.style', v)} />
        {social.style === 'photo' && !config.pages?.some((page: Draft) => page.image) && <p class="hint">Add a picture to a page, under Pages, to fill its card with it. Pages without one look like Clean.</p>}
        <Looks label="Background" value={social.background ?? 'plain'} options={BACKGROUNDS} colors={palette} onChange={(v) => set('social.background', v)} />
        {social.fonts?.regular ? null : (
          <div class="field">
            <label for="card-font">Font for titles</label>
            <select id="card-font" value={social.font ?? 'inter'} onChange={(e) => set('social.font', e.currentTarget.value)}>{FONTS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select>
          </div>
        )}
        <details class="more" open={Boolean(social.fonts?.regular)}>
          <summary>Use your own font</summary>
          <Drop class="small" label={social.fonts?.regular ? 'Change the regular font' : 'Add the regular font (TTF, OTF, WOFF or WOFF2)'} accept={FONT_FILES} onError={fail} onFiles={([f]) => p.attach('social.fonts.regular', 'fonts', f!)} />
          {social.fonts?.regular && <>
            <Drop class="small" label={social.fonts.bold ? 'Change the bold font' : 'Add the bold font, for titles'} accept={FONT_FILES} onError={fail} onFiles={([f]) => p.attach('social.fonts.bold', 'fonts', f!)} />
            <p class="hint">Using {[social.fonts.regular, social.fonts.bold].filter(Boolean).map((f: string) => f.split('/').pop()).join(' and ')}. <button type="button" class="quiet" onClick={() => p.remove('Removed your font.', 'social.fonts')}>Remove your font</button></p>
          </>}
        </details>
        {text('social.tagline', 'Line on the profile covers', { placeholder: site.description || 'Same as the site description' })}
        <Toggle label="Square share images too" checked={social.square ?? true} onChange={(v) => set('social.square', v)} />
        <Toggle label="Profile covers and avatar" checked={social.banners ?? true} onChange={(v) => set('social.banners', v)} />
      </Group>
      <Group id="pages" title={`Pages (${config.pages?.length ?? 0})`} focus={p.focus}>
        <p class="hint">Each page gets its own share image and tags.</p>
        {(config.pages ?? []).map((_: unknown, i: number) => <PageForm key={i} index={i} p={p} />)}
        <button type="button" onClick={() => set('pages', [...(config.pages ?? []), { path: `/page-${(config.pages?.length ?? 0) + 1}`, title: 'New page', description: '', type: 'website' }])}>Add a page</button>
      </Group>
      <Group id="icons" title="Icons" focus={p.focus}>
        <Choice label="Which sizes" value={config.icons?.preset ?? 'lean'} options={[['lean', 'What browsers use today'], ['full', 'Every size, old devices too']]} onChange={(v) => set('icons.preset', v)} />
        <Choice label="Shape behind browser tab icons" value={config.icons?.shape ?? 'none'} options={[['none', 'None'], ['rounded', 'Rounded'], ['circle', 'Circle']]} onChange={(v) => set('icons.shape', v)} />
        <Colour name="background" label="Colour behind icons" path="icons.background" p={p} />
        <p class="hint">Used for phone icons, the profile picture and shaped tab icons.</p>
        <Slider label="Space around tab icons" value={Math.round((config.icons?.padding ?? { none: 0, rounded: 0.14, circle: 0.2 }[(config.icons?.shape ?? 'none') as 'none']) * 100)} max={40} onChange={(v) => set('icons.padding', v / 100)} />
        <Toggle label="Cut empty space around the logo in tab icons" checked={config.icons?.trim ?? true} onChange={(v) => set('icons.trim', v)} />
        <p class="hint">To swap in a hand-made icon, open All files and choose Replace.</p>
      </Group>
      <Group id="organisation" title="Organisation" focus={p.focus}>
        <p class="hint">Search engines read this. It is added to every page and is visible to anyone, so only enter public details.</p>
        <div class="field">
          <label for="org-type">Kind</label>
          <select id="org-type" value={org.type ?? 'Organization'} onChange={(e) => set('organization.type', e.currentTarget.value)}>
            {[['Organization', 'Organisation'], ['LocalBusiness', 'Local business'], ['ProfessionalService', 'Professional service'], ['Store', 'Shop'], ['Restaurant', 'Restaurant']].map(([v, l]) => <option key={v} value={v}>{l}</option>)}
          </select>
        </div>
        {text('organization.legalName', 'Legal name')}
        <div class="pair">{text('organization.email', 'Public email', { type: 'email' })}{text('organization.telephone', 'Public phone number', { type: 'tel' })}</div>
        {text('organization.address.streetAddress', 'Street')}
        <div class="pair">
          {text('organization.address.addressLocality', 'City')}
          {text('organization.address.addressRegion', 'Province or state')}
          {text('organization.address.postalCode', 'Postal code')}
          {text('organization.address.addressCountry', 'Country code', { placeholder: 'ZA' })}
        </div>
        <Field area label="Profile links, one per line" value={(org.sameAs ?? []).join('\n')} onChange={(v) => set('organization.sameAs', v ? v.split('\n') : '')} />
      </Group>
      <Group id="advanced" title="Advanced" focus={p.focus}>
        <Toggle label="Sitemap, which lists your pages for search engines" checked={config.siteFiles?.sitemap ?? true} onChange={(v) => set('siteFiles.sitemap', v)} />
        <Toggle label="robots.txt, which lets crawlers in and points to the sitemap" checked={config.siteFiles?.robots ?? true} onChange={(v) => set('siteFiles.robots', v)} />
        <Toggle label="llms.txt, an overview for AI tools" checked={config.siteFiles?.llms ?? false} onChange={(v) => set('siteFiles.llms', v)} />
        <p class="hint">These go at the top of your site. If you already have a robots.txt or sitemap, keep yours. A site in a folder gets no robots.txt, as crawlers would not read it there.</p>
        {text('publicPath', 'Folder the files are served from', { placeholder: 'Taken from the web address' })}
        <Drop class="small" label="Add a font for other scripts (Hebrew, Arabic, Japanese and so on)" accept=".ttf,.otf,.woff,.woff2" onError={fail} onFiles={([f]) => p.attach(`social.fallbackFonts.${social.fallbackFonts?.length ?? 0}`, 'fonts', f!)} />
        {(social.fallbackFonts ?? []).map((f: string, i: number) => (
          <p class="hint" key={f}>{f.split('/').pop()} <button type="button" class="quiet" onClick={() => p.remove('Removed the font.', 'social.fallbackFonts', i)}>Remove</button></p>
        ))}
      </Group>
    </section>
  );
}
