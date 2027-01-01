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

export const listProjects = () => run<Project[]>('readonly', (s) => s.getAll());
export const saveProject = (project: Project) => run('readwrite', (s) => s.put(project));
export const deleteProject = (id: string) => run('readwrite', (s) => s.delete(id));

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
export const isBlank = (project: Project) => JSON.stringify({ ...project, id: '' }) === untouched;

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
