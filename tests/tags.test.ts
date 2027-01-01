import { describe, expect, it } from 'vitest';
import { defineConfig } from '../src/config/load.js';
import { check, pagesWithoutFile, planInject, publicFolder } from '../src/core.js';
import { injectHead, ourCards, ownCanonical, scanHtml, tagsOf } from '../src/html/index.js';
import { buildGraph, validateGraph } from '../src/meta/jsonld.js';
import { validatePage } from '../src/meta/head.js';
import { fitSiteFiles, looksOurs, siteFiles } from '../src/meta/sitefiles.js';
import { Report, toBytes, toText } from '../src/util.js';
import { config, files, make } from './helpers/engine.js';

const html = (head: string, lang = ' lang="en"') => `<!doctype html><html${lang}><head>${head}</head><body></body></html>`;
const scan = async (pages: Record<string, string>, extra: object = {}) => {
  const report = new Report();
  return { found: scanHtml(new Map(Object.entries(pages)), await config(extra), report), warnings: report.warnings };
};

describe('reading pages', () => {
  it('takes everything an article says about itself', async () => {
    const head = (published: string, modified: string) => html(`<title>Hello</title><meta name="description" content="D"><meta property="og:description" content="Shared"><meta property="og:type" content="article"><meta name="author" content="Zoë"><meta property="article:published_time" content="${published}"><meta property="article:modified_time" content="${modified}"><meta property="article:section" content="News"><link rel="canonical" href="/blog/hello">`);
    const { found } = await scan({ 'a.html': head('2026-01-02', '2026-02-03T10:00:00Z'), 'b.html': head('soon', '') });
    expect(found[0]!.page).toEqual({ path: '/a', title: 'Hello', description: 'D', shareDescription: 'Shared', type: 'article', canonical: 'https://a.example/blog/hello', author: 'Zoë', datePublished: '2026-01-02', dateModified: '2026-02-03T10:00:00Z', tag: 'News' });
    expect(found[1]!.page).not.toHaveProperty('datePublished');
    expect(found[1]!.page).not.toHaveProperty('dateModified');
  });

  it('skips pages without a title, and falls back to the share title', async () => {
    const { found, warnings } = await scan({ 'a.html': html('<meta name="description" content="D">'), 'b.html': html('<meta property="og:title" content="Shared"><link rel="canonical" href="https://[">') });
    expect(warnings).toEqual(['a.html: skipped, it has no title.']);
    expect(found.map((f) => f.page)).toEqual([{ path: '/b', title: 'Shared', description: '', type: 'website' }]);
  });

  it.each([[' lang="fr-CA"', 'fr_CA'], [' lang="fr"', 'fr_FR'], [' lang="en"', undefined], [' lang="en-GB"', 'en_GB'], [' lang="not a language"', undefined], [' lang="zh-Hant-TW"', 'zh_TW'], [' lang="es-419"', undefined], ['', undefined]])('reads the language %s as %s', async (lang, locale) => {
    expect((await scan({ 'a.html': html('<title>T</title>', lang) })).found[0]!.page.locale).toBe(locale);
  });

  it('knows tags by what they do, and ignores ones without a purpose', () => {
    expect(tagsOf(html('<meta charset="utf-8"><link href="/x"><link rel="ICON shortcut" href="/i"><link rel="apple-touch-icon-precomposed" href="/a"><script>1</script><script type="module">2</script>')).map((t) => t.key)).toEqual(['html', 'link:icon', 'link:apple-touch-icon']);
    expect(ownCanonical(html('<link rel="canonical" href="/mine">'))).toBe('/mine');
    expect(ownCanonical(html('<title>T</title>'))).toBeUndefined();
  });

  it('recognises the cards of an earlier run by the tags that point at them', () => {
    const page = '<!-- mocha-og:start --><meta property="og:image" content="https://a.example/og/about.png?v=1"><!-- mocha-og:end --><img src="/og/other.png">';
    const ours = ourCards([page, 'nothing here']);
    expect(['og/about.png', 'og/about-square.png', 'og/other.png', 'about.png', 'og/about.txt'].map(ours)).toEqual([true, true, false, false, false]);
  });
});

