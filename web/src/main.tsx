import '@fontsource-variable/bricolage-grotesque/wght.css';
import { render } from 'preact';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'preact/hooks';
import demoLogo from '../../examples/demo/logo.svg?url';
import markUrl from '../logo.svg?url';
import { toCheck, toErrors, type Check, type Section } from './checks.js';
import { call, syncFiles } from './client.js';
import { Site, type Added } from './site.js';
import { blankProject, catchUp, deleteProject, forgetful, isBlank, isNewerElsewhere, lastId, listProjects, ready, rememberId, saveProject, setReminded, wasReminded, type Project } from './projects.js';
import { cardPath } from '../../src/social/sizes.js';
import type { Draft, Preview } from './protocol.js';
import { AllFiles, Checks, Code, Previews } from './results.js';
import { logoSpec, Settings } from './settings.js';
import './style.css';
import { download, Drop, Tabs } from './ui.js';

const DEMO: Draft = {
  site: { name: 'Bean There', url: 'https://beanthere.example', description: 'Small-batch coffee, roasted on Tuesdays.' },
  social: { style: 'split' },
  pages: [
    { path: '/', title: 'Coffee roasted on Tuesdays', description: 'Small-batch beans, posted the same day they leave the roaster.', type: 'website' },
    { path: '/journal/dialling-in', type: 'article', tag: 'Brewing', author: 'Robin Vale', datePublished: '2026-03-04', title: 'Dialling in a new bag without wasting half of it', description: 'Three shots, one variable at a time.' },
    { path: '/shop/house-blend', type: 'product', title: 'House blend, 1 kg', description: 'Cocoa, hazelnut, a little orange.', price: 24, currency: 'USD', cta: 'Order a bag' },
  ],
};

/** Copy of an object with one path changed. */
function withPath(object: any, path: string[], value: unknown): any {
  const [key, ...rest] = path;
  if (key === undefined) return value;
  const copy = Array.isArray(object) ? [...object] : { ...object };
  copy[key as never] = withPath(object?.[key] ?? (/^\d+$/.test(rest[0] ?? '') ? [] : {}), rest, value) as never;
  return copy;
}

const valueAt = (object: any, path: string[]) => path.reduce((o, key) => o?.[key], object);

const fileName = (text: string) => text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-|-$/g, '') || 'project';

/** Files the config still points at. Removed ones are dropped when saving. */
function usedFiles(project: Project): Project {
  const text = JSON.stringify(project.config);
  const files = Object.fromEntries(Object.entries(project.files).filter(([name]) => text.includes(JSON.stringify(name).slice(1, -1))));
  return { ...project, files };
}

type View = 'previews' | 'files' | 'code' | 'checks';

