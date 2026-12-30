// Regali: codice che vale una wine tasting precisa (percorso + persone). Vedi migrations/0004_gifts.sql.
import type { Env } from './booking';

export interface Gift {
  id: string; token: string; code: string | null; tier: string; people: number; value_cents: number; source: string; status: string; lang: string;
  buyer_name: string | null; buyer_email: string | null; buyer_phone: string | null; recipient_name: string | null; recipient_email: string | null;
  message: string | null; from_name: string | null; delivery: string | null; send_at: string | null; sent_at: string | null;
  stripe_session: string | null; stripe_payment_intent: string | null; redeemed_booking_id: string | null; redeemed_at: string | null;
  expires_at: string | null; paid_at: string | null; created_at: string; note: string | null;
}
export type GiftEnv = Env & { GIFT_MONTHS?: string };

// Niente 0/O, 1/I/L: 31 simboli, 8 posizioni ≈ 8,5 × 10^11 combinazioni
const ALPHABET = '23456789ABCDEFGHJKMNPQRSTUVWXYZ';
export function genCode() {
  const out: string[] = [];
  while (out.length < 8) {
    // scarta i byte fuori multiplo per non sbilanciare la distribuzione
    for (const x of crypto.getRandomValues(new Uint8Array(16))) if (x < 248 && out.length < 8) out.push(ALPHABET[x % 31]);
  }
  return `KOC-${out.slice(0, 4).join('')}-${out.slice(4).join('')}`;
}
/** Accetta minuscole, spazi e trattini mancanti; corregge i caratteri che si confondono. */
export function normalizeCode(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  let s = raw.toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (s.startsWith('KOC')) s = s.slice(3); else return null;
  s = s.replace(/O/g, '0').replace(/[IL]/g, '1'); // non esistono nel codice: restano invalidi, ma senza sorprese
  if (s.length !== 8 || [...s].some((c) => !ALPHABET.includes(c))) return null;
  return `KOC-${s.slice(0, 4)}-${s.slice(4)}`;
}
export const newToken = () => [...crypto.getRandomValues(new Uint8Array(18))].map((x) => x.toString(16).padStart(2, '0')).join('');
export const giftMonths = (env: GiftEnv) => { const n = Number(env.GIFT_MONTHS ?? 6); return Number.isFinite(n) && n > 0 ? n : 6; };
export function addMonths(from: Date, months: number) { const d = new Date(from); d.setUTCMonth(d.getUTCMonth() + months); return d; }

export async function getGift(db: D1Database, id: string | null, token: string | null): Promise<Gift | null> {
  if (!id || !token || token.length < 20) return null;
  const g = await db.prepare('SELECT * FROM gift_codes WHERE id = ?').bind(id).first<Gift>();
  return g && g.token === token ? g : null;
}

export type GiftState = 'ok' | 'not_found' | 'used' | 'expired' | 'inactive' | 'void';
export function giftState(g: Gift | null, now = new Date()): GiftState {
  if (!g || g.status === 'pending') return 'not_found';
  if (g.status === 'redeemed') return 'used';
  if (g.status === 'void') return 'void';
  if (g.status === 'inactive') return 'inactive';
  if (g.expires_at && g.expires_at < now.toISOString()) return 'expired';
  return 'ok';
}
export async function findByCode(db: D1Database, code: string) {
  return db.prepare('SELECT * FROM gift_codes WHERE code = ?').bind(code).first<Gift>();
}

/** Massimo 20 controlli l'ora per IP: il codice è al portatore, non si deve poter andare a tentativi. */
export async function allowAttempt(db: D1Database, request: Request, max = 20) {
  const ip = request.headers.get('cf-connecting-ip') ?? 'local';
  const bucket = new Date().toISOString().slice(0, 13);
  const r = await db.prepare('INSERT INTO gift_attempts (ip, bucket, n) VALUES (?, ?, 1) ON CONFLICT (ip, bucket) DO UPDATE SET n = n + 1 RETURNING n').bind(ip, bucket).first<{ n: number }>();
  return (r?.n ?? 1) <= max;
}

/**
 * Pagamento arrivato: il regalo diventa attivo e riceve il codice. Una sola scrittura condizionata,
 * quindi il webhook ripetuto non crea un secondo codice.
 */
