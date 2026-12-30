// Stripe Checkout via API REST (nessun SDK, gira nel Worker)
import type { Env, Experience } from './booking';
import { metaStripeFields } from './meta';

export async function createCheckout(env: Env, exp: Experience, booking: { id: string; date: string; time: string; people: number; email: string; lang: string; unitCents: number; tierName?: string; promo?: { code: string; pct: number; back?: string } | null }, expiresAt: string, meta: Record<string, string> | null = null) {
  const site = env.SITE_URL ?? 'http://localhost:4321';
  const it = booking.lang === 'it';
  const name = (it ? exp.name_it : exp.name_en) + (booking.tierName ? ` ${booking.tierName}` : '') + ` · ${booking.date} ${booking.time}` + (booking.promo ? ` (${booking.promo.code} −${booking.promo.pct}%)` : '');
  const f = new URLSearchParams({
    mode: 'payment',
    'payment_method_types[0]': 'card', // carta + Apple Pay / Google Pay; niente metodi lenti
    customer_email: booking.email,
    client_reference_id: booking.id,
    'metadata[booking_id]': booking.id,
    'line_items[0][quantity]': String(booking.people),
    'line_items[0][price_data][currency]': 'eur',
    'line_items[0][price_data][unit_amount]': String(booking.unitCents),
    'line_items[0][price_data][product_data][name]': name,
    expires_at: String(Math.max(Math.floor(new Date(expiresAt).getTime() / 1000), Math.floor(Date.now() / 1000) + 30 * 60 + 5)),
    locale: it ? 'it' : 'en',
    success_url: `${site}${it ? '/it' : ''}/booking-confirmed?b=${booking.id}`,
    cancel_url: `${site}${booking.promo?.back ?? (it ? '/it/degustazione-vini' : '/wine-tasting')}`,
    ...metaStripeFields(meta),
  });
  const r = await fetch('https://api.stripe.com/v1/checkout/sessions', {
    method: 'POST', headers: { Authorization: `Bearer ${(env.STRIPE_SECRET_KEY ?? "").trim()}`, 'Content-Type': 'application/x-www-form-urlencoded' }, body: f,
  });
  const j: any = await r.json();
  if (!r.ok) { console.error('stripe checkout', r.status, j?.error?.type, j?.error?.code, j?.error?.message); throw new Error(`stripe_${r.status}_${j?.error?.type ?? ''}_${j?.error?.code ?? ''}`); }
  return { id: j.id as string, url: j.url as string };
}

/** Verifica della firma Stripe-Signature (HMAC SHA-256, tolleranza 5 minuti) */
export async function verifyStripe(payload: string, header: string | null, secret: string) {
  if (!header) return false;
  const parts = Object.fromEntries(header.split(',').map((kv) => kv.split('=') as [string, string]));
  const t = parts.t; const v1 = header.split(',').filter((x) => x.startsWith('v1=')).map((x) => x.slice(3));
  if (!t || !v1.length || Math.abs(Date.now() / 1000 - Number(t)) > 300) return false;
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const sig = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(`${t}.${payload}`));
  const hex = [...new Uint8Array(sig)].map((b) => b.toString(16).padStart(2, '0')).join('');
  return v1.some((s) => s.length === hex.length && [...s].reduce((acc, c, i) => acc | (c.charCodeAt(0) ^ hex.charCodeAt(i)), 0) === 0);
}

export async function refund(env: Env, paymentIntent: string) {
  const r = await fetch('https://api.stripe.com/v1/refunds', { method: 'POST', headers: { Authorization: `Bearer ${(env.STRIPE_SECRET_KEY ?? "").trim()}`, 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ payment_intent: paymentIntent }) });
  if (!r.ok) throw new Error('refund_failed');
}

/** Checkout di un regalo: una riga "Gift · Italian wine tasting for 2". I dati del regalo stanno nel D1, in Stripe va solo l'id. */
export async function createGiftCheckout(env: Env, g: { id: string; token: string; lang: string; email: string; amountCents: number; tierName: string; people: number; promo?: { code: string; pct: number } | null; back?: string }, meta: Record<string, string> | null = null) {
  const site = env.SITE_URL ?? 'http://localhost:4321';
  const it = g.lang === 'it';
  const f = new URLSearchParams({
    mode: 'payment',
    'payment_method_types[0]': 'card',
    customer_email: g.email,
    'metadata[gift_id]': g.id,
    'payment_intent_data[metadata][gift_id]': g.id,
    'payment_intent_data[description]': `Koccio gift ${g.id}`,
    'line_items[0][quantity]': '1',
    'line_items[0][price_data][currency]': 'eur',
    'line_items[0][price_data][unit_amount]': String(g.amountCents),
    'line_items[0][price_data][product_data][name]': (it ? `Regalo · Degustazione ${g.tierName} per ${g.people}` : `Gift · ${g.tierName} wine tasting for ${g.people}`) + (g.promo ? ` (${g.promo.code} −${g.promo.pct}%)` : ''),
    locale: it ? 'it' : 'en',
    success_url: `${site}${it ? '/it/regalo-card' : '/gift-card'}?g=${g.id}&t=${g.token}&new=1`,
    cancel_url: `${site}${g.back ?? (it ? '/it/regala' : '/gift')}`, // chi torna indietro dalla pagina guidata ritrova quella
    ...metaStripeFields(meta),
  });
  const r = await fetch('https://api.stripe.com/v1/checkout/sessions', {
    method: 'POST', headers: { Authorization: `Bearer ${(env.STRIPE_SECRET_KEY ?? "").trim()}`, 'Content-Type': 'application/x-www-form-urlencoded' }, body: f,
  });
  const j: any = await r.json();
  if (!r.ok) { console.error('stripe gift checkout', r.status, j?.error?.type, j?.error?.code, j?.error?.message); throw new Error(`stripe_${r.status}_${j?.error?.type ?? ''}_${j?.error?.code ?? ''}`); }
  return { id: j.id as string, url: j.url as string };
}
