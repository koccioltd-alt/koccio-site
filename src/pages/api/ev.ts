import type { APIRoute } from 'astro';
import { envOf } from '../../lib/http';
import { maltaNow } from '../../lib/booking';
import { cleanEvent, ensureVisits } from '../../lib/visits';
export const prerender = false;

// POST /api/ev: un evento anonimo della pagina (vista, scroll, click, avvio pagamento, uscita). Niente cookie, niente IP salvati.
export const POST: APIRoute = async ({ request, locals }) => {
  const body = await request.text().catch(() => '');
  if (body.length > 4000) return new Response(null, { status: 413 });
  let raw: any = null; try { raw = JSON.parse(body); } catch { /* ignorato */ }
  const list = Array.isArray(raw) ? raw.slice(0, 20) : [raw];
  const evs = list.map(cleanEvent).filter(Boolean) as NonNullable<ReturnType<typeof cleanEvent>>[];
  if (!evs.length) return new Response(null, { status: 204 });
  const db = envOf(locals).DB;
  try {
    await ensureVisits(db);
    const ts = new Date().toISOString(), day = maltaNow().date;
    await db.batch(evs.map((e) => db.prepare('INSERT INTO page_events (ts, day, page, vid, ev, val, src, ch, land) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)').bind(ts, day, e.page, e.vid, e.ev, e.val, e.src, e.ch, e.land)));
  } catch { /* le statistiche non devono mai rompere il sito */ }
  return new Response(null, { status: 204 });
};
