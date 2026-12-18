// Una tantum (18/12/2026): prenotazioni pagate nei giorni in cui il locale è chiuso a Natale.
// Il cron le annulla e le rimborsa per intero su Stripe (o rende di nuovo valido il codice regalo).
// Nessuna email automatica all'ospite: le scuse partono a mano. Togliere dopo il 26/12/2026.
import { refund } from './stripe';
import { restoreGift } from './gift';

const DATES = ['2026-12-23', '2026-12-24', '2026-12-25', '2026-12-26'];

export async function refundClosedDays(env: { DB: D1Database; STRIPE_SECRET_KEY?: string }) {
  const rows = (await env.DB.prepare(`SELECT * FROM bookings WHERE status = 'paid' AND date IN (${DATES.map(() => '?').join(',')})`).bind(...DATES).all<any>()).results;
  for (const b of rows) {
    // Prima si segna come annullata (una volta sola), poi si rimborsa
    const upd = await env.DB.prepare("UPDATE bookings SET status = 'cancelled', cancelled_at = ?, note = COALESCE(note,'') || ' [annullata: locale chiuso a Natale]' WHERE id = ? AND status = 'paid'").bind(new Date().toISOString(), b.id).run();
    if (upd.meta.changes !== 1) continue;
    if (b.gift_id) { await restoreGift(env.DB, b.gift_id, b.id); continue; }
    if (b.stripe_payment_intent && b.amount_cents > 0) {
      try {
        if (!env.STRIPE_SECRET_KEY) throw new Error('no_key');
        await refund(env as any, b.stripe_payment_intent);
        await env.DB.prepare('UPDATE bookings SET refunded_cents = ? WHERE id = ?').bind(b.amount_cents, b.id).run();
      } catch {
        await env.DB.prepare("UPDATE bookings SET note = COALESCE(note,'') || ' [RIMBORSO NON RIUSCITO: farlo da Stripe]' WHERE id = ?").bind(b.id).run();
      }
    }
  }
}
