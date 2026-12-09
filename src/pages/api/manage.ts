import type { APIRoute } from 'astro';
import { json, envOf } from '../../lib/http';
import { refund } from '../../lib/stripe';
import { cancelTerms, sendOnce, type MailEnv } from '../../lib/mail';
import { restoreGift } from '../../lib/gift';
export const prerender = false;

// Link "gestisci / cancella" delle email: GET mostra la prenotazione, POST la cancella (con rimborso se in tempo).
async function load(env: MailEnv, id: string | null, t: string | null) {
  if (!id || !t || t.length < 20) return null;
  const b = await env.DB.prepare('SELECT * FROM bookings WHERE id = ?').bind(id).first<any>();
  return b && b.manage_token === t ? b : null;
}
const view = (b: any, terms: ReturnType<typeof cancelTerms>) => ({
  name: b.name.split(' ')[0], date: b.date, time: b.time, people: b.people, amount_cents: b.amount_cents, status: b.status, lang: b.lang,
  refunded_cents: b.refunded_cents, gift: !!b.gift_id, canCancel: b.status === 'paid' && !terms.started, refundable: terms.refundable, refundHours: terms.refundHours,
});

export const GET: APIRoute = async ({ url, locals }) => {
  const env = envOf(locals) as MailEnv;
  const b = await load(env, url.searchParams.get('b'), url.searchParams.get('t'));
  if (!b) return json({ error: 'not_found' }, 404);
  return json(view(b, cancelTerms(env, b)));
};

export const POST: APIRoute = async ({ request, locals }) => {
  const env = envOf(locals) as MailEnv;
  let a: any; try { a = await request.json(); } catch { return json({ error: 'bad_json' }, 400); }
  const b = await load(env, a.b, a.t);
  if (!b) return json({ error: 'not_found' }, 404);
  const terms = cancelTerms(env, b);
  if (b.status !== 'paid' || terms.started) return json({ error: 'not_cancellable', ...view(b, terms) }, 409);
  if (!terms.refundable && a.acceptNoRefund !== true) return json({ error: 'confirm_no_refund', ...view(b, terms) }, 409);
  // Prima si segna come annullata (libera il posto e blocca doppi clic), poi si rimborsa
  const upd = await env.DB.prepare("UPDATE bookings SET status = 'cancelled', cancelled_at = ?, note = COALESCE(note,'') || ' [cancellata dall''ospite]' WHERE id = ? AND status = 'paid'").bind(new Date().toISOString(), b.id).run();
  if (upd.meta.changes !== 1) return json({ error: 'not_cancellable' }, 409);
  let refunded = 0;
  // Regalo: se si cancella in tempo il codice torna valido (nessun movimento di denaro)
  const giftBack = !!b.gift_id && terms.refundable && (await restoreGift(env.DB, b.gift_id, b.id));
  if (!b.gift_id && b.stripe_payment_intent && b.amount_cents > 0 && terms.refundable && env.STRIPE_SECRET_KEY) {
    try { await refund(env, b.stripe_payment_intent); refunded = b.amount_cents; }
    catch { await env.DB.prepare("UPDATE bookings SET note = COALESCE(note,'') || ' [RIMBORSO NON RIUSCITO: farlo da Stripe]' WHERE id = ?").bind(b.id).run(); }
    await env.DB.prepare('UPDATE bookings SET refunded_cents = ? WHERE id = ?').bind(refunded, b.id).run();
  }
  b.refunded_cents = refunded; b.status = 'cancelled';
  await sendOnce(env, 'cancelled', b, { refundable: giftBack });
  const staff = (env.ADMIN_EMAILS ?? '').split(',')[0]?.trim();
  if (staff) await sendOnce(env, 'staff_cancelled', b, { to: staff, refundable: giftBack });
  return json({ ok: true, ...view(b, terms), refunded_cents: refunded, giftBack });
};
