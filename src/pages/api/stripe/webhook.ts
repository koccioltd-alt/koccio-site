import type { APIRoute } from 'astro';
import { verifyStripe } from '../../../lib/stripe';
import { json, envOf } from '../../../lib/http';
import { notifyStaffNew, sendOnce, type MailEnv } from '../../../lib/mail';
export const prerender = false;

// Webhook Stripe: conferma su checkout.session.completed, libera i posti su checkout.session.expired. Idempotente.
export const POST: APIRoute = async ({ request, locals }) => {
  const env = envOf(locals);
  const payload = await request.text();
  if (!env.STRIPE_WEBHOOK_SECRET || !(await verifyStripe(payload, request.headers.get('stripe-signature'), env.STRIPE_WEBHOOK_SECRET))) return json({ error: 'bad_signature' }, 400);
  const ev = JSON.parse(payload);
  const s = ev.data?.object ?? {};
  const id = s.metadata?.booking_id ?? s.client_reference_id;
  if (!id) return json({ ok: true });
  if (ev.type === 'checkout.session.completed' && s.payment_status === 'paid') {
    // Se il blocco era già scaduto ma Stripe ha incassato, la prenotazione vale comunque: lo staff la vede in /admin
    await env.DB.prepare("UPDATE bookings SET status = 'paid', expires_at = NULL, stripe_payment_intent = ? WHERE id = ? AND status IN ('hold','expired')").bind(s.payment_intent ?? null, id).run();
    const b = await env.DB.prepare("SELECT * FROM bookings WHERE id = ? AND status = 'paid'").bind(id).first<any>();
    if (b) { await sendOnce(env as MailEnv, 'confirmation', b); await notifyStaffNew(env as any, b); } // idempotente: Stripe può ripetere l'evento
  } else if (ev.type === 'checkout.session.expired') {
    await env.DB.prepare("UPDATE bookings SET status = 'expired' WHERE id = ? AND status = 'hold'").bind(id).run();
  }
  return json({ ok: true });
};
