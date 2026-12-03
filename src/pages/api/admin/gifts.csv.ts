import type { APIRoute } from 'astro';
import { envOf, adminEmail } from '../../../lib/http';
import { vatOf } from '../../../lib/giftmail';
export const prerender = false;
// GET /api/admin/gifts.csv → tutti i regali (riconciliazione: venduto, IVA, usato, scadenza)
export const GET: APIRoute = async ({ request, url, locals }) => {
  const env = envOf(locals);
  if (!adminEmail(request, env)) return new Response('unauthorized', { status: 401 });
  const rows = (await env.DB.prepare(`SELECT g.*, (SELECT b.date || ' ' || b.time FROM bookings b WHERE b.id = g.redeemed_booking_id) AS used_for FROM gift_codes g WHERE g.status <> 'pending' ORDER BY g.created_at`).all()).results as any[];
  const esc = (v: unknown) => { const s = v == null ? '' : String(v); return /[",\n;]/.test(s) || /^[=+\-@]/.test(s) ? '"' + s.replace(/^([=+\-@])/, "'$1").replace(/"/g, '""') + '"' : s; };
  const now = new Date().toISOString();
  const site = env.SITE_URL ?? url.origin;
  const head = ['code', 'status', 'source', 'tier', 'people', 'paid_eur', 'vat_18_eur', 'paid_at', 'expires_at', 'buyer_name', 'buyer_email', 'recipient_name', 'recipient_email', 'delivery', 'sent_at', 'redeemed_at', 'used_for', 'note', 'card_url'];
  const body = rows.map((r) => [r.code, r.status === 'active' && r.expires_at && r.expires_at < now ? 'expired' : r.status, r.source, r.tier, r.people, (r.value_cents / 100).toFixed(2), (vatOf(r.value_cents) / 100).toFixed(2), r.paid_at, r.expires_at, r.buyer_name, r.buyer_email, r.recipient_name, r.recipient_email, r.delivery, r.sent_at, r.redeemed_at, r.used_for, r.note, `${site}/gift-card?g=${r.id}&t=${r.token}`].map(esc).join(','));
  return new Response([head.join(','), ...body].join('\n'), { headers: { 'content-type': 'text/csv; charset=utf-8', 'content-disposition': 'attachment; filename="koccio-regali.csv"' } });
};
