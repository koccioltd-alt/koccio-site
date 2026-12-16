import type { APIRoute } from 'astro';
import { verifyStripe } from '../../../lib/stripe';
import { json, envOf } from '../../../lib/http';
import { notifyStaffNew, sendOnce, type MailEnv } from '../../../lib/mail';
import { activateGift, type GiftEnv } from '../../../lib/gift';
import { sendGiftMails } from '../../../lib/giftmail';
import { sendPurchase } from '../../../lib/meta';
import { notifyPartnerBooking } from '../../../lib/partners';
export const prerender = false;

// Webhook Stripe: prenotazioni e regali. Conferma su checkout.session.completed, libera i posti su checkout.session.expired. Idempotente.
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
  // Regalo: nasce valido (con il suo codice) solo qui, mai dalla pagina di successo. Ripetere l'evento non crea un secondo codice.
  const giftId = s.metadata?.gift_id;
  if (giftId) {
    if (ev.type === 'checkout.session.completed' && s.payment_status === 'paid') {
      const g = await activateGift(env as GiftEnv, giftId, s.payment_intent ?? null);
      if (g) {
        await sendGiftMails(env as MailEnv, g);
        await sendPurchase(env as any, s, { eventId: 'gift-' + giftId, contentName: 'Wine tasting gift card', contentId: (g as any).tier });
      }
    } else if (ev.type === 'checkout.session.expired') {
      await env.DB.prepare("DELETE FROM gift_codes WHERE id = ? AND status = 'pending'").bind(giftId).run();
    }
    return json({ ok: true });
  }
  const id = s.metadata?.booking_id ?? s.client_reference_id;
  if (!id) return json({ ok: true });
  if (ev.type === 'checkout.session.completed' && s.payment_status === 'paid') {
    // Se il blocco era già scaduto ma Stripe ha incassato, la prenotazione vale comunque: lo staff la vede in /admin
    await env.DB.prepare("UPDATE bookings SET status = 'paid', expires_at = NULL, stripe_payment_intent = ? WHERE id = ? AND status IN ('hold','expired')").bind(s.payment_intent ?? null, id).run();
    const b = await env.DB.prepare("SELECT * FROM bookings WHERE id = ? AND status = 'paid'").bind(id).first<any>();
    if (b) { await sendOnce(env as MailEnv, 'confirmation', b); await notifyStaffNew(env as any, b); await notifyPartnerBooking(env as MailEnv, b); await sendPurchase(env as any, s, { eventId: 'booking-' + id, contentName: 'Wine tasting', contentId: b.experience_id }); } // idempotente: Stripe può ripetere l'evento
  } else if (ev.type === 'checkout.session.expired') {
    await env.DB.prepare("UPDATE bookings SET status = 'expired' WHERE id = ? AND status = 'hold'").bind(id).run();
  }
  return json({ ok: true });
};
