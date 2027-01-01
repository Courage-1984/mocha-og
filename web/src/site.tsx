import { useEffect, useState } from 'preact/hooks';
import type { Finding, Level, PageAudit } from '../../src/audit/index.js';
import { toBytes } from '../../src/util.js';
import { call } from './client.js';
import { Post, Result, Tab } from './mocks.js';
import type { Draft, Files, SitePictures, SiteReport } from './protocol.js';
import { Choice, download, Drop, Toggle } from './ui.js';

const STATUS = { change: 'Will change', same: 'Already up to date', skipped: 'Left alone' };
const LEVELS: Record<Level, string> = { error: 'Broken', warning: 'Worth fixing', tip: 'Tip' };
const ORDER: Level[] = ['error', 'warning', 'tip'];
const count = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;
const problems = (page: PageAudit) => page.findings.filter((f) => f.level !== 'tip').length;

function Findings({ list, none }: { list: Finding[]; none: string }) {
  if (!list.length) return <p>{none}</p>;
  const sorted = [...list].sort((a, b) => ORDER.indexOf(a.level) - ORDER.indexOf(b.level));
  return (
    <ul class="checks">
      {sorted.map((f) => <li key={f.message} class={f.level === 'error' ? 'error' : ''}><span><b>{LEVELS[f.level]}: </b>{f.message} <span class="soft">{f.fix}</span></span></li>)}
    </ul>
  );
}

/** How one page looks in a shared link, a browser tab and search results. */
function Look({ title, page, after }: { title: string; page: PageAudit; after: boolean }) {
  const [pictures, setPictures] = useState<SitePictures>();
  useEffect(() => {
    let live = true;
    setPictures(undefined);
    void call('sitePictures', { name: page.name, after }).then((p) => live && setPictures(p));
    return () => { live = false; };
  }, [page, after]);
  const { facts } = page;
  const { host } = new URL(page.url);
  const missing = !facts.image ? 'No picture' : pictures && !pictures.image ? 'This picture is not among the files you added' : undefined;
  return (
    <section class="look-at">
      <h2>{title}</h2>
      {facts.hidden ? <p class="hint">This page is an error page or hidden from search engines, so only its icon matters.</p>
        : <Post host={host} title={facts.shareTitle ?? '(no title)'} description={facts.shareDescription ?? ''} image={pictures?.image?.data} name={pictures?.image?.name ?? 'x.png'} alt={`Share image, ${title.toLowerCase()}`} missing={missing} />}
      <Tab title={facts.title ?? page.url} icon={pictures?.icon?.data} name={pictures?.icon?.name ?? 'x.png'} none={Boolean(pictures && !pictures.icon)} />
      {!facts.hidden && <Result site={host} address={host} title={facts.title ?? page.url} description={facts.description} icon={pictures?.icon?.data} name={pictures?.icon?.name ?? 'x.png'} none={Boolean(pictures && !pictures.icon)} />}
    </section>
  );
}

