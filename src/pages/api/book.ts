import type { APIRoute } from 'astro';
import { availability, getExperience, getTiers, holdSeats, DATE_RE, TIME_RE } from '../../lib/booking';
import { createCheckout } from '../../lib/stripe';
import { json, envOf } from '../../lib/http';
import { notifyStaffNew, sendOnce, type MailEnv } from '../../lib/mail';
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
  const tiers = await getTiers(env.DB, exp.id);
  const tier = tiers.length ? tiers.find((t) => t.id === b.tier) : undefined;
  if (tiers.length && !tier) return json({ error: 'pick_tier' }, 400);
  const day = await availability(env.DB, exp, b.date);
  const slot = day.slots.find((s) => s.time === b.time);
  if (!day.open || !slot || slot.closed) return json({ error: 'slot_closed', reason: day.reason }, 409);
  const lang = b.lang === 'it' ? 'it' : 'en';
  const hold = await holdSeats(env.DB, exp, { date: b.date, time: b.time, people, name: b.name.trim(), email: b.email.trim(), phone: typeof b.phone === 'string' ? b.phone.slice(0, 30) : undefined, lang, newsletter: b.newsletter === true, tier: tier?.id, unitCents: tier?.price_cents }, Number(env.HOLD_MINUTES ?? 30));
  if (!hold) return json({ error: 'not_enough_seats' }, 409);

  if (env.STRIPE_SECRET_KEY) {
    try {
      const s = await createCheckout(env, exp, { id: hold.id, date: b.date, time: b.time, people, email: b.email, lang, unitCents: tier?.price_cents ?? exp.price_cents, tierName: tier ? (lang === 'it' ? tier.name_it : tier.name_en) : undefined }, hold.expires);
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
  }
  return json({ ok: true, booking: hold.id, demo: true, confirmUrl: `${lang === 'it' ? '/it' : ''}/booking-confirmed?b=${hold.id}` });
};
