import type { APIRoute } from 'astro';
import { availability, expireHolds, getExperience, getTiers, holdSeats, listExperiences, maltaNow, DATE_RE, TIME_RE } from '../../../lib/booking';
import { refund } from '../../../lib/stripe';
import { json, envOf, adminEmail } from '../../../lib/http';
import { runMailJobs, sendOnce, type MailEnv } from '../../../lib/mail';
export const prerender = false;

// GET /api/admin?date=YYYY-MM-DD → tutto quello che serve al backoffice per quel giorno
export const GET: APIRoute = async ({ request, url, locals }) => {
  const env = envOf(locals);
  if (!adminEmail(request, env)) return json({ error: 'unauthorized' }, 401);
  await expireHolds(env.DB);
  const date = DATE_RE.test(url.searchParams.get('date') ?? '') ? url.searchParams.get('date')! : maltaNow().date;
  const experiences = await Promise.all((await listExperiences(env.DB)).map(async (e) => ({ ...e, tiers: await getTiers(env.DB, e.id, true) })));
  const days = [];
  for (const e of experiences) days.push({ exp: e.id, ...(await availability(env.DB, e, date)), overrides: (await env.DB.prepare('SELECT time, closed, blocked, note FROM slot_overrides WHERE experience_id = ? AND date = ?').bind(e.id, date).all()).results });
  const bookings = (await env.DB.prepare("SELECT id, experience_id, date, time, people, name, email, phone, lang, status, source, amount_cents, arrived, note, created_at, tier, (SELECT group_concat(kind || ':' || status) FROM email_log l WHERE l.booking_id = bookings.id) AS mails FROM bookings WHERE date = ? AND status IN ('hold','paid') ORDER BY time, created_at").bind(date).all()).results;
  const hours = (await env.DB.prepare('SELECT * FROM hours ORDER BY dow').all()).results;
  const closures = (await env.DB.prepare('SELECT * FROM closures WHERE date >= ? ORDER BY date').bind(maltaNow().date).all()).results;
  return json({ date, today: maltaNow().date, experiences, days, bookings, hours, closures });
};