describe('writing tags', () => {
  const tags = [{ key: 'title', html: '<title>New</title>' }, { key: 'meta:description', html: '<meta name="description"\n content="D">' }];
  it('finds the right place in pages that leave out the usual tags', () => {
    const block = (text: string) => injectHead(text, tags).html;
    expect(block('<!doctype html><html><title>Old</title><body>x</body></html>')).toMatch(/<title>Old<\/title><!-- mocha-og:start -->[\s\S]*<!-- mocha-og:end -->\n<body>x/);
    expect(block('<!doctype html><html><body>x</body></html>')).toMatch(/^<!doctype html><html><!-- mocha-og:start -->/);
    expect(block('<!doctype html><p>x')).toMatch(/^<!doctype html><!-- mocha-og:start -->/);
    expect(block('<html><head></head></html>')).toMatch(/^<html><head><!-- mocha-og:start -->/);
    expect(block('<title>Old</title>')).toMatch(/^<title>Old<\/title><!-- mocha-og:start -->/);
    expect(() => block('just words')).toThrow('not a full HTML page');
    expect(block('<!doctype html>\r\n<html>\r\n<head>\r\n  <title>Old</title>\r\n</head>\r\n</html>')).not.toMatch(/[^\r]\n/);
  });

  it('says why a page was skipped, and passes on errors that are not about the page', async () => {
    const settings = await config({ pages: [{ path: '/', title: 'Home' }] });
    const { edits } = await planInject(settings, new Map([['index.html', 'just words']]), {}, new Report());
    expect(edits).toEqual([{ file: 'index.html', kept: [], skipped: 'not a full HTML page, no head' }]);
    const broken = { ...settings, organization: undefined } as never;
    await expect(planInject(broken, new Map([['index.html', html('<title>x</title>')]]), {}, new Report())).rejects.toThrow(TypeError);
  });

  it('warns about pages that search engines will not like', async () => {
    const check = async (page: object) => {
      const settings = await config({ pages: [{ path: '/a', title: 'T', description: 'D', ...page }] });
      const report = new Report();
      validatePage(settings, settings.pages[0]!, report);
      return report.warnings.join('\n');
    };
    expect(await check({})).toBe('');
    expect(await check({ title: 'x'.repeat(61) })).toContain('title is 61 characters');
    expect(await check({ description: '' })).toContain('no description');
    expect(await check({ description: 'x'.repeat(161) })).toContain('description is 161 characters');
    expect(await check({ price: 5 })).toContain('price and currency only work together');
    expect(await check({ canonical: 'https://b.example/a' })).toContain('canonical points to another site');
  });
});

describe('structured data', () => {
  const graph = async (extra: object) => {
    const settings = await config(extra);
    return { nodes: buildGraph(settings, settings.pages.at(-1)!)['@graph'] as Record<string, any>[], settings };
  };
  it('describes a service with a price, its parents and its questions', async () => {
    const { nodes } = await graph({
      organization: { type: 'LocalBusiness', legalName: 'Bean There Ltd', email: 'hi@a.example', telephone: '1', priceRange: '$$', address: { addressLocality: 'Pretoria' }, sameAs: ['https://x.example/a'] },
      pages: [{ path: '/shop', title: 'Shop' }, { path: '/shop/gone/repair', type: 'service', title: 'Repair', price: 5, currency: 'ZAR', locale: 'af_ZA', faq: [{ question: 'Q?', answer: 'A.' }] }],
    });
    const of = (type: string) => nodes.find((n) => n['@type'] === type)!;
    expect(of('LocalBusiness')).toMatchObject({ legalName: 'Bean There Ltd', priceRange: '$$', address: { '@type': 'PostalAddress', addressLocality: 'Pretoria' }, sameAs: ['https://x.example/a'], image: 'https://a.example/logos/logo.png' });
    expect(of('BreadcrumbList').itemListElement.map((i: { name: string }) => i.name)).toEqual(['Bean There', 'Shop', 'Repair']);
    expect(of('Service')).toMatchObject({ name: 'Repair', offers: { price: 5, priceCurrency: 'ZAR' } });
    expect(of('WebPage').inLanguage).toBe('af-ZA');
    expect(of('FAQPage').mainEntity).toEqual([{ '@type': 'Question', name: 'Q?', acceptedAnswer: { '@type': 'Answer', text: 'A.' } }]);
  });

  it('names an app after the site on the home page, and credits the site without an author', async () => {
    expect((await graph({ pages: [{ path: '/', type: 'app', title: 'Try it', category: 'DesignApplication' }] })).nodes.at(-1)).toMatchObject({ '@type': 'WebApplication', name: 'Bean There' });
    expect((await graph({ pages: [{ path: '/app', type: 'app', title: 'Try it' }] })).nodes.at(-1)).toMatchObject({ name: 'Try it' });
    expect((await graph({ pages: [{ path: '/a', type: 'article', title: 'A', datePublished: '2026-01-02' }] })).nodes.at(-1)).toMatchObject({ author: { '@id': 'https://a.example/#organization' }, dateModified: '2026-01-02' });
  });

  it('notices links to nodes that are not there, and types it has no rules for', () => {
    const report = new Report();
    validateGraph({ '@graph': [{ '@type': 'Thing', '@id': 'a', about: { '@id': 'gone' }, also: { '@id': 'a' }, name: null }] }, '/x', report);
    expect(report.warnings).toEqual(['/x: Thing refers to missing node gone.']);
  });
});

