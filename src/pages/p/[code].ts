import type { APIRoute } from 'astro';
import { envOf } from '../../lib/http';
import { maltaNow } from '../../lib/booking';
import { getPartner, PARTNER_COOKIE, PARTNER_DAYS } from '../../lib/partners';
export const prerender = false;

// /p/CODICE: link e QR delle strutture partner. Ricorda la struttura per 30 giorni (cookie tecnico, nessuno sconto) e apre il wine tasting.
export const GET: APIRoute = async ({ params, locals, url }) => {
  const env = envOf(locals);
  const partner = await getPartner(env.DB, params.code).catch(() => null);
  const headers = new Headers({ location: '/wine-tasting', 'cache-control': 'no-store', 'x-robots-tag': 'noindex' });
  if (partner) headers.append('set-cookie', `${PARTNER_COOKIE}=${partner.code}; Path=/; Max-Age=${PARTNER_DAYS * 86400}; SameSite=Lax; Secure; HttpOnly`);
  // Conta le aperture del link (stessa tabella delle visite, senza dati personali)
  if (partner) await env.DB.prepare('INSERT INTO page_events (ts, day, page, vid, ev, val, src) VALUES (?, ?, ?, ?, ?, ?, ?)').bind(new Date().toISOString(), maltaNow().date, 'partner', crypto.randomUUID().slice(0, 8), 'view', partner.code, 'partner').run().catch(() => {});
  return new Response(null, { status: 302, headers });
};
