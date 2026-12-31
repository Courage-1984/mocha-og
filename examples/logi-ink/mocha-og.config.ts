import { defineConfig } from 'mocha-og';

// Contact details are placeholders. The Logi-Ink name and logo are not MIT licensed: see NOTICE.
export default defineConfig({
  site: {
    name: 'Logi-Ink',
    url: 'https://example.com',
    description: 'Digital innovation and creative solutions.',
    locale: 'en_ZA',
  },
  logo: { src: './logo.svg', black: './logo-black.svg', white: './logo-white.svg' },
  colors: { theme: '#00ffff', background: '#0a0a0a' },
  icons: { preset: 'full' },
  output: 'out',
  organization: {
    type: 'ProfessionalService',
    email: 'hello@example.com',
    telephone: '+27 00 000 0000',
    address: { streetAddress: '1 Example Street', addressLocality: 'Pretoria', addressRegion: 'Gauteng', addressCountry: 'ZA' },
  },
  pages: [
    { path: '/', title: 'Digital innovation and creative solutions', description: 'Websites, branding and technical SEO.' },
    { path: '/services', title: 'Services', description: 'What the studio does.' },
    {
      path: '/services/website-development', type: 'service', title: 'Website development', price: 5500, currency: 'ZAR', cta: 'Get a quote',
      description: 'Fast, static-first websites.',
      faq: [{ question: 'How long does a site take?', answer: 'Most projects take a few weeks.' }],
    },
  ],
});
