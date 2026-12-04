// Statistiche anonime delle pagine (senza cookie): raccolta in /api/ev, riepilogo nel backoffice.
import { maltaNow } from './booking';

const DDL = [
  'CREATE TABLE IF NOT EXISTS page_events (id INTEGER PRIMARY KEY AUTOINCREMENT, ts TEXT NOT NULL, day TEXT NOT NULL, page TEXT NOT NULL, vid TEXT NOT NULL, ev TEXT NOT NULL, val TEXT, src TEXT NOT NULL)',
  'CREATE INDEX IF NOT EXISTS page_events_day ON page_events (day, page)',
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
  return { page, vid, ev, val, src };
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
