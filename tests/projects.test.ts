import { beforeAll, describe, expect, it, vi } from 'vitest';

// projects.ts opens the browser's database when it loads, so give it one that never answers.
type Projects = typeof import('../web/src/projects.js');
let projects: Projects;
beforeAll(async () => {
  vi.stubGlobal('indexedDB', { open: () => ({}) });
  projects = await import('../web/src/projects.js');
});

describe('empty projects', () => {
  it('sees at once that a project with large files is not empty', () => {
    const project = { ...projects.blankProject(), files: { 'fonts/large.ttf': new Uint8Array(30_000_000) } };
    const start = performance.now();
    expect(projects.isBlank(project)).toBe(false);
    expect(performance.now() - start).toBeLessThan(50);
    expect(projects.isBlank(projects.blankProject())).toBe(true);
    expect(projects.isBlank({ ...projects.blankProject(), name: 'Mine' })).toBe(false);
  });
});