function App() {
  const [projects, setProjects] = useState<Project[]>([]);
  const [project, setProject] = useState<Project>();
  const [preview, setPreview] = useState<Preview>();
  const [errors, setErrors] = useState<Check[]>([]);
  const [view, setView] = useState<View>('previews');
  const [mode, setMode] = useState<'studio' | 'html'>('studio');
  const [page, setPage] = useState(0);
  /** The page to draw first. Changes when someone goes to one whose card is not ready yet. */
  const [first, setFirst] = useState(0);
  /** On small screens only one of the two is shown. */
  const [pane, setPane] = useState<'settings' | 'results'>('results');
  const [focus, setFocus] = useState<{ section: Section; at: number }>();
  /** Pages added under Check and fix. Kept here, as people go to the studio and come back. */
  const [site, setSite] = useState<Added>();
  const [toast, setToast] = useState<{ text: string; bad?: boolean; undo?: () => void }>();
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState(true);
  /** Another tab saved this project, so this one waits for a choice before it saves again. */
  const [behind, setBehind] = useState(false);
  /** The version that is already in storage. */
  const kept = useRef<Project | undefined>(undefined);
  /** Projects whose owner knows that this browser may delete them. */
  const [told, setTold] = useState<string[]>([]);
  const live = useRef(project);
  live.current = project;

  useEffect(() => {
    listProjects().catch(() => { setSaved(false); return [] as Project[]; }).then((all) => {
      const list = all.filter((p) => !isBlank(p));
      setProjects(list);
      setProject((kept.current = list.find((p) => p.id === lastId()) ?? list[0] ?? blankProject()));
    });
  }, []);

  const save = (next = live.current) => {
    if (!next || next === kept.current || isBlank(next)) return;
    void saveProject(usedFiles(next)).then((done) => {
      setSaved(true);
      if (done) kept.current = next;
      else if (live.current?.id === next.id) setBehind(true);
    }, () => setSaved(false));
  };
  // Coming back to this tab is the moment to find out that another one went ahead.
  useEffect(() => {
    addEventListener('focus', () => void (live.current && isNewerElsewhere(live.current.id).then((newer) => newer && setBehind(true), () => undefined)));
  }, []);

  const config = useMemo(() => ready(project?.config), [project?.config]);
  const hasLogo = Boolean(logoSpec(project?.config ?? {}).src);

  // Save a moment after the last change, and at once when the page is hidden.
  useEffect(() => {
    if (!project || isBlank(project)) return;
    rememberId(project.id);
    const timer = setTimeout(() => !behind && save(project), 400);
    const hide = () => document.visibilityState === 'hidden' && !behind && save(project);
    document.addEventListener('visibilitychange', hide);
    setProjects((list) => (list.some((p) => p.id === project.id) ? list.map((p) => (p.id === project.id ? project : p)) : [...list, project]));
    return () => { clearTimeout(timer); document.removeEventListener('visibilitychange', hide); };
  }, [project, behind]);

  useEffect(() => {
    if (!project) return;
    syncFiles(project.files);
    if (!hasLogo) { setPreview(undefined); setErrors([]); return; }
    let current = true;
    const show = (p?: Preview) => { if (current && p) { setPreview(p); setErrors([]); } };
    const timer = setTimeout(() => call('preview', { config, page: first }, show).then(show, (e) => current && setErrors(toErrors(e.message))), 250);
    return () => { current = false; clearTimeout(timer); };
  }, [config, project?.files, hasLogo, first]);

  useEffect(() => {
    const shown = config.pages?.[page];
    if (preview && shown && !preview.files[`public/${cardPath(shown)}`]) setFirst(page);
  }, [page, preview]);

  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => setToast(undefined), toast.undo || toast.bad ? 10_000 : 4000);
    return () => clearTimeout(timer);
  }, [toast]);

  // The introduction in index.html is for people who have nothing open yet.
  const introduce = Boolean(project) && !hasLogo && mode === 'studio';
  // The page comes with its first screen as plain HTML. It stays until there is something to put in its place, so the page is never empty.
  useLayoutEffect(() => {
    if (!project) return;
    document.getElementById('first')?.remove();
    document.body.classList.toggle('working', !introduce);
  }, [introduce, Boolean(project)]);

  if (!project) return null;
  const say = (text: string) => setToast({ text });
  const fail = (text: string) => setToast({ text, bad: true });
  const change = (edit: (p: Project) => Project) => setProject((p) => edit(p!));
  const set = (path: string, value: unknown) => change((p) => ({ ...p, config: withPath(p.config, path.split('.'), value) }));
  const attach = (path: string | string[], folder: string, file: { name: string; data: Uint8Array }) => change((p) => {
    // A number keeps two different files with one name apart.
    const [, stem, ext = ''] = /^(.*?)(\.[^.]+)?$/.exec(file.name.split('/').pop()!)!;
    let name = `${folder}/${fileName(stem!)}${ext.toLowerCase()}`;
    for (let n = 2; p.files[name]; n++) name = `${folder}/${fileName(stem!)}-${n}${ext.toLowerCase()}`;
    const steps = Array.isArray(path) ? path : path.split('.');
    const config = steps[0] === 'logo' ? { ...p.config, logo: logoSpec(p.config) } : p.config;
    return { ...p, config: withPath(config, steps, name), files: { ...p.files, [name]: file.data } };
  });
  /** Take something out of the config. Undo puts back just that, and only in the project it came from. */
  const remove = (text: string, path: string | string[], index?: number) => {
    const { id, config } = live.current!;
    const steps = Array.isArray(path) ? path : path.split('.');
    const old = valueAt(config, steps);
    const put = (value: (now: any) => unknown) => change((p) => (p.id === id ? { ...p, config: withPath(p.config, steps, value(valueAt(p.config, steps))) } : p));
    if (index === undefined) put(() => undefined);
    else put((list: unknown[]) => list.filter((_, i) => i !== index));
    setToast({ text, undo: () => put((now: unknown[] = []) => (index === undefined ? old : [...now.slice(0, index), old[index], ...now.slice(index)])) });
  };
  const show = (next: Project) => { setToast(undefined); setPreview(undefined); setErrors([]); setPage(0); setBehind(false); setProject(next); };
  /** Switch project. The last edit may be younger than the pause before saving, so save it first. */
  const open = (next: Project) => { if (!behind) save(); show(next); };
  const loadNewer = () => void catchUp(project.id).then((newer) => { if (newer) show((kept.current = newer)); else keepMine(); }, () => fail('That version could not be read.'));
  /** Forgetting what was saved makes the next save happen, also without an edit. */
  const keepMine = () => { kept.current = undefined; void catchUp(project.id).then(() => setBehind(false), () => setBehind(false)); };
  const tryDemo = async () => {
    const data = new Uint8Array(await (await fetch(demoLogo)).arrayBuffer());
    change((p) => ({ ...p, name: 'Example', config: { ...DEMO, logo: { src: 'logo/logo.svg' } }, files: { 'logo/logo.svg': data } }));
  };
  const removeProject = async () => {
    if (!confirm(`Delete the project "${project.name}" from this browser? This cannot be undone.`)) return;
    await deleteProject(project.id).catch(() => undefined);
    const rest = projects.filter((p) => p.id !== project.id);
    setProjects(rest);
    show(rest[0] ?? blankProject());
  };
  const work = async (action: () => Promise<void>) => {
    setBusy(true);
    try { await action(); } catch (e) { fail(toErrors((e as Error).message)[0]!.text); } finally { setBusy(false); }
  };
  const remind = () => { setReminded(project.id); setTold([...told, project.id]); };
  const exportProject = () => work(async () => {
    syncFiles(usedFiles(project).files);
    download(await call('exportProject', { config }), `${fileName(project.name)}.mocha-og.zip`);
    syncFiles(project.files);
    remind();
    if (config.social?.fonts || config.social?.fallbackFonts) say("Exported, with your font inside. Check the font's licence before you share the project.");
  });
  const importProject = (file: { name: string; data: Uint8Array }) => work(async () => {
    const { config, files } = await call('importProject', file);
    open({ ...blankProject(), name: config.site.name, config, files });
    say('Project imported.');
  });
  const pack = () => work(async () => {
    download(await call('pack', { config }), `${fileName(config.site.name)}-assets.zip`);
    say('Downloaded. Upload everything in the public folder to your site.');
  });

  const checks = [...errors, ...(preview?.warnings ?? []).map(toCheck)];
  const unique = checks.filter((c, i) => checks.findIndex((o) => o.text === c.text) === i);
  const known = projects.some((p) => p.id === project.id) ? projects : [...projects, project];
  const usable = hasLogo && Boolean(preview) && !errors.length;
  const atRisk = forgetful();
  const warn = atRisk && hasLogo && config.site?.url !== DEMO.site.url && !told.includes(project.id) && !wasReminded(project.id);
  const go = (section: Section) => { setPane('settings'); setFocus({ section, at: Date.now() }); };

  return (
    <>
      <header>
        <a class="brand" href={import.meta.env.BASE_URL}><img src={markUrl} alt="" /><span>mocha-og</span></a>
        <nav aria-label="Main">
          <button type="button" aria-current={mode === 'studio' ? 'page' : undefined} onClick={() => setMode('studio')}>Studio</button>
          <button type="button" aria-current={mode === 'html' ? 'page' : undefined} onClick={() => setMode('html')}>Check and fix</button>
        </nav>
        <details class="menu">
          <summary><span>{project.name}</span></summary>
          <div>
            {known.length > 1 && <div class="field"><label for="project">Open project</label>
              <select id="project" value={project.id} onChange={(e) => open(known.find((p) => p.id === e.currentTarget.value)!)}>{known.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></div>}
            <div class="field"><label for="project-name">Project name</label><input id="project-name" value={project.name} onInput={(e) => { const name = e.currentTarget.value; change((p) => ({ ...p, name })); }} /></div>
            <button type="button" onClick={() => open(isBlank(project) ? project : blankProject())}>New project</button>
            <button type="button" disabled={busy} onClick={() => void exportProject()}>Export project</button>
            <Drop class="mini" limitMb={150} label="Import project" accept=".zip,.json" onError={fail} onFiles={([f]) => void importProject(f!)} />
            <button type="button" class="quiet" onClick={() => void removeProject()}>Delete project</button>
            <p class="hint">{saved && atRisk ? 'Saved in this browser only, which can delete it after about a week without a visit. Export a copy to keep it.' : saved ? 'Saved in this browser only. Export a copy to keep it safe or use it with the command line tool.' : 'This browser is not letting the page save. Export your project before you close it.'}</p>
          </div>
        </details>
        <button type="button" class="primary" disabled={!usable || busy} onClick={() => void pack()}>{busy ? 'Preparing…' : <>Download<span class="rest"> everything</span></>}</button>
      </header>
      {!saved && !isBlank(project) && <div class="remind" role="alert"><p><b>This project is not being saved.</b> This browser is out of room or does not let the page save. Export a copy before you close the page.</p><button type="button" disabled={busy} onClick={() => void exportProject()}>Export it now</button></div>}
      {warn && saved && <div class="remind" role="note"><p><b>Keep a copy of this project.</b> This browser can delete what websites save after about a week without a visit.</p><div class="row"><button type="button" disabled={busy} onClick={() => void exportProject()}>Export it now</button><button type="button" class="quiet" onClick={remind}>Hide this</button></div></div>}
      {mode === 'html' ? <Site site={site} setSite={setSite} config={config} files={project.files} ready={usable} fail={fail} say={say} toStudio={() => setMode('studio')} /> : (
        <main class={hasLogo ? `studio show-${pane}` : ''}>
          {hasLogo && <h1 class="sr">mocha-og studio</h1>}
          {hasLogo && <Settings config={project.config} files={project.files} preview={preview} focus={focus} set={set} attach={attach} remove={remove} fail={fail} />}
          <section class="results" aria-label="Results">
            {!hasLogo ? (
              <div class="welcome">
                <h1>One logo in, every icon and share image out</h1>
                <p>Add your logo to get favicons, app icons, share images, profile covers, logo versions and the tags to go with them. It all happens in your browser, so your files stay with you.</p>
                <Drop class="main" label="Add your logo" accept=".svg,.png,.webp,.jpg,.jpeg" onError={fail} onFiles={([f]) => attach('logo.src', 'logo', f!)} />
                <button type="button" onClick={() => void tryDemo().catch(() => fail('The example could not be loaded. Check your connection.'))}>Try the example</button>
              </div>
            ) : (
              <>
                <Tabs<View> label="Results" value={view} onChange={(v) => setView(v)} tabs={[['previews', 'Previews'], ['files', 'All files'], ['code', 'Code'], ['checks', <>Checks{unique.length > 0 && <span class="badge">{unique.length}<span class="sr"> to look at</span></span>}</>]]} />
                <div id="results" role="tabpanel" aria-labelledby={`tab-${view}`}>
                  {errors.length > 0 && view !== 'checks' && <div class="notice"><Checks checks={errors} go={go} /></div>}
                  {view === 'checks' ? <Checks checks={unique} go={go} />
                    : !preview ? (errors.length ? null : <p role="status">Drawing previews… The first time takes a few seconds.</p>)
                    : view === 'previews' ? <Previews config={project.config} preview={preview} page={page} setPage={setPage} />
                    : view === 'code' ? <Code config={project.config} preview={preview} page={page} setPage={setPage} say={say} />
                    : <AllFiles config={project.config} tidyConfig={config} projectFiles={project.files} fail={fail} replace={(name, file) => { attach(['overrides', name], 'overrides', file); say(`${name} is now yours.`); }} restore={(name) => remove(`${name} is generated again.`, ['overrides', name])} />}
                </div>
              </>
            )}
          </section>
          {hasLogo && (
            <div class="panes">
              <button type="button" aria-pressed={pane === 'settings'} onClick={() => { setPane('settings'); scrollTo(0, 0); }}>Settings</button>
              <button type="button" aria-pressed={pane === 'results'} onClick={() => { setPane('results'); scrollTo(0, 0); }}>Results</button>
            </div>
          )}
        </main>
      )}
      <div class="toast-area" role="status" aria-live="polite">
        {behind && <div class="toast ask"><span>This project was changed in another tab. Nothing is saved here until you choose.</span><button type="button" onClick={loadNewer}>Load that version</button><button type="button" onClick={keepMine}>Keep this one</button></div>}
        {toast && <div class={toast.bad ? 'toast bad' : 'toast'}><span>{toast.text}</span>{toast.undo && <button type="button" onClick={() => { toast.undo!(); setToast(undefined); }}>Undo</button>}<button type="button" class="quiet" aria-label="Dismiss" onClick={() => setToast(undefined)}>×</button></div>}
      </div>
    </>
  );
}

render(<App />, document.getElementById('app')!);