/** How many pages and other files were added. The engine keeps the files themselves. */
export type Added = { pages: number; others: number } | undefined;
export function Site({ config, files, ready, site, setSite, fail, say, toStudio }: { config: Draft; files: Files; ready: boolean; site: Added; setSite(site: Added): void; fail(m: string): void; say(m: string): void; toStudio(): void }) {
  const [report, setReport] = useState<SiteReport>();
  const [name, setName] = useState('');
  const [pasted, setPasted] = useState('');
  const [mode, setMode] = useState<'keep' | 'replace'>('keep');
  const [overwrite, setOverwrite] = useState(false);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!site) return;
    let live = true;
    call('auditSite', { config: ready ? config : undefined, replace: mode === 'replace' }).then((r) => {
      if (!live) return;
      setReport(r);
      setName((now) => (r.before.pages.some((p) => p.name === now) ? now : ([...r.before.pages].sort((a, b) => problems(b) - problems(a))[0]?.name ?? '')));
    }, (e) => { if (live) { setSite(undefined); fail(e.message); } });
    return () => { live = false; };
  }, [site, mode, ready, ready && files, ready && JSON.stringify(config)]);

  const load = (list: { name: string; data: Uint8Array }[]) =>
    call('loadSite', { files: list }).then((s) => { setReport(undefined); setOverwrite(false); setSite(s); }, (e) => { setSite(undefined); fail(e.message); });
  const pack = async () => {
    setBusy(true);
    try {
      download(await call('packSite', { config, replace: mode === 'replace', overwrite }), 'site-with-tags.zip');
      say('Downloaded site-with-tags.zip.');
    } catch (e) {
      fail((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const { before, after, plan } = report ?? {};
  const page = before?.pages.find((p) => p.name === name);
  const fixed = after?.pages.find((p) => p.name === name);
  const changes = plan?.pages.filter((p) => p.status === 'change').length ?? 0;
  const total = (level: Level, list: SiteReport['before']) => [...list.findings, ...list.pages.flatMap((p) => p.findings)].filter((f) => f.level === level).length;
  return (
    <main class="fixer">
      <h1>Check and fix your site</h1>
      <p class="wide">Add your pages to see how they look today when someone shares them, and what is wrong. With your logo in the studio you also get them back fixed. Everything is read in your browser and never uploaded.</p>
      <div class="ways">
        <Drop class="main" multiple limitMb={150} label="Add HTML files or a zip of your site" accept=".html,.htm,.zip" onError={fail} onFiles={(f) => void load(f)} />
        <form class="field" onSubmit={(e) => { e.preventDefault(); void load([{ name: 'index.html', data: toBytes(pasted) }]); }}>
          <label for="pasted">Or paste the HTML of one page</label>
          <textarea id="pasted" rows={4} spellcheck={false} value={pasted} placeholder="<!doctype html>" onInput={(e) => setPasted(e.currentTarget.value)} />
          <button disabled={!pasted.trim()}>Check this page</button>
        </form>
      </div>
      <details class="more wide">
        <summary>Check a live address instead</summary>
        <p class="hint">Browsers do not let this page open another site for you. The command line tool can, but it is not on npm yet, so it takes a few steps. You need <a href="https://nodejs.org/">Node.js</a> 20.12 or newer and Git.</p>
        <pre tabIndex={0} aria-label="Commands to check a live address">{`git clone https://github.com/Courage-1984/mocha-og.git
cd mocha-og
npm install
npm run build
npm link
mocha-og check https://example.com`}</pre>
        <p class="hint">Without it, open the page in your browser, view its source, and paste that in the box above.</p>
      </details>
      {site && <p role="status"><b>{count(site.pages, 'page')}{site.others ? ` and ${count(site.others, 'other file')}` : ''}.</b> {before ? `${total('error', before)} broken, ${total('warning', before)} worth fixing, ${count(total('tip', before), 'tip')}.` : 'Checking…'}</p>}
      {before && page && <>
        {before.pages.length > 1 && (
          <div class="field picker">
            <label for="site-page">Page</label>
            <select id="site-page" value={name} onChange={(e) => setName(e.currentTarget.value)}>
              {before.pages.map((p) => <option key={p.name} value={p.name}>{p.name}{problems(p) ? ` (${count(problems(p), 'problem')})` : ''}</option>)}
            </select>
          </div>
        )}
        <div class="sides">
          <Look title="Today" page={page} after={false} />
          {fixed && <Look title="With mocha-og" page={fixed} after />}
        </div>
        <section class="list"><h2>What to fix on this page</h2><Findings list={page.findings} none="Nothing. This page is in good shape." /></section>
        {fixed && problems(fixed) > 0 && <section class="list"><h2>Still up to you</h2><p>mocha-og cannot do these for you on this page.</p><Findings list={fixed.findings.filter((f) => f.level !== 'tip')} none="" /></section>}
        {before.findings.length > 0 && <section class="list"><h2>Across the site</h2><Findings list={before.findings} none="" /></section>}
      </>}
      {before && !before.pages.length && <p>These pages only send visitors on to other ones, so there is nothing to check.</p>}
      {before && !ready && (
        <section class="list"><h2>Get it fixed</h2><p>Add your logo and site details in the studio. Then come back here to put the icons, share images and tags into these pages.</p><button type="button" class="primary" onClick={toStudio}>Go to the studio</button></section>
      )}
      {plan && after && (
        <section class="list">
          <h2>Get it fixed</h2>
          <p>{changes ? `${count(changes, 'page')} will change. That leaves ${total('error', after)} broken and ${total('warning', after)} worth fixing.` : 'These pages already have everything.'}</p>
          <Choice label="When a page already has a tag" value={mode} options={[['keep', 'Keep what is there'], ['replace', 'Replace it with mine']] as ['keep' | 'replace', string][]} onChange={(v) => setMode(v)} />
          {plan.notes.map((note) => <p class="hint" key={note}>{note}</p>)}
          {plan.clashes.length > 0 && <Toggle label={`Overwrite ${count(plan.clashes.length, 'file')} the site already has (${plan.clashes.slice(0, 3).join(', ')}${plan.clashes.length > 3 ? '…' : ''})`} checked={overwrite} onChange={setOverwrite} />}
          <button type="button" class="primary" disabled={busy || !changes} onClick={() => void pack()}>{busy ? 'Preparing…' : 'Download the fixed site'}</button>
          <details class="more">
            <summary>What happens to each page</summary>
            <div class="scroll" tabIndex={0} role="region" aria-label="What happens to each page">
              <table>
                <thead><tr><th>Page</th><th>Result</th><th>Details</th></tr></thead>
                <tbody>{plan.pages.map((p) => <tr key={p.file}><td><code>{p.file}</code></td><td>{STATUS[p.status]}</td><td>{p.iconsOnly ? 'Icons only, as it is an error page or hidden from search engines. ' : ''}{p.reason ? `Because ${p.reason}` : p.kept.length ? `Keeps its own ${p.kept.map((k) => k.replace(/^(meta|link):/, '').replace('jsonld', 'structured data')).join(', ')}` : ''}</td></tr>)}</tbody>
              </table>
            </div>
          </details>
          <p class="hint">Do this again after every new build of your site, because a build usually replaces these pages.</p>
        </section>
      )}
    </main>
  );
}
