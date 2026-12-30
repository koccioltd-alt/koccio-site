// Logica prenotazioni: disponibilità, blocco atomico dei posti, scadenza dei blocchi.
// Fuso orario del locale: Europe/Malta.
export interface Env {
  DB: D1Database;
  SITE_URL?: string; ADMIN_EMAILS?: string; ADMIN_KEY?: string; TRUST_ACCESS?: string; HOLD_MINUTES?: string;
  STRIPE_SECRET_KEY?: string; STRIPE_WEBHOOK_SECRET?: string; DEV_AUTOCONFIRM?: string;
  META_PIXEL_ID?: string; META_CAPI_TOKEN?: string; META_TEST_EVENT_CODE?: string;
}
export interface Experience {
  id: string; name_en: string; name_it: string; price_cents: number; capacity: number;
  days: number[]; slots: string[]; bookings_open: number; min_notice_hours: number;
}

const TZ = 'Europe/Malta';
export const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
export const TIME_RE = /^\d{2}:\d{2}$/;

/** "YYYY-MM-DD HH:MM" adesso a Malta */
export function maltaNow(d = new Date()) {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-GB', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(d).map((x) => [x.type, x.value]));
  return { date: `${p.year}-${p.month}-${p.day}`, time: `${p.hour}:${p.minute}` };
}
/** minuti tra adesso (Malta) e data+ora (Malta) */
export function minutesUntil(date: string, time: string, now = new Date()) {
  const n = maltaNow(now);
  const a = Date.UTC(+date.slice(0, 4), +date.slice(5, 7) - 1, +date.slice(8, 10), +time.slice(0, 2), +time.slice(3, 5));
  const b = Date.UTC(+n.date.slice(0, 4), +n.date.slice(5, 7) - 1, +n.date.slice(8, 10), +n.time.slice(0, 2), +n.time.slice(3, 5));
  return (a - b) / 60000;
}
export const dow = (date: string) => new Date(date + 'T12:00:00Z').getUTCDay();

export async function getExperience(db: D1Database, id: string): Promise<Experience | null> {
  const r = await db.prepare('SELECT * FROM experiences WHERE id = ?').bind(id).first<any>();
  return r ? { ...r, days: JSON.parse(r.days), slots: JSON.parse(r.slots) } : null;
}
export interface Tier { id: string; name_en: string; name_it: string; price_cents: number; sort: number; active: number }
export async function getTiers(db: D1Database, expId: string, all = false): Promise<Tier[]> {
  const { results } = await db.prepare(`SELECT id, name_en, name_it, price_cents, sort, active FROM tiers WHERE experience_id = ? ${all ? '' : 'AND active = 1'} ORDER BY sort`).bind(expId).all<Tier>();
  return results;
}
export async function listExperiences(db: D1Database): Promise<Experience[]> {
  const { results } = await db.prepare('SELECT * FROM experiences ORDER BY id DESC').all<any>();
  return results.map((r) => ({ ...r, days: JSON.parse(r.days), slots: JSON.parse(r.slots) }));
}

/** Libera i blocchi scaduti (chiamato a ogni lettura e dal cron) */
export async function expireHolds(db: D1Database) {
  await db.prepare("UPDATE bookings SET status = 'expired' WHERE status = 'hold' AND expires_at < ?").bind(new Date().toISOString()).run();
}

const TAKEN_SQL = `COALESCE((SELECT SUM(people) FROM bookings b WHERE b.experience_id = ?1 AND b.date = ?2 AND b.time = ?3 AND b.status IN ('hold','paid')),0)
  + COALESCE((SELECT blocked FROM slot_overrides o WHERE o.experience_id = ?1 AND o.date = ?2 AND o.time = ?3),0)`;

// Aperture straordinarie: date fuori dai giorni normali in cui l'esperienza è prenotabile con i turni soliti.
const EXTRA_DATES: Record<string, string[]> = { 'wine-tasting': ['2027-01-02'] };

export type DayState = { open: boolean; reason?: 'closed_day' | 'not_offered' | 'bookings_closed' | 'past'; slots: { time: string; left: number; closed: boolean }[] };

export async function availability(db: D1Database, exp: Experience, date: string, now = new Date()): Promise<DayState> {
  await expireHolds(db);
  if (!exp.bookings_open) return { open: false, reason: 'bookings_closed', slots: [] };
  if (!exp.days.includes(dow(date)) && !EXTRA_DATES[exp.id]?.includes(date)) return { open: false, reason: 'not_offered', slots: [] };
  const closure = await db.prepare("SELECT 1 FROM closures WHERE date = ? AND experience_id IN ('*', ?)").bind(date, exp.id).first();
  if (closure) return { open: false, reason: 'closed_day', slots: [] };
  const slots = [];
  for (const time of exp.slots) {
    const row = await db.prepare(`SELECT ${TAKEN_SQL} AS taken, COALESCE((SELECT closed FROM slot_overrides o WHERE o.experience_id = ?1 AND o.date = ?2 AND o.time = ?3),0) AS closed`).bind(exp.id, date, time).first<{ taken: number; closed: number }>();
    const tooLate = minutesUntil(date, time, now) < exp.min_notice_hours * 60;
    const closed = !!row!.closed || tooLate;
    slots.push({ time, left: closed ? 0 : Math.max(0, exp.capacity - row!.taken), closed });
  }
  if (slots.every((s) => s.closed && minutesUntil(date, s.time, now) < exp.min_notice_hours * 60)) return { open: false, reason: 'past', slots };
  return { open: true, slots };
}

/**
 * Blocca i posti con UNA sola scrittura condizionata: l'INSERT avviene solo se dopo la somma
 * restano posti. SQLite esegue lo statement in modo atomico, quindi due richieste sull'ultimo
 * posto non possono passare entrambe.
 */
export async function holdSeats(db: D1Database, exp: Experience, b: { date: string; time: string; people: number; name: string; email: string; phone?: string; lang: string; newsletter: boolean; source?: string; status?: string; note?: string; tier?: string; unitCents?: number }, holdMinutes: number) {
  const id = crypto.randomUUID();
  const now = new Date();
  const expires = new Date(now.getTime() + holdMinutes * 60000).toISOString();
  const res = await db.prepare(
    `INSERT INTO bookings (id, experience_id, date, time, people, name, email, phone, lang, newsletter, status, source, amount_cents, created_at, expires_at, note, tier)
     SELECT ?4, ?1, ?2, ?3, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?18
     WHERE (?17 - (${TAKEN_SQL})) >= ?5
       AND COALESCE((SELECT closed FROM slot_overrides o WHERE o.experience_id = ?1 AND o.date = ?2 AND o.time = ?3),0) = 0`
  ).bind(exp.id, b.date, b.time, id, b.people, b.name, b.email, b.phone ?? null, b.lang, b.newsletter ? 1 : 0,
    b.status ?? 'hold', b.source ?? 'web', (b.unitCents ?? exp.price_cents) * b.people, now.toISOString(), b.status === 'paid' ? null : expires, b.note ?? null, exp.capacity, b.tier ?? null).run();
  return res.meta.changes === 1 ? { id, expires } : null;
}
