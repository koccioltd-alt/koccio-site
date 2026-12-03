// Entry del Worker: le richieste HTTP vanno ad Astro, il cron (ogni 5 minuti) libera i blocchi scaduti e manda le email (prenotazioni e regali programmati).
import type { SSRManifest } from 'astro';
import { App } from 'astro/app';
import { handle } from '@astrojs/cloudflare/handler';
import { expireHolds } from './lib/booking';
import { runMailJobs, type MailEnv } from './lib/mail';
import { runGiftJobs } from './lib/giftmail';

export function createExports(manifest: SSRManifest) {
  const app = new App(manifest);
  return {
    default: {
      async fetch(request: Request, env: any, ctx: any) { return handle(manifest, app, request as any, env, ctx); },
      async scheduled(_c: any, env: MailEnv, ctx: any) {
        ctx.waitUntil((async () => { await expireHolds(env.DB); await runMailJobs(env); await runGiftJobs(env); })());
      },
    },
  };
}
