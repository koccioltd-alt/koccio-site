// Statistiche anonime delle pagine (senza cookie): raccolta in /api/ev, riepilogo nel backoffice.
import { maltaNow } from './booking';

const DDL = [
  'CREATE TABLE IF NOT EXISTS page_events (id INTEGER PRIMARY KEY AUTOINCREMENT, ts TEXT NOT NULL, day TEXT NOT NULL, page TEXT NOT NULL, vid TEXT NOT NULL, ev TEXT NOT NULL, val TEXT, src TEXT NOT NULL)',
  'CREATE INDEX IF NOT EXISTS page_events_day ON page_events (day, page)',
  'CREATE TABLE IF NOT EXISTS gift_ab (gift_id TEXT PRIMARY KEY, variant TEXT NOT NULL, src TEXT NOT NULL, vid TEXT, ts TEXT NOT NULL)',
];
let ready = false;
export async function ensureVisits(db: D1Database) {
  if (ready) return;
  await db.batch(DDL.map((s) => db.prepare(s)));
  ready = true;
}

const EVS = new Set(['view', 'scroll', 'click', 'checkout', 'leave']);
export function cleanEvent(b: any) {
  const page = typeof b?.p === 'string' && /^[a-z-]{2,30}$/.test(b.p) ? b.p : null;
  const vid = typeof b?.v === 'string' && /^[a-z0-9]{8,24}$/.test(b.v) ? b.v : null;
  const ev = typeof b?.e === 'string' && EVS.has(b.e) ? b.e : null;
  if (!page || !vid || !ev) return null;
  const val = typeof b.x === 'string' || typeof b.x === 'number' ? String(b.x).replace(/[^\w:.\-]/g, '').slice(0, 40) : null;
  const src = b.s === 'meta' ? 'meta' : 'other';
  const { ch, land } = cleanOrigin(b);
  return { page, vid, ev, val, src, ch: ev === 'view' ? ch : null, land: ev === 'view' ? land : null };
}

/** Provenienza della visita (window.kSrc nel browser): canale, pagina di ingresso, dispositivo. */
export function cleanOrigin(b: any) {
  const o = b?.o && typeof b.o === 'object' ? b.o : null;
  const c = typeof o?.c === 'string' ? o.c.toLowerCase().replace(/[^a-z0-9:./_-]/g, '').slice(0, 60) : '';
  const d = o?.d === 'mob' || o?.d === 'desk' ? o.d : '';
  const l = typeof o?.l === 'string' ? o.l.replace(/[^\w/.-]/g, '').slice(0, 80) : '';
  return { ch: c ? (d ? c + '|' + d : c) : null, land: l || null };
}

/** Riepilogo degli ultimi `days` giorni (date di Malta), per fonte. */
export async function visitStats(db: D1Database, page = 'gift', days = 7) {
  await ensureVisits(db);
  const to = maltaNow().date;
  const d = new Date(to + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() - (days - 1));
  const from = d.toISOString().slice(0, 10);
  const rows = (await db.prepare(`SELECT src,
      COUNT(DISTINCT CASE WHEN ev='view' THEN vid END) AS visits,
      COUNT(DISTINCT CASE WHEN ev='scroll' AND CAST(val AS INTEGER) >= 25 THEN vid END) AS s25,
      COUNT(DISTINCT CASE WHEN ev='scroll' AND CAST(val AS INTEGER) >= 50 THEN vid END) AS s50,
      COUNT(DISTINCT CASE WHEN ev='scroll' AND CAST(val AS INTEGER) >= 75 THEN vid END) AS s75,
      COUNT(DISTINCT CASE WHEN ev='scroll' AND CAST(val AS INTEGER) >= 100 THEN vid END) AS s100,
      COUNT(DISTINCT CASE WHEN ev='click' THEN vid END) AS clicked,
      COUNT(DISTINCT CASE WHEN ev='checkout' THEN vid END) AS checkout,
      CAST(AVG(CASE WHEN ev='leave' THEN CAST(val AS INTEGER) END) AS INTEGER) AS avg_sec
    FROM page_events WHERE page = ? AND day BETWEEN ? AND ? GROUP BY src`).bind(page, from, to).all()).results;
  const clicks = (await db.prepare(`SELECT val, COUNT(DISTINCT vid) AS n FROM page_events WHERE page = ? AND day BETWEEN ? AND ? AND ev = 'click' GROUP BY val ORDER BY n DESC LIMIT 12`).bind(page, from, to).all()).results;
  const perDay = (await db.prepare(`SELECT day, src, COUNT(DISTINCT vid) AS visits FROM page_events WHERE page = ? AND day BETWEEN ? AND ? AND ev = 'view' GROUP BY day, src ORDER BY day`).bind(page, from, to).all()).results;
  return { page, from, to, rows, clicks, perDay };
}

