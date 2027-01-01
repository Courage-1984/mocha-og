import { pageKey } from '../config/key.js';
import type { Config, Page } from '../config/schema.js';
import type { Report } from '../util.js';
import { absolute, cardUrl, pageUrl } from './urls.js';

export type Node = { '@type': string; [key: string]: unknown };

const clean = <T extends object>(o: T): T => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined && v !== '')) as T;

/** One connected @graph per page. */
export function buildGraph(config: Config, page: Page): { '@context': string; '@graph': Node[] } {
  const { site, organization: org } = config;
  const base = site.url;
  const url = pageUrl(config, page);
  const ref = (id: string) => ({ '@id': id });
  const orgId = `${base}#organization`;
  const siteId = `${base}#website`;
  const image = cardUrl(config, page);
  const language = site.locale.replace('_', '-');
  const pageLanguage = page.locale?.replace('_', '-') ?? language;

  const nodes: Node[] = [
    clean({
      '@type': org.type, '@id': orgId, name: site.name, url: base,
      logo: absolute(config, 'logos/logo.png'),
      image: org.type === 'Organization' ? undefined : absolute(config, 'logos/logo.png'),
      description: site.description, legalName: org.legalName, email: org.email, telephone: org.telephone,
      priceRange: org.type === 'Organization' ? undefined : org.priceRange,
      address: org.address && { '@type': 'PostalAddress', ...org.address },
      sameAs: org.sameAs,
    }),
    clean({ '@type': 'WebSite', '@id': siteId, name: site.name, url: base, description: site.description, inLanguage: language, publisher: ref(orgId) }),
  ];

  const parts = pageKey(page.path).split('/').filter(Boolean);
  const crumbs = `${url}#breadcrumb`;
  nodes.push(
    clean({
      '@type': 'WebPage', '@id': `${url}#webpage`, url, name: page.title, description: page.description,
      isPartOf: ref(siteId), inLanguage: pageLanguage, primaryImageOfPage: { '@type': 'ImageObject', url: image },
      datePublished: page.datePublished, dateModified: page.dateModified,
      breadcrumb: parts.length ? ref(crumbs) : undefined,
    }),
  );

  if (parts.length) {
    // Only link to parent pages that are known to exist.
    const trail = [{ name: site.name, item: base }];
    for (let i = 1; i < parts.length; i++) {
      const prefix = `/${parts.slice(0, i).join('/')}`;
      const parent = config.pages.find((p) => pageKey(p.path) === prefix);
      if (parent) trail.push({ name: parent.title, item: pageUrl(config, parent) });
    }
    trail.push({ name: page.title, item: url });
    nodes.push({ '@type': 'BreadcrumbList', '@id': crumbs, itemListElement: trail.map((t, i) => ({ '@type': 'ListItem', position: i + 1, ...t })) });
  }

  const offers = page.price !== undefined && page.currency
    ? { '@type': 'Offer', price: page.price, priceCurrency: page.currency, url }
    : undefined;
  if (page.type === 'article') {
    nodes.push(
      clean({
        '@type': 'Article', '@id': `${url}#article`, headline: page.title, description: page.description, image: [image],
        datePublished: page.datePublished, dateModified: page.dateModified ?? page.datePublished,
        author: page.author ? { '@type': 'Person', name: page.author } : ref(orgId),
        publisher: ref(orgId), mainEntityOfPage: ref(`${url}#webpage`), articleSection: page.tag,
      }),
    );
  } else if (page.type === 'product') {
    nodes.push(clean({ '@type': 'Product', '@id': `${url}#product`, name: page.title, description: page.description, image: [image], brand: { '@type': 'Brand', name: site.name }, offers }));
  } else if (page.type === 'service') {
    nodes.push(clean({ '@type': 'Service', '@id': `${url}#service`, name: page.title, description: page.description, provider: ref(orgId), url, offers }));
  }
  if (page.type === 'app') {
    nodes.push(clean({ '@type': 'WebApplication', '@id': `${url}#app`, name: page.path === '/' ? site.name : page.title, url, description: page.description, applicationCategory: page.category, operatingSystem: 'Any', image: [image], publisher: ref(orgId), offers }));
  }
  if (page.faq?.length) {
    nodes.push({
      '@type': 'FAQPage', '@id': `${url}#faq`,
      mainEntity: page.faq.map((f) => ({ '@type': 'Question', name: f.question, acceptedAnswer: { '@type': 'Answer', text: f.answer } })),
    });
  }
  return { '@context': 'https://schema.org', '@graph': nodes };
}

const LOCAL = ['name', 'address'];
const REQUIRED: Record<string, string[]> = {
  Organization: ['name', 'url'], LocalBusiness: LOCAL, ProfessionalService: LOCAL, Store: LOCAL, Restaurant: LOCAL,
  WebSite: ['name', 'url'], WebPage: ['name', 'url'], BreadcrumbList: ['itemListElement'],
  Article: ['headline', 'image', 'datePublished', 'author'], Product: ['name', 'image', 'offers'],
  Service: ['name', 'provider'], WebApplication: ['name', 'applicationCategory'], FAQPage: ['mainEntity'],
};

export function validateGraph(graph: { '@graph': Node[] }, label: string, report: Report) {
  const ids = new Set(graph['@graph'].map((n) => n['@id']));
  for (const node of graph['@graph']) {
    for (const key of REQUIRED[node['@type']] ?? []) {
      if (node[key] === undefined) report.warn(`${label}: ${node['@type']} has no ${key}, so it may not get a rich result.`);
    }
    for (const value of Object.values(node)) {
      const link = value && typeof value === 'object' && Object.keys(value).length === 1 ? (value as Record<string, unknown>)['@id'] : undefined;
      if (link && !ids.has(link)) report.warn(`${label}: ${node['@type']} refers to missing node ${String(link)}.`);
    }
  }
}