export async function activateGift(env: GiftEnv, id: string, paymentIntent: string | null, now = new Date()): Promise<Gift | null> {
  for (let i = 0; i < 4; i++) {
    try {
      await env.DB.prepare("UPDATE gift_codes SET status = 'active', code = ?, paid_at = ?, expires_at = ?, stripe_payment_intent = ? WHERE id = ? AND status = 'pending'")
        .bind(genCode(), now.toISOString(), addMonths(now, giftMonths(env)).toISOString(), paymentIntent, id).run();
      break;
    } catch (e) { if (i === 3) throw e; } // collisione sul codice (UNIQUE): si riprova con un altro
  }
  const g = await env.DB.prepare('SELECT * FROM gift_codes WHERE id = ?').bind(id).first<Gift>();
  return g && g.status !== 'pending' ? g : null;
}

/** Usa il codice per una prenotazione. Atomico: due riscatti insieme, ne passa uno. */
export async function redeemGift(db: D1Database, giftId: string, bookingId: string, now = new Date()) {
  const r = await db.prepare("UPDATE gift_codes SET status = 'redeemed', redeemed_booking_id = ?, redeemed_at = ? WHERE id = ? AND status = 'active' AND (expires_at IS NULL OR expires_at > ?)")
    .bind(bookingId, now.toISOString(), giftId, now.toISOString()).run();
  return r.meta.changes === 1;
}
/** Prenotazione annullata nei termini: il regalo torna valido (almeno 30 giorni, anche se nel frattempo era scaduto). */
export async function restoreGift(db: D1Database, giftId: string, bookingId: string, now = new Date()) {
  const min = new Date(now.getTime() + 30 * 86400000).toISOString();
  const r = await db.prepare("UPDATE gift_codes SET status = 'active', redeemed_booking_id = NULL, redeemed_at = NULL, expires_at = MAX(COALESCE(expires_at, ?1), ?1) WHERE id = ?2 AND status = 'redeemed' AND redeemed_booking_id = ?3")
    .bind(min, giftId, bookingId).run();
  return r.meta.changes === 1;
}

/** "YYYY-MM-DD" + "HH:MM" a Malta → istante UTC (gestisce l'ora legale) */
export function maltaToUtc(date: string, time: string): Date {
  const guess = Date.UTC(+date.slice(0, 4), +date.slice(5, 7) - 1, +date.slice(8, 10), +time.slice(0, 2), +time.slice(3, 5));
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Malta', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(new Date(guess)).map((x) => [x.type, x.value]));
  const shown = Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute);
  return new Date(guess - (shown - guess));
}

/** Quello che la pagina "card" può vedere (mai il token, mai i dati di pagamento) */
export function giftView(g: Gift) {
  return {
    status: g.status === 'active' && g.expires_at && g.expires_at < new Date().toISOString() ? 'expired' : g.status,
    code: g.status === 'pending' ? null : g.code, tier: g.tier, people: g.people, lang: g.lang, source: g.source,
    recipient_name: g.recipient_name, from_name: g.from_name, message: g.message,
    delivery: g.delivery, send_at: g.send_at, sent_at: g.sent_at, recipient_email: g.recipient_email, expires_at: g.expires_at, value_cents: g.value_cents,
  };
}

/**
 * Codici sconto. Valgono fino alla fine del giorno indicato, ora di Malta.
 * `on`: dove valgono. 'gift' = acquisto dei regali (non il riscatto); 'booking' = prenotazione pagata del wine tasting.
 * Sul regalo il valore non cambia: cambia solo quanto si paga (value_cents = pagato, per ricevuta, IVA e rimborsi).
 */
