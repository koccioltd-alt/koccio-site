import { defineConfig } from 'astro/config';
import sitemap from '@astrojs/sitemap';
import cloudflare from '@astrojs/cloudflare';

// Pagine statiche (prerender) + /api e /admin su richiesta, tutto in un solo Worker Cloudflare.
// Host canonico da confermare (www vs senza www) prima del go-live.
export default defineConfig({
  site: 'https://www.kocciovalletta.com',
  trailingSlash: 'never',
  build: { format: 'file' },
  adapter: cloudflare({ platformProxy: { enabled: true }, imageService: 'passthrough', workerEntryPoint: { path: 'src/worker.ts' } }),
  i18n: { defaultLocale: 'en', locales: ['en', 'it'], routing: { prefixDefaultLocale: false } },
  integrations: [
    sitemap({ i18n: { defaultLocale: 'en', locales: { en: 'en', it: 'it' } }, filter: (p) => !p.includes('/admin') && !p.includes('fort-fitness') && !p.includes('booking-confirmed') && !p.includes('manage-booking') && !p.includes('gestisci-prenotazione') && !p.includes('gift-card') && !p.includes('regalo-card') && !p.includes('gift-guided') }),
  ],
});
