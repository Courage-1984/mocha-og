import type { Draft, Files } from './protocol.js';

export interface Project {
  id: string;
  name: string;
  config: Draft;
  files: Files;
}

const LAST = 'mocha-og:last';
const open = new Promise<IDBDatabase>((resolve, reject) => {
  const request = indexedDB.open('mocha-og', 1);
  request.onupgradeneeded = () => request.result.createObjectStore('projects', { keyPath: 'id' });
  request.onsuccess = () => resolve(request.result);
  request.onerror = () => reject(request.error);
});
open.catch(() => undefined);

async function run<T>(mode: IDBTransactionMode, action: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const transaction = (await open).transaction('projects', mode);
  const request = action(transaction.objectStore('projects'));
  return new Promise((resolve, reject) => {
    transaction.oncomplete = () => resolve(request.result);
    transaction.onerror = transaction.onabort = () => reject(transaction.error);
  });
}

/** Each save counts up, so a tab can tell that another tab saved the same project after it. */
type Stored = Project & { saves?: number };
const seen = new Map<string, number>();
const take = ({ saves = 0, ...project }: Stored): Project => {
  seen.set(project.id, saves);
  return project;
};

export const listProjects = async () => (await run<Stored[]>('readonly', (s) => s.getAll())).map(take);
/** A save can still be on its way while its project is deleted. It must not bring the project back. */
const deleted = new Set<string>();
export const deleteProject = (id: string) => {
  deleted.add(id);
  return run('readwrite', (s) => s.delete(id)).catch((e) => { deleted.delete(id); throw e; });
};
/** Save, unless another tab saved this project in the meantime. Says whether it did. */
export async function saveProject(project: Project): Promise<boolean> {
  if (deleted.has(project.id)) return true;
  let done = true;
  await run<Stored | undefined>('readwrite', (store) => {
    const now: IDBRequest<Stored | undefined> = store.get(project.id);
    now.onsuccess = () => {
      const saves = now.result?.saves ?? 0;
      done = !now.result || saves === seen.get(project.id);
      if (!done) return;
      store.put({ ...project, saves: saves + 1 } satisfies Stored);
      seen.set(project.id, saves + 1);
    };
    return now;
  });
  return done;
}
const stored = (id: string) => run<Stored | undefined>('readonly', (s) => s.get(id));
/** Whether another tab saved this project after this tab last read or saved it. */
export const isNewerElsewhere = async (id: string) => {
  const now = await stored(id);
  return Boolean(now) && (now!.saves ?? 0) !== seen.get(id);
};
/** The saved version. From here on this tab may save over it. */
export const catchUp = async (id: string) => {
  const now = await stored(id);
  return now && take(now);
};

/**
 * Safari, and every browser on an iPhone or iPad, clears what a site has saved after seven days of use without a visit to it.
 * Sites added to the home screen are left alone. See webkit.org/tracking-prevention.
 */
export const forgetful = () => navigator.vendor.startsWith('Apple') && !(navigator as { standalone?: boolean }).standalone && !matchMedia('(display-mode: standalone)').matches;
const REMINDED = 'mocha-og:reminded';
const reminded = (): string[] => { try { return JSON.parse(localStorage.getItem(REMINDED) ?? '[]'); } catch { return []; } };
export const wasReminded = (id: string) => reminded().includes(id);
export const setReminded = (id: string) => { try { localStorage.setItem(REMINDED, JSON.stringify([...new Set([...reminded(), id])])); } catch { /* private window */ } };

export const lastId = () => { try { return localStorage.getItem(LAST); } catch { return null; } };
export const rememberId = (id: string) => { try { localStorage.setItem(LAST, id); } catch { /* private window */ } };

const HOME = { path: '/', title: 'Home', description: '', type: 'website' };
export const blankProject = (): Project => ({
  id: crypto.randomUUID(),
  name: 'Untitled',
  config: { site: { name: 'My site', url: 'https://example.com', description: '' }, logo: '', pages: [HOME] },
  files: {},
});

const untouched = JSON.stringify({ ...blankProject(), id: '' });
/** Nothing was added or changed yet, so there is nothing worth keeping. */
export const isBlank = (project: Project) => !Object.keys(project.files).length && JSON.stringify({ ...project, id: '' }) === untouched;

/** The config to build: without empty values, and without questions that are only half filled in. */
export function ready(config: Draft | undefined): Draft {
  const pages = Array.isArray(config?.pages)
    ? config.pages.map((page: Draft) => ({ ...page, faq: page.faq?.filter((f: Draft) => f.question?.trim() && f.answer?.trim()) }))
    : config?.pages;
  return tidy({ ...config, pages }) ?? {};
}

/** Drop empty values, so an untouched field means "use the default". */
export function tidy(value: any): any {
  if (Array.isArray(value)) return value.map(tidy).filter((v) => v !== undefined);
  if (value && typeof value === 'object') {
    const entries = Object.entries(value).map(([k, v]) => [k, tidy(v)] as const).filter(([, v]) => v !== undefined);
    return entries.length ? Object.fromEntries(entries) : undefined;
  }
  return value === '' || value === null || Number.isNaN(value) ? undefined : value;
}