type PromoScope = 'gift' | 'booking';
// pct 100 = prenotazione gratuita: vale solo per `tier`, fino a `people` persone, al massimo `maxUses` prenotazioni attive (come un regalo)
export const GIFT_PROMOS: { code: string; pct: number; until: string; on: PromoScope[]; tier?: string; people?: number; maxUses?: number; host?: string; lastDay?: string; back?: string }[] = [
  { code: 'XMAS10', pct: 10, until: '2026-12-10', on: ['gift'] },                 // lancio regalo di Natale: prima settimana (3–10/12/2026)
  { code: 'DEBORAH10', pct: 10, until: '2026-12-14', on: ['gift', 'booking'] },   // follower di Deborah Briffa (8/12/2026)
  { code: 'DEBORAH20', pct: 20, until: '2026-12-24', on: ['gift', 'booking'] },   // Deborah Briffa (8/12/2026)
  { code: 'XMASGIFT20', pct: 20, until: '2026-12-24', on: ['gift'] },             // Giovanni 24/12/2026: vale anche sui buoni regalo (su Wine Notes è un promo code Stripe a parte)
  { code: 'DEBGIVEAWAY2', pct: 100, until: '2026-12-31', on: ['booking'], tier: 'maltese', people: 2, maxUses: 1 }, // vincitore giveaway Deborah: Maltese per 2, gratis
  // Giovanni 19/12/2026: Maltese per 2, gratis, 1 uso, da prenotare E fare entro il 31/12/2026 (`lastDay` = ultimo giorno del wine tasting)
  { code: 'MALTA2P4QB', pct: 100, until: '2026-12-31', lastDay: '2026-12-31', on: ['booking'], tier: 'maltese', people: 2, maxUses: 1 },
  { code: 'CINCINS5PA', pct: 100, until: '2027-06-30', on: ['booking'], tier: 'italian', people: 2, maxUses: 1 }, // biglietto di auguri di Giovanni (16/12/2026): Italiano per 2, gratis, prenotare entro 30/6/2027
  // Giovanni 30/12/2026: Italiano per 2, gratis, 1 uso, wine tasting da fare entro il 31/3/2027
  { code: 'IDAN7QX4M', pct: 100, until: '2027-03-31', lastDay: '2027-03-31', on: ['booking'], tier: 'italian', people: 2, maxUses: 1 },
  // Iscritti Fort Fitness (Giovanni 30/12/2026): 20% sul wine tasting, senza scadenza. Lo applica da sola la pagina /fort-fitness; `back` = dove torna chi annulla il pagamento.
  { code: 'FORTFIT', pct: 20, until: '2099-12-31', on: ['booking'], back: '/fort-fitness' },
  // Prova gratuita per gli hotel che hanno risposto alla proposta partner (Giovanni 17/12/2026): Italiano per 2, gratis, prenotare entro 31/1/2027.
  // `host` = nome dell'hotel: compare nell'oggetto dell'email di avviso allo staff ("HOTEL CODE").
  { code: 'TRYBARRISTER', pct: 100, until: '2027-01-31', on: ['booking'], tier: 'italian', people: 2, maxUses: 1, host: 'The Barrister' },
  { code: 'TRYCASAROOMS', pct: 100, until: '2027-01-31', on: ['booking'], tier: 'italian', people: 2, maxUses: 1, host: 'Casa Rooms' },
  { code: 'TRY248', pct: 100, until: '2027-01-31', on: ['booking'], tier: 'italian', people: 2, maxUses: 1, host: '248 Boutique Studios' },
];
export function findPromo(raw: unknown, now = new Date(), scope: PromoScope = 'gift') {
  if (typeof raw !== 'string') return null;
  const code = raw.toUpperCase().replace(/[^A-Z0-9]/g, '');
  const p = GIFT_PROMOS.find((x) => x.code === code && x.on.includes(scope));
  if (!p) return null;
  return now < maltaToUtc(p.until, '23:59') ? { code: p.code, pct: p.pct, tier: p.tier, people: p.people, maxUses: p.maxUses, lastDay: p.lastDay, back: p.back } : { code: p.code, pct: 0, expired: true as const };
}
/** Prenotazioni attive (in attesa o confermate) fatte con un codice sconto: per i codici a uso limitato */
export async function promoUses(db: D1Database, code: string) {
  const r = await db.prepare("SELECT COUNT(*) AS n FROM bookings WHERE status IN ('hold','paid') AND note LIKE ?").bind(`promo ${code} %`).first<{ n: number }>();
  return r?.n ?? 0;
}
export const discounted = (cents: number, pct: number) => Math.round((cents * (100 - pct)) / 100);

/** Hotel a cui appartiene un codice prova (dalla nota "promo CODICE -100%" della prenotazione), o null. */
export function promoHost(note: unknown): { code: string; host: string } | null {
  const m = typeof note === 'string' ? note.match(/promo ([A-Z0-9]+)/) : null;
  const p = m ? GIFT_PROMOS.find((x) => x.code === m[1] && x.host) : undefined;
  return p ? { code: p.code, host: p.host! } : null;
}
