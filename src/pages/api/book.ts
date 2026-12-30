import type { APIRoute } from 'astro';
import { availability, getExperience, getTiers, holdSeats, DATE_RE, TIME_RE } from '../../lib/booking';
import { createCheckout } from '../../lib/stripe';
import { metaCtx } from '../../lib/meta';
import { json, envOf } from '../../lib/http';
import { notifyStaffNew, sendOnce, type MailEnv } from '../../lib/mail';
import { getPartner, notifyPartnerBooking, partnerFromCookie } from '../../lib/partners';
import { allowAttempt, discounted, findByCode, findPromo, giftState, normalizeCode, promoUses, redeemGift, type Gift } from '../../lib/gift';
export const prerender = false;

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

// POST /api/book → blocca i posti 30 minuti e restituisce l'URL di Stripe Checkout
export const POST: APIRoute = async ({ request, locals }) => {
  const env = envOf(locals);
  let b: any;
  try { b = await request.json(); } catch { return json({ error: 'bad_json' }, 400); }
  const people = Number(b.people);
  if (!DATE_RE.test(b.date) || !TIME_RE.test(b.time) || !Number.isInteger(people) || people < 1 || people > 10) return json({ error: 'bad_request' }, 400);
  if (typeof b.name !== 'string' || b.name.trim().length < 2 || b.name.length > 80 || !EMAIL.test(b.email ?? '') || b.email.length > 120) return json({ error: 'bad_contact' }, 400);
  if (b.terms !== true) return json({ error: 'terms_required' }, 400);
  const exp = await getExperience(env.DB, b.exp);
  if (!exp) return json({ error: 'unknown_experience' }, 404);
  // Percorso: obbligatorio se l'esperienza ne ha (es. Maltese / Italiano / Premium)
  // Codice regalo: decide lui percorso e numero massimo di persone, e la prenotazione costa 0
  let gift: Gift | null = null;
  // Codice gratuito (pct 100, es. DEBGIVEAWAY2): prenotazione confermata a 0 €, senza Stripe
  const free = typeof b.giftCode === 'string' && !normalizeCode(b.giftCode) ? findPromo(b.giftCode, new Date(), 'booking') : null;
  if (free && !('expired' in free) && free.pct === 100) {
    if (people > (free.people ?? 10)) return json({ error: 'gift_too_many_people', people: free.people }, 409);
    if (free.maxUses && (await promoUses(env.DB, free.code)) >= free.maxUses) return json({ error: 'gift_used' }, 409);
    if (free.lastDay && b.date > free.lastDay) return json({ error: 'gift_too_late', at: free.lastDay }, 409);
    const tier = free.tier ? (await getTiers(env.DB, exp.id, true)).find((t) => t.id === free.tier) : undefined;
    const day = await availability(env.DB, exp, b.date);
    const slot = day.slots.find((s) => s.time === b.time);
    if (!day.open || !slot || slot.closed) return json({ error: 'slot_closed', reason: day.reason }, 409);
    const lang = b.lang === 'it' ? 'it' : 'en';
    const seat = await holdSeats(env.DB, exp, { date: b.date, time: b.time, people, name: b.name.trim(), email: b.email.trim(), phone: typeof b.phone === 'string' ? b.phone.slice(0, 30) : undefined, lang, newsletter: b.newsletter === true, tier: tier?.id, unitCents: 0, status: 'paid', source: 'promo', note: `promo ${free.code} -100%` }, 0);
    if (!seat) return json({ error: 'not_enough_seats' }, 409);
    if (free.maxUses && (await promoUses(env.DB, free.code)) > free.maxUses) { // due persone insieme: passa solo la prima
      await env.DB.prepare("UPDATE bookings SET status = 'expired' WHERE id = ?").bind(seat.id).run();
      return json({ error: 'gift_used' }, 409);
    }
    const row = await env.DB.prepare('SELECT * FROM bookings WHERE id = ?').bind(seat.id).first<any>();
    await sendOnce(env as MailEnv, 'confirmation', row);
    await notifyStaffNew(env as any, row);
    return json({ ok: true, booking: seat.id, confirmUrl: `${lang === 'it' ? '/it' : ''}/booking-confirmed?b=${seat.id}&free=1` });
  }
  if (free && 'expired' in free) return json({ error: 'promo_expired' }, 409);
  if (b.giftCode !== undefined && b.giftCode !== null && b.giftCode !== '') {
    if (!(await allowAttempt(env.DB, request))) return json({ error: 'too_many' }, 429);
    const code = normalizeCode(b.giftCode);
    gift = code ? await findByCode(env.DB, code) : null;
    const state = giftState(gift);
    if (state !== 'ok') return json({ error: 'gift_' + (state === 'void' ? 'not_found' : state), at: state === 'used' ? gift!.redeemed_at : state === 'expired' ? gift!.expires_at : undefined }, 409);
    if (people > gift!.people) return json({ error: 'gift_too_many_people', people: gift!.people }, 409);
  }
  // Codice sconto (es. DEBORAH10): riduce il prezzo a persona della prenotazione pagata
  let promo: { code: string; pct: number; back?: string } | null = null;
  // Struttura partner (link /p/CODICE, cookie) o codice partner scritto nel campo: nessuno sconto, solo commissione alla struttura
  let partnerRaw: unknown = b.partner ?? partnerFromCookie(request);
  if (!gift && typeof b.promo === 'string' && b.promo.trim()) {
    const p = findPromo(b.promo, new Date(), 'booking');
    if (!p && (await getPartner(env.DB, b.promo))) partnerRaw = b.promo;
    else if (!p || 'expired' in p) return json({ error: p ? 'promo_expired' : 'promo_not_found' }, 400);
    else promo = p;
  }
  const partner = gift ? null : await getPartner(env.DB, partnerRaw).catch(() => null);
  const tiers = await getTiers(env.DB, exp.id, !!gift); // un regalo vale anche se nel frattempo il percorso è stato tolto dalla vendita
  const tier = tiers.length ? tiers.find((t) => t.id === (gift ? gift.tier : b.tier)) : undefined;
  if (tiers.length && !tier) return json({ error: 'pick_tier' }, 400);
  const day = await availability(env.DB, exp, b.date);
  const slot = day.slots.find((s) => s.time === b.time);
  if (!day.open || !slot || slot.closed) return json({ error: 'slot_closed', reason: day.reason }, 409);
  const lang = b.lang === 'it' ? 'it' : 'en';
  const contact = { date: b.date, time: b.time, people, name: b.name.trim(), email: b.email.trim(), phone: typeof b.phone === 'string' ? b.phone.slice(0, 30) : undefined, lang, newsletter: b.newsletter === true, tier: tier?.id };
  if (gift) {
    // Prima i posti (prenotazione già confermata, a 0 €), poi il codice con una scrittura atomica: se due persone usano lo stesso codice insieme, una sola passa.
    const seat = await holdSeats(env.DB, exp, { ...contact, unitCents: 0, status: 'paid', source: 'gift' }, 0);
    if (!seat) return json({ error: 'not_enough_seats' }, 409);
    if (!(await redeemGift(env.DB, gift.id, seat.id))) {
      await env.DB.prepare("UPDATE bookings SET status = 'expired' WHERE id = ?").bind(seat.id).run();
      return json({ error: 'gift_used' }, 409);
    }
    await env.DB.prepare('UPDATE bookings SET gift_id = ? WHERE id = ?').bind(gift.id, seat.id).run();
    const row = await env.DB.prepare('SELECT * FROM bookings WHERE id = ?').bind(seat.id).first<any>();
    await sendOnce(env as MailEnv, 'confirmation', row);
    await notifyStaffNew(env as any, row);
    return json({ ok: true, booking: seat.id, gift: true, confirmUrl: `${lang === 'it' ? '/it' : ''}/booking-confirmed?b=${seat.id}&gift=1` });
  }
  const unitCents = discounted(tier?.price_cents ?? exp.price_cents, promo?.pct ?? 0);
  const hold = await holdSeats(env.DB, exp, { ...contact, unitCents, note: promo ? `promo ${promo.code} -${promo.pct}%` : undefined }, Number(env.HOLD_MINUTES ?? 30));
  if (!hold) return json({ error: 'not_enough_seats' }, 409);
  if (partner) await env.DB.prepare('UPDATE bookings SET partner = ?, partner_pct = ? WHERE id = ?').bind(partner.code, partner.pct, hold.id).run();

  if (env.STRIPE_SECRET_KEY) {
    try {
      const s = await createCheckout(env, exp, { id: hold.id, date: b.date, time: b.time, people, email: b.email, lang, unitCents, tierName: tier ? (lang === 'it' ? tier.name_it : tier.name_en) : undefined, promo }, hold.expires, metaCtx(request));
      await env.DB.prepare('UPDATE bookings SET stripe_session = ? WHERE id = ?').bind(s.id, hold.id).run();
      return json({ ok: true, booking: hold.id, checkoutUrl: s.url });
    } catch (e: any) {
      await env.DB.prepare("UPDATE bookings SET status = 'expired' WHERE id = ?").bind(hold.id).run();
      return json({ error: 'payment_unavailable', detail: String(e?.message ?? '').startsWith('stripe_') ? e.message : 'stripe_unreachable' }, 502);
    }
  }
  // Demo senza Stripe: conferma subito (solo con DEV_AUTOCONFIRM=1), altrimenti resta in attesa
  if (env.DEV_AUTOCONFIRM === '1') {
    await env.DB.prepare("UPDATE bookings SET status = 'paid', expires_at = NULL WHERE id = ?").bind(hold.id).run();
    const row = await env.DB.prepare('SELECT * FROM bookings WHERE id = ?').bind(hold.id).first<any>();
    await sendOnce(env as MailEnv, 'confirmation', row);
    await notifyStaffNew(env as any, row);
    await notifyPartnerBooking(env as MailEnv, row);
  }
  return json({ ok: true, booking: hold.id, demo: true, confirmUrl: `${lang === 'it' ? '/it' : ''}/booking-confirmed?b=${hold.id}` });
};
