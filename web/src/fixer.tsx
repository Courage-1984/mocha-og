import { useEffect, useState } from 'preact/hooks';
import { call } from './client.js';
import type { Draft, Files, HtmlPlan } from './protocol.js';
import { Choice, download, Drop, Toggle } from './ui.js';

const STATUS = { change: 'Will change', same: 'Already up to date', skipped: 'Left alone' };

export function Fixer({ config, files, ready, fail, say }: { config: Draft; files: Files; ready: boolean; fail(m: string): void; say(m: string): void }) {
  const [site, setSite] = useState<{ pages: number; others: number }>();
  const [plan, setPlan] = useState<HtmlPlan>();
  const [mode, setMode] = useState<'keep' | 'replace'>('keep');
  const [overwrite, setOverwrite] = useState(false);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!site || !ready) return;
    let live = true;
    setPlan(undefined);
    call('planSite', { config, replace: mode === 'replace' }).then((p) => live && setPlan(p), (e) => live && fail(e.message));
    return () => { live = false; };
  }, [site, mode, ready, files, JSON.stringify(config)]);
  if (!ready) return <main class="fixer"><h1>Fix my HTML</h1><p>First add a logo and your site details in the studio. This page then puts the finished tags into your pages.</p></main>;
  const changes = plan?.pages.filter((p) => p.status === 'change').length ?? 0;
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
  return (
    <main class="fixer">
      <h1>Fix my HTML</h1>
      <p>Add your finished pages and get them back with icons, share images and tags in place. They are read in your browser and never uploaded.</p>
      <Drop class="main" multiple limitMb={150} label="Add HTML files or a zip of your site" accept=".html,.htm,.zip" onError={fail} onFiles={(f) => call('loadSite', { files: f }).then((s) => { setPlan(undefined); setSite(s); }, (e) => { setSite(undefined); fail(e.message); })} />
      {site && <>
        <p role="status">{site.pages} {site.pages === 1 ? 'page' : 'pages'}{site.others ? ` and ${site.others} other files` : ''}. {plan ? `${changes} will change.` : 'Checking…'}</p>
        <Choice label="When a page already has a tag" value={mode} options={[["keep", "Keep what is there"], ["replace", "Replace it with mine"]] as ["keep" | "replace", string][]} onChange={(v) => setMode(v)} />
        {plan && plan.clashes.length > 0 && <Toggle label={`Overwrite ${plan.clashes.length} files the site already has (${plan.clashes.slice(0, 3).join(', ')}${plan.clashes.length > 3 ? '…' : ''})`} checked={overwrite} onChange={setOverwrite} />}
        {plan && <>
          <button type="button" class="primary" disabled={busy || !changes} onClick={() => void pack()}>{busy ? 'Preparing…' : 'Download the fixed site'}</button>
          <div class="scroll" tabIndex={0} role="region" aria-label="What happens to each page">
            <table>
              <thead><tr><th>Page</th><th>Result</th><th>Details</th></tr></thead>
              <tbody>{plan.pages.map((p) => <tr key={p.file}><td><code>{p.file}</code></td><td>{STATUS[p.status]}</td><td>{p.iconsOnly ? 'Icons only, as it is an error page or hidden from search engines. ' : ''}{p.reason ? `Because ${p.reason}` : p.kept.length ? `Keeps its own ${p.kept.map((k) => k.replace(/^(meta|link):/, '').replace('jsonld', 'structured data')).join(', ')}` : ''}</td></tr>)}</tbody>
            </table>
          </div>
        </>}
        <p class="hint">Do this again after every new build of your site, because a build usually replaces these pages.</p>
      </>}
    </main>
  );
}
