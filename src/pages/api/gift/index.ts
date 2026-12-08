import type { APIRoute } from 'astro';
import { getTiers, maltaNow } from '../../../lib/booking';
import { activateGift, discounted, findPromo, promoUsedUp, getGift, giftView, maltaToUtc, newToken, type GiftEnv } from '../../../lib/gift';
import { sendGiftMails } from '../../../lib/giftmail';
import { createGiftCheckout } from '../../../lib/stripe';
import { json, envOf } from '../../../lib/http';
import type { MailEnv } from '../../../lib/mail';
import { recordGiftAb } from '../../../lib/visits';
import { metaCtx } from '../../../lib/meta';
export const prerender = false;

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const EXP = 'wine-tasting';
const str = (v: unknown, max: number) => (typeof v === 'string' ? v.trim().slice(0, max) : '');

// GET /api/gift            → prezzi aggiornati dei percorsi (per la pagina /gift)
// GET /api/gift?g=&t=      → il regalo, per la pagina "card" (conferma, stampa, PDF)
export const GET: APIRoute = async ({ url, locals }) => {
  const env = envOf(locals);
  const id = url.searchParams.get('g');
  if (!id) {
    // ?promo=CODICE → il codice sconto vale? (per la pagina /gift)
    if (url.searchParams.has('promo')) {
      const p = findPromo(url.searchParams.get('promo'));
      // un codice a usi limitati già usato si presenta come scaduto (stesso messaggio sulla pagina)
      if (p && !('expired' in p) && (await promoUsedUp(env.DB, p.code))) return json({ error: 'promo_expired' }, 404);
      return p && !('expired' in p) ? json({ promo: p }) : json({ error: p ? 'promo_expired' : 'promo_not_found' }, 404);
    }
    return json({ tiers: (await getTiers(env.DB, EXP)).map((t) => ({ id: t.id, price: t.price_cents / 100 })) });
  }
  const g = await getGift(env.DB, id, url.searchParams.get('t'));
  if (!g) return json({ error: 'not_found' }, 404);
  return json(giftView(g));
};

// POST /api/gift → salva il regalo come "in attesa" e apre Stripe Checkout. Diventa valido solo dal webhook.
export const POST: APIRoute = async ({ request, locals }) => {
  const env = envOf(locals) as GiftEnv;
  let b: any;
  try { b = await request.json(); } catch { return json({ error: 'bad_json' }, 400); }
  const people = Number(b.people);
  if (people !== 1 && people !== 2) return json({ error: 'bad_request' }, 400);
  const tier = (await getTiers(env.DB, EXP)).find((t) => t.id === b.tier);
  if (!tier) return json({ error: 'pick_tier' }, 400);
  const buyerName = str(b.buyerName, 80), buyerEmail = str(b.buyerEmail, 120), recipient = str(b.recipientName, 60), fromName = str(b.fromName, 60);
  if (buyerName.length < 2 || !EMAIL.test(buyerEmail)) return json({ error: 'bad_contact' }, 400);
  if (!recipient || !fromName) return json({ error: 'bad_names' }, 400);
  const message = str(b.message, 300);
  const delivery = b.delivery === 'email' ? 'email' : 'print';
  const recipientEmail = delivery === 'email' ? str(b.recipientEmail, 120) : '';
  if (delivery === 'email' && !EMAIL.test(recipientEmail)) return json({ error: 'bad_recipient_email' }, 400);
  if (b.terms !== true) return json({ error: 'terms_required' }, 400);
  // Invio programmato: alle 08:00 di Malta del giorno scelto, al massimo 6 mesi avanti (entro la validità)
  let sendAt: string | null = null;
  if (delivery === 'email' && typeof b.sendDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(b.sendDate) && b.sendDate > maltaNow().date) {
    const at = maltaToUtc(b.sendDate, '08:00');
    if (at.getTime() - Date.now() > 180 * 86400000) return json({ error: 'bad_send_date' }, 400);
    sendAt = at.toISOString();
  }
  const lang = b.lang === 'it' ? 'it' : 'en';
  // Codice sconto: se scritto ma non valido si ferma qui, così chi compra non paga il prezzo pieno senza saperlo
  let promo: { code: string; pct: number } | null = null;
  if (typeof b.promo === 'string' && b.promo.trim()) {
    const p = findPromo(b.promo);
    if (!p || 'expired' in p) return json({ error: p ? 'promo_expired' : 'promo_not_found' }, 400);
    if (await promoUsedUp(env.DB, p.code)) return json({ error: 'promo_expired' }, 400);
    promo = p;
  }
  const id = crypto.randomUUID(), token = newToken(), amount = discounted(tier.price_cents * people, promo?.pct ?? 0);
  await env.DB.prepare(
    `INSERT INTO gift_codes (id, token, tier, people, value_cents, source, status, lang, buyer_name, buyer_email, buyer_phone, recipient_name, recipient_email, message, from_name, delivery, send_at, created_at, note)
     VALUES (?, ?, ?, ?, ?, 'purchase', 'pending', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
    .bind(id, token, tier.id, people, amount, lang, buyerName, buyerEmail, str(b.buyerPhone, 30) || null, recipient, recipientEmail || null, message || null, fromName, delivery, sendAt, new Date().toISOString(), promo ? `promo ${promo.code} -${promo.pct}%` : null).run();
  await recordGiftAb(env.DB, id, b);
  const cardPath = `${lang === 'it' ? '/it/regalo-card' : '/gift-card'}?g=${id}&t=${token}&new=1`;

  if (env.STRIPE_SECRET_KEY) {
    try {
      const s = await createGiftCheckout(env, { id, token, lang, email: buyerEmail, amountCents: amount, tierName: lang === 'it' ? tier.name_it : tier.name_en, people, promo, back: b.ab === 'b' ? '/gift?v=b' : undefined }, metaCtx(request));
      await env.DB.prepare('UPDATE gift_codes SET stripe_session = ? WHERE id = ?').bind(s.id, id).run();
      return json({ ok: true, checkoutUrl: s.url });
    } catch (e: any) {
      await env.DB.prepare("DELETE FROM gift_codes WHERE id = ? AND status = 'pending'").bind(id).run();
      return json({ error: 'payment_unavailable', detail: String(e?.message ?? '').startsWith('stripe_') ? e.message : 'stripe_unreachable' }, 502);
    }
  }
  // Demo senza Stripe: attiva subito solo con DEV_AUTOCONFIRM=1
  if (env.DEV_AUTOCONFIRM === '1') {
    const g = await activateGift(env, id, null);
    if (g) await sendGiftMails(env as MailEnv, g);
  }
  return json({ ok: true, demo: true, confirmUrl: cardPath });
};
