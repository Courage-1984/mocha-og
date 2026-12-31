import { defineConfig } from 'mocha-og';

export default defineConfig({
  site: {
    name: 'Bean There',
    url: 'https://beanthere.example',
    description: 'Small-batch coffee, roasted on Tuesdays.',
    twitter: '@beanthere',
  },
  logo: './logo.svg',
  output: 'out',
  social: { style: 'split', templates: { poster: './poster.html' } },
  pages: [
    { path: '/', title: 'Coffee roasted on Tuesdays', description: 'Small-batch beans, posted the same day they leave the roaster.' },
    {
      path: '/journal/dialling-in', type: 'article', tag: 'Brewing', author: 'Robin Vale', datePublished: '2026-03-04',
      title: 'Dialling in a new bag without wasting half of it',
      description: 'Three shots, one variable at a time.',
    },
    { path: '/shop/house-blend', type: 'product', title: 'House blend, 1 kg', description: 'Cocoa, hazelnut, a little orange.', price: 24, currency: 'USD', cta: 'Order a bag' },
    { path: '/events', template: 'poster', title: 'Open roastery night', description: 'First Friday of the month.' },
  ],
});
