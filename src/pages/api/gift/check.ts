import type { APIRoute } from 'astro';
import { allowAttempt, findByCode, findPromo, giftState, normalizeCode, promoUses } from '../../../lib/gift';
import { json, envOf } from '../../../lib/http';
import { getPartner } from '../../../lib/partners';
export const prerender = false;

// POST /api/gift/check { code } → il codice è valido? Per quale percorso e quante persone?
export const POST: APIRoute = async ({ request, locals }) => {
  const env = envOf(locals);
  let b: any;
  try { b = await request.json(); } catch { return json({ error: 'bad_json' }, 400); }
  if (!(await allowAttempt(env.DB, request))) return json({ error: 'too_many' }, 429);
  const code = normalizeCode(b.code);
  // Non è un codice regalo KOC-…: forse è un codice sconto valido sulle prenotazioni (es. DEBORAH10)
  if (!code) {
    const p = findPromo(b.code, new Date(), 'booking');
    if (p && 'expired' in p) return json({ error: 'promo_expired' }, 409);
    // Codice gratuito (es. giveaway): si comporta come un regalo, con percorso e persone fissi
    if (p && p.pct === 100) {
      if (p.maxUses && (await promoUses(env.DB, p.code)) >= p.maxUses) return json({ error: 'used' }, 409);
      return json({ ok: true, code: p.code, tier: p.tier, people: p.people ?? 10 });
    }
    if (p) return json({ ok: true, promo: { code: p.code, pct: p.pct } });
    // Codice di una struttura partner: nessuno sconto, solo tracciamento
    const partner = !p ? await getPartner(env.DB, b.code) : null;
    if (partner) return json({ ok: true, partner: { code: partner.code, name: partner.name } });
  }
  const g = code ? await findByCode(env.DB, code) : null;
  const state = giftState(g);
  if (state === 'ok') return json({ ok: true, code, tier: g!.tier, people: g!.people, expires_at: g!.expires_at, recipient: g!.recipient_name ?? null });
  // Per i codici usati o scaduti diciamo quando (aiuta chi ha il regalo), senza altri dati
  return json({ error: state === 'void' ? 'not_found' : state, at: state === 'used' ? g!.redeemed_at : state === 'expired' ? g!.expires_at : undefined }, state === 'not_found' || state === 'void' ? 404 : 409);
};