// POST /api/admin { action, ... }
export const POST: APIRoute = async ({ request, locals }) => {
  const env = envOf(locals);
  const who = adminEmail(request, env);
  if (!who) return json({ error: 'unauthorized' }, 401);
  const a: any = await request.json().catch(() => ({}));
  const db = env.DB;
  const ok = () => json({ ok: true });
  const bad = (e = 'bad_request') => json({ error: e }, 400);
  const expId = (v: unknown) => (typeof v === 'string' && /^[a-z-]{2,40}$/.test(v) ? v : null);

  switch (a.action) {
    case 'set_bookings_open': { // interruttore generale "prenotazioni aperte/chiuse"
      const id = expId(a.exp); if (!id) return bad();
      await db.prepare('UPDATE experiences SET bookings_open = ? WHERE id = ?').bind(a.open ? 1 : 0, id).run(); return ok();
    }
    case 'set_capacity': {
      const id = expId(a.exp); const c = Number(a.capacity); if (!id || !Number.isInteger(c) || c < 0 || c > 200) return bad();
      await db.prepare('UPDATE experiences SET capacity = ? WHERE id = ?').bind(c, id).run(); return ok();
    }
    case 'set_slots': { // orari dei turni e giorni della settimana
      const id = expId(a.exp);
      const slots = Array.isArray(a.slots) ? a.slots.filter((t: string) => TIME_RE.test(t)).sort() : null;
      const days = Array.isArray(a.days) ? [...new Set(a.days.map(Number).filter((d: number) => d >= 0 && d <= 6))].sort() : null;
      if (!id || !slots?.length || !days) return bad();
      await db.prepare('UPDATE experiences SET slots = ?, days = ? WHERE id = ?').bind(JSON.stringify(slots), JSON.stringify(days), id).run(); return ok();
    }
    case 'add_closure': { // giorno di chiusura (tutto il locale con exp='*')
      const exp = a.exp === '*' ? '*' : expId(a.exp); if (!exp || !DATE_RE.test(a.date)) return bad();
      const to = DATE_RE.test(a.to ?? '') ? a.to : a.date;
      const stmts = [];
      for (let d = new Date(a.date + 'T12:00:00Z'); d <= new Date(to + 'T12:00:00Z') && stmts.length < 90; d.setUTCDate(d.getUTCDate() + 1))
        stmts.push(db.prepare('INSERT OR REPLACE INTO closures (date, experience_id, reason) VALUES (?, ?, ?)').bind(d.toISOString().slice(0, 10), exp, String(a.reason ?? '').slice(0, 80)));
      await db.batch(stmts); return ok();
    }
    case 'remove_closure': {
      if (!DATE_RE.test(a.date)) return bad();
      await db.prepare('DELETE FROM closures WHERE date = ? AND experience_id = ?').bind(a.date, a.exp === '*' ? '*' : expId(a.exp)).run(); return ok();
    }
    case 'set_hours': { // [{dow, opens, closes, closed}]
      if (!Array.isArray(a.hours)) return bad();
      const stmts = a.hours.filter((h: any) => h.dow >= 0 && h.dow <= 6).map((h: any) => db.prepare('INSERT OR REPLACE INTO hours (dow, opens, closes, closed) VALUES (?, ?, ?, ?)').bind(h.dow, h.closed ? null : (TIME_RE.test(h.opens) ? h.opens : null), h.closed ? null : (TIME_RE.test(h.closes) ? h.closes : null), h.closed ? 1 : 0));
      await db.batch(stmts); return ok();
    }
    case 'set_slot': { // chiudi un turno (pieno) o blocca posti a mano (GetYourGuide)
      const id = expId(a.exp); if (!id || !DATE_RE.test(a.date) || !TIME_RE.test(a.time)) return bad();
      const blocked = Math.max(0, Math.min(200, Number(a.blocked) || 0));
      await db.prepare('INSERT INTO slot_overrides (experience_id, date, time, closed, blocked, note) VALUES (?1, ?2, ?3, ?4, ?5, ?6) ON CONFLICT (experience_id, date, time) DO UPDATE SET closed = ?4, blocked = ?5, note = ?6')
        .bind(id, a.date, a.time, a.closed ? 1 : 0, blocked, String(a.note ?? '').slice(0, 120)).run(); return ok();
    }
    case 'add_manual_booking': { // prenotazione presa al telefono o in sala: conta sui posti
      const exp = await getExperience(db, expId(a.exp) ?? ''); const people = Number(a.people);
      if (!exp || !DATE_RE.test(a.date) || !TIME_RE.test(a.time) || !Number.isInteger(people) || people < 1 || !a.name) return bad();
      const tiers = await getTiers(db, exp.id); const tier = tiers.find((t) => t.id === a.tier) ?? tiers[0];
      const r = await holdSeats(db, exp, { date: a.date, time: a.time, people, name: String(a.name).slice(0, 80), email: String(a.email ?? '').slice(0, 120), phone: a.phone, lang: 'en', newsletter: false, source: 'manual', status: 'paid', note: a.note, tier: tier?.id, unitCents: tier?.price_cents }, 0);
      if (!r) return json({ error: 'not_enough_seats' }, 409);
      if (a.email && a.sendConfirmation !== false) { const row = await db.prepare('SELECT * FROM bookings WHERE id = ?').bind(r.id).first<any>(); await sendOnce(env as MailEnv, 'confirmation', row); }
      return json({ ok: true, id: r.id });
    }
    case 'set_tier': { // prezzo e attivo/disattivo di un percorso (Maltese / Italiano / Premium)
      const id = expId(a.exp); const price = Math.round(Number(a.price) * 100);
      if (!id || typeof a.tier !== 'string' || !Number.isFinite(price) || price < 0 || price > 100000) return bad();
      await db.prepare('UPDATE tiers SET price_cents = ?, active = ? WHERE experience_id = ? AND id = ?').bind(price, a.active === false ? 0 : 1, id, a.tier).run(); return ok();
    }
    case 'run_mail_jobs': return json({ ok: true, ...(await runMailJobs(env as MailEnv)) }); // stesso lavoro del cron, a mano
    case 'set_arrived': {
      await db.prepare('UPDATE bookings SET arrived = ? WHERE id = ?').bind(a.arrived ? 1 : a.noShow ? -1 : 0, String(a.id)).run(); return ok();
    }
    case 'cancel_booking': { // annulla e, se pagata online e richiesto, rimborsa
      const b = await db.prepare('SELECT * FROM bookings WHERE id = ?').bind(String(a.id)).first<any>(); if (!b) return bad('not_found');
      if (a.refund && b.stripe_payment_intent && env.STRIPE_SECRET_KEY) { try { await refund(env, b.stripe_payment_intent); } catch { return json({ error: 'refund_failed' }, 502); } }
      await db.prepare("UPDATE bookings SET status = 'cancelled', note = COALESCE(note,'') || ? WHERE id = ?").bind(` [annullata da ${who}]`, b.id).run(); return ok();
    }
    default: return bad('unknown_action');
  }
};