/** Pagine del test A/B sulla pagina regalo (page_events.page). */
export const AB_PAGES = { a: 'gift', b: 'gift-b' } as const;

/** Salva quale pagina ha generato un acquisto (mai bloccante). */
export async function recordGiftAb(db: D1Database, giftId: string, b: any) {
  const variant = b?.ab === 'a' || b?.ab === 'b' ? b.ab : 'it';
  const { ch, land } = cleanOrigin(b);
  const vid = typeof b?.vid === 'string' && /^[a-z0-9]{8,24}$/.test(b.vid) ? b.vid : null;
  try {
    await ensureVisits(db);
    await db.prepare('INSERT OR IGNORE INTO gift_ab (gift_id, variant, src, vid, ts, ch, land) VALUES (?, ?, ?, ?, ?, ?, ?)').bind(giftId, variant, b?.src === 'meta' ? 'meta' : 'other', vid, new Date().toISOString(), ch, land).run();
  } catch { /* le statistiche non devono mai rompere l'acquisto */ }
}

/**
 * Risultati del test A/B: solo visite dagli annunci Meta, dal primo arrivo sulla pagina B in poi
 * (così la pagina A non conta i giorni in cui B non esisteva).
 */
export async function abStats(db: D1Database) {
  await ensureVisits(db);
  const start = (await db.prepare("SELECT MIN(ts) AS t FROM page_events WHERE page = ? AND src = 'meta' AND ev = 'view'").bind(AB_PAGES.b).first<{ t: string | null }>())?.t ?? null;
  if (!start) return { start: null, variants: [] as any[], steps: [] as any[] };
  const variants = [];
  for (const [v, page] of Object.entries(AB_PAGES)) {
    const r = await db.prepare(`SELECT
        COUNT(DISTINCT CASE WHEN ev='view' THEN vid END) AS visits,
        COUNT(DISTINCT CASE WHEN ev='click' AND val <> 'open_envelope' THEN vid END) AS engaged,
        COUNT(DISTINCT CASE WHEN ev='click' AND val = 'pay_button' THEN vid END) AS pay_clicks,
        COUNT(DISTINCT CASE WHEN ev='checkout' THEN vid END) AS checkout,
        CAST(AVG(CASE WHEN ev='leave' THEN CAST(val AS INTEGER) END) AS INTEGER) AS avg_sec
      FROM page_events WHERE page = ? AND src = 'meta' AND ts >= ?`).bind(page, start).first<any>();
    const p = await db.prepare(`SELECT COUNT(*) AS n, COALESCE(SUM(g.value_cents), 0) AS cents FROM gift_ab a JOIN gift_codes g ON g.id = a.gift_id
      WHERE a.variant = ? AND a.src = 'meta' AND a.ts >= ? AND g.paid_at IS NOT NULL`).bind(v, start).first<any>();
    variants.push({ variant: v, ...r, purchases: p?.n ?? 0, revenue: (p?.cents ?? 0) / 100 });
  }
  // percorso nella pagina guidata: quanti arrivano a ogni passo
  const steps = (await db.prepare(`SELECT val, COUNT(DISTINCT vid) AS n FROM page_events WHERE page = ? AND src = 'meta' AND ts >= ? AND ev = 'click' AND (val LIKE 'step:%' OR val = 'open_envelope') GROUP BY val`).bind(AB_PAGES.b, start).all()).results;
  return { start, variants, steps };
}
