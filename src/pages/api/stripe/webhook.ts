import type { APIRoute } from 'astro';
import { verifyStripe } from '../../../lib/stripe';
import { json, envOf } from '../../../lib/http';
import { notifyStaffNew, sendOnce, type MailEnv } from '../../../lib/mail';
export const prerender = false;

// Webhook Stripe: conferma su checkout.session.completed, libera i posti su checkout.session.expired. Idempotente.
export const POST: APIRoute = async ({ request, locals }) => {
  const env = envOf(locals);
  const payload = await request.text();
  const whsec = (env.STRIPE_WEBHOOK_SECRET ?? '').trim();
  if (!whsec || !(await verifyStripe(payload, request.headers.get('stripe-signature'), whsec))) {
    // Indizio senza rivelare il segreto: dice solo se il valore salvato ha la forma giusta
    return json({ error: 'bad_signature', secret_shape: !whsec ? 'missing' : whsec.startsWith('whsec_') ? 'whsec' : whsec.startsWith('sk_') ? 'looks_like_secret_key' : whsec.startsWith('pk_') ? 'looks_like_publishable_key' : 'other' }, 400);
  }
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