describe('files at the top of the site', () => {
  it('leaves out what it has nothing to say in', async () => {
    const away = { pages: [{ path: '/', title: 'Home', canonical: 'https://b.example/' }] };
    const made = siteFiles(await config({ ...away, site: { name: 'S', url: 'https://a.example' }, siteFiles: { llms: true } }));
    expect([...made.keys()]).toEqual(['robots.txt', 'llms.txt']);
    expect(made.get('robots.txt')).toBe('User-agent: *\nAllow: /\n');
    expect(made.get('llms.txt')).toBe('# S\n\n## Pages\n\n- [Home](https://b.example/)\n');
  });

  it('describes pages in llms.txt on one line each', async () => {
    const made = siteFiles(await config({ siteFiles: { llms: true }, pages: [{ path: '/a', title: 'A [new]\n page', description: 'Two\nlines' }] }));
    expect(made.get('llms.txt')).toBe('# Bean There\n\n> Small-batch coffee.\n\n## Pages\n\n- [A new page](https://a.example/a): Two lines\n');
  });

  it('knows its own files, and fits in with the files of the site', async () => {
    const settings = await config({ pages: [{ path: '/', title: 'Home' }] });
    const made = siteFiles(settings);
    for (const [name, text] of made) expect(looksOurs(name, toBytes(text))).toBe(true);
    expect([looksOurs('sitemap.xml', toBytes('<urlset/>')), looksOurs('llms.txt', toBytes('x')), looksOurs('robots.txt', toBytes('User-agent: *\nDisallow: /'))]).toEqual([false, false, false]);
    const fit = (only: string[], existing: Record<string, string>) => fitSiteFiles(new Map([...made].filter(([n]) => only.includes(n))), new Map(Object.entries(existing).map(([n, t]) => [n, toBytes(t)])), looksOurs, settings);
    const theirs = fit(['sitemap.xml', 'robots.txt'], { 'sitemap-index.xml': '<sitemapindex/>', 'sitemap-1.xml': '<urlset/>' });
    expect(toText(theirs.files.get('robots.txt')!)).toContain('Sitemap: https://a.example/sitemap-index.xml');
    expect(fit(['sitemap.xml'], { 'sitemap.xml': '<urlset/>' })).toEqual({ files: new Map(), notes: ["Kept the site's own sitemap.xml, so no other sitemap was added."] });
    // Nothing to add to their robots.txt when there is no sitemap, or it is in there already.
    expect(fit(['robots.txt'], { 'robots.txt': 'User-agent: *\nDisallow: /x' }).notes).toEqual([]);
    expect(fit(['sitemap.xml', 'robots.txt'], { 'robots.txt': 'Sitemap: https://a.example/sitemap.xml\nDisallow: /x' }).notes).toEqual([]);
  });
});

describe('settings', () => {
  it('reads pages from a file, and says what is wrong with it', async () => {
    files.set('pages.json', toBytes('[{"path":"/","title":"Home"}]'));
    files.set('text.json', toBytes('nope'));
    files.set('odd.json', toBytes('[{"path":"/"}]'));
    expect((await config({ pages: 'pages.json' })).pages).toMatchObject([{ path: '/', title: 'Home' }]);
    await expect(config({ pages: 'gone.json' })).rejects.toThrow('Cannot read pages file gone.json');
    await expect(config({ pages: 'text.json' })).rejects.toThrow('Cannot read pages file text.json');
    await expect(config({ pages: 'odd.json' })).rejects.toThrow(/Pages file odd\.json is not valid[\s\S]*title/);
    await expect(config({ social: { templates: { a: 5 } } })).rejects.toThrow('Config is not valid');
    await expect((await import('../src/config/resolve.js')).resolveConfig(undefined, '')).rejects.toThrow('Config is not valid');
  });

  it('gives a config back as it is, with help from the editor', () => {
    const mine = { site: { name: 'S', url: 'https://a.example' }, logo: 'l.svg' };
    expect(defineConfig(mine)).toBe(mine);
  });

  it('checks a build whose manifest has no icons', async () => {
    const settings = await config({ site: { name: 'S', url: 'https://a.example/repo/' }, publicPath: '/static/' });
    const names: string[] = [];
    const errors = await check(settings, new Report(), async (name) => { names.push(name); return toBytes('{}'); });
    expect([errors, names]).toEqual([[], ['site.webmanifest']]);
    const outside = await check({ ...settings, pages: [{ path: '/', title: 'T', description: 'D', type: 'website' }] }, new Report(), async (name) => (name === 'site.webmanifest' ? toBytes('{"icons":[{"src":"/other/icon.png"}]}') : undefined));
    expect(outside).toContain('site.webmanifest refers to missing file /other/icon.png');
  });

  it('puts files next to the site when they are served from elsewhere', async () => {
    const at = async (url: string, publicPath?: string) => publicFolder(await config({ site: { name: 'S', url }, ...(publicPath && { publicPath }) }));
    expect([await at('https://a.example/repo'), await at('https://a.example/repo', '/repo/static'), await at('https://a.example/repo', '/static')]).toEqual(['', 'static/', '/static/']);
    expect(pagesWithoutFile(await config(), [], new Map())).toEqual([]);
    const made = await make({ site: { name: 'S', url: 'https://a.example/repo' }, publicPath: '/static', pages: [{ path: '/', title: 'Home' }] }, /webmanifest/);
    expect(made.text('head/index.html')).toContain('href="/static/favicon.ico"');
  });
});
