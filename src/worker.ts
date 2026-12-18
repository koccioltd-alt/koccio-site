// Entry del Worker: le richieste HTTP vanno ad Astro, il cron (ogni 5 minuti) libera i blocchi scaduti e manda le email (prenotazioni, regali programmati, riepilogo mensile dei partner).
import type { SSRManifest } from 'astro';
import { App } from 'astro/app';
import { handle } from '@astrojs/cloudflare/handler';
import { expireHolds } from './lib/booking';
import { runMailJobs, type MailEnv } from './lib/mail';
import { runGiftJobs } from './lib/giftmail';
import { runPartnerJobs } from './lib/partners';
import { refundClosedDays } from './lib/closedays';
import { AB_PATH, serveGift } from './lib/ab';

export function createExports(manifest: SSRManifest) {
  const app = new App(manifest);
  return {
    default: {
      async fetch(request: Request, env: any, ctx: any) {
        // Test A/B della pagina regalo (vedi lib/ab.ts). Se qualcosa va storto si serve la pagina di sempre.
        if ((request.method === 'GET' || request.method === 'HEAD') && new URL(request.url).pathname === AB_PATH) {
          try { return await serveGift(request, env); } catch { /* sotto */ }
        }
        return handle(manifest, app, request as any, env, ctx);
      },
      async scheduled(_c: any, env: MailEnv, ctx: any) {
        ctx.waitUntil((async () => { await expireHolds(env.DB); try { await refundClosedDays(env as any); } catch { /* non blocca le email */ } await runMailJobs(env); await runGiftJobs(env); await runPartnerJobs(env); })());
      },
    },
  };
}
