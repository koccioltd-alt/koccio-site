import type { APIRoute } from 'astro';
import { availability, expireHolds, getExperience, getTiers, holdSeats, listExperiences, maltaNow, DATE_RE, TIME_RE } from '../../../lib/booking';
import { refund } from '../../../lib/stripe';
import { json, envOf, adminEmail, adminKeyHint } from '../../../lib/http';
import { runMailJobs, sendOnce, sendTestEmail, type MailEnv } from '../../../lib/mail';
import { addMonths, genCode, giftMonths, newToken, restoreGift, type Gift, type GiftEnv } from '../../../lib/gift';
import { runGiftJobs, sendGiftMails } from '../../../lib/giftmail';
import { abStats, visitStats } from '../../../lib/visits';
import { normPartner, renderStatement, statement, prevMonth, type Partner } from '../../../lib/partners';
import { deliver } from '../../../lib/mail';
export const prerender = false;

// GET /api/admin?date=YYYY-MM-DD → tutto quello che serve al backoffice per quel giorno
export const GET: APIRoute = async ({ request, url, locals }) => {
  const env = envOf(locals);
  if (!adminEmail(request, env)) return json({ error: 'unauthorized', hint: adminKeyHint(request, env) }, 401);
  await expireHolds(env.DB);
  const date = DATE_RE.test(url.searchParams.get('date') ?? '') ? url.searchParams.get('date')! : maltaNow().date;
  const experiences = await Promise.all((await listExperiences(env.DB)).map(async (e) => ({ ...e, tiers: await getTiers(env.DB, e.id, true) })));
  const days = [];
  for (const e of experiences) days.push({ exp: e.id, ...(await availability(env.DB, e, date)), overrides: (await env.DB.prepare('SELECT time, closed, blocked, note FROM slot_overrides WHERE experience_id = ? AND date = ?').bind(e.id, date).all()).results });
  const bookings = (await env.DB.prepare("SELECT id, experience_id, date, time, people, name, email, phone, lang, status, source, amount_cents, arrived, note, created_at, tier, gift_id, partner, (SELECT gc.code FROM gift_codes gc WHERE gc.id = bookings.gift_id) AS gift_code, (SELECT group_concat(kind || ':' || status) FROM email_log l WHERE l.booking_id = bookings.id) AS mails FROM bookings WHERE date = ? AND status IN ('hold','paid') ORDER BY time, created_at").bind(date).all()).results;
  const hours = (await env.DB.prepare('SELECT * FROM hours ORDER BY dow').all()).results;
  const closures = (await env.DB.prepare('SELECT * FROM closures WHERE date >= ? ORDER BY date').bind(maltaNow().date).all()).results;
  // Regali: tutto tranne i non pagati. Lo stato 'expired' è calcolato (attivo ma oltre la scadenza).
  const gifts = (await env.DB.prepare(`SELECT g.id, g.token, g.code, g.tier, g.people, g.value_cents, g.source, g.status, g.lang, g.buyer_name, g.buyer_email, g.recipient_name, g.recipient_email, g.delivery, g.send_at, g.sent_at, g.redeemed_at, g.expires_at, g.paid_at, g.created_at, g.note,
      (SELECT b.date || ' ' || b.time FROM bookings b WHERE b.id = g.redeemed_booking_id) AS used_for,
      (SELECT group_concat(kind || ':' || status) FROM email_log l WHERE l.booking_id = g.id) AS mails
    FROM gift_codes g WHERE g.status <> 'pending' ORDER BY g.created_at DESC LIMIT 300`).all()).results;
  const visits = await visitStats(env.DB, 'gift', 7).catch(() => null);
  const ab = await abStats(env.DB).catch(() => null);
  // Strutture partner: saldo, maturato nel mese in corso e nel mese prima, prenotazioni future
  const ym = maltaNow().date.slice(0, 7);
  const plist = (await env.DB.prepare('SELECT * FROM partners ORDER BY active DESC, created_at').all<Partner>().catch(() => ({ results: [] as Partner[] }))).results;
  const partners = [];
  for (const pt of plist) {
    const cur = await statement(env.DB, pt.code, ym), prev = await statement(env.DB, pt.code, prevMonth(ym));
    const clicks = (await env.DB.prepare("SELECT COUNT(*) AS n FROM page_events WHERE page = 'partner' AND val = ?").bind(pt.code).first<{ n: number }>().catch(() => null))?.n ?? 0;
    const recent = (await env.DB.prepare("SELECT id, date, time, people, name, tier, amount_cents, refunded_cents, status, partner_pct FROM bookings WHERE partner = ? AND status IN ('paid','cancelled') ORDER BY date DESC, time DESC LIMIT 30").bind(pt.code).all()).results;
    const payouts = (await env.DB.prepare('SELECT * FROM partner_payouts WHERE code = ? ORDER BY paid_at DESC').bind(pt.code).all()).results;
    partners.push({ ...pt, clicks, balance: cur.balance, earned: cur.earned, paid: cur.paid, month: cur.month, prevMonth: prev.month, upcoming: cur.upcoming, recent, payouts });
  }
  return json({ partners, date, today: maltaNow().date, experiences, days, bookings, hours, closures, gifts, giftMonths: giftMonths(env as GiftEnv), visits, ab, now: new Date().toISOString() });
};

// POST /api/admin { action, ... }
export const POST: APIRoute = async ({ request, locals }) => {
  const env = envOf(locals);
  const who = adminEmail(request, env);
  if (!who) return json({ error: 'unauthorized', hint: adminKeyHint(request, env) }, 401);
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
    case 'send_test_email': { // prova d'invio: va all'indirizzo indicato o al primo di ADMIN_EMAILS
      const to = typeof a.to === 'string' && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(a.to.trim()) ? a.to.trim() : (env.ADMIN_EMAILS ?? '').split(',')[0]?.trim();
      if (!to) return bad('no_address');
      return json({ ok: true, to, ...(await sendTestEmail(env as MailEnv, to)) });
    }
    case 'run_mail_jobs': return json({ ok: true, ...(await runMailJobs(env as MailEnv)), ...(await runGiftJobs(env as MailEnv)) }); // stesso lavoro del cron, a mano
    case 'set_arrived': {
      await db.prepare('UPDATE bookings SET arrived = ? WHERE id = ?').bind(a.arrived ? 1 : a.noShow ? -1 : 0, String(a.id)).run(); return ok();
    }
    case 'cancel_booking': { // annulla e, se pagata online e richiesto, rimborsa
      const b = await db.prepare('SELECT * FROM bookings WHERE id = ?').bind(String(a.id)).first<any>(); if (!b) return bad('not_found');
      if (a.refund && b.gift_id) await restoreGift(db, b.gift_id, b.id); // prenotazione con regalo: "rimborso" = il codice torna valido
      if (a.refund && b.stripe_payment_intent && env.STRIPE_SECRET_KEY) { try { await refund(env, b.stripe_payment_intent); } catch { return json({ error: 'refund_failed' }, 502); } }
      await db.prepare("UPDATE bookings SET status = 'cancelled', note = COALESCE(note,'') || ? WHERE id = ?").bind(` [annullata da ${who}]`, b.id).run(); return ok();
    }
    case 'partner_save': { // aggiunge o modifica una struttura partner (codice = link kocciovalletta.com/p/CODICE)
      const code = normPartner(a.code); const name = typeof a.name === 'string' ? a.name.trim().slice(0, 80) : '';
      const email = typeof a.email === 'string' ? a.email.trim().slice(0, 120) : ''; const pct = Number(a.pct ?? 10);
      if (!code || !name || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || !Number.isInteger(pct) || pct < 0 || pct > 50) return bad();
      await db.prepare(`INSERT INTO partners (code, name, email, contact, pct, active, note, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(code) DO UPDATE SET name = excluded.name, email = excluded.email, contact = excluded.contact, pct = excluded.pct, active = excluded.active, note = excluded.note`)
        .bind(code, name, email, typeof a.contact === 'string' ? a.contact.trim().slice(0, 80) || null : null, pct, a.active === false ? 0 : 1, typeof a.note === 'string' ? a.note.trim().slice(0, 200) || null : null, new Date().toISOString()).run();
      return json({ ok: true, code });
    }
    case 'partner_payout': { // cash out concordato con la struttura: scala dal saldo
      const code = normPartner(a.code); const cents = Math.round(Number(a.amount) * 100);
      if (!code || !Number.isFinite(cents) || cents <= 0 || cents > 1000000) return bad();
      if (!(await db.prepare('SELECT 1 FROM partners WHERE code = ?').bind(code).first())) return bad('unknown_partner');
      await db.prepare('INSERT INTO partner_payouts (id, code, amount_cents, paid_at, note) VALUES (?, ?, ?, ?, ?)').bind(crypto.randomUUID(), code, cents, new Date().toISOString(), typeof a.note === 'string' ? a.note.trim().slice(0, 120) || null : null).run();
      return ok();
    }
    case 'partner_payout_delete': {
      await db.prepare('DELETE FROM partner_payouts WHERE id = ?').bind(String(a.id ?? '')).run(); return ok();
    }
    case 'partner_statement_test': { // anteprima del riepilogo mensile: arriva a noi, non alla struttura
      const code = normPartner(a.code); const pt = code ? await db.prepare('SELECT * FROM partners WHERE code = ?').bind(code).first<Partner>() : null;
      if (!pt) return bad('unknown_partner');
      const ym = /^\d{4}-\d{2}$/.test(a.month ?? '') ? a.month : prevMonth(maltaNow().date.slice(0, 7));
      const to = (typeof a.to === 'string' && a.to.includes('@') ? a.to : (env as any).ADMIN_EMAILS?.split(',')[0] || 'koccioltd@gmail.com').trim();
      const st = await statement(db, pt.code, ym);
      const r = await deliver(env as MailEnv, `test-${pt.code}-${ym}-${Date.now()}`, 'partner_statement_test', to, () => { const m = renderStatement(env as MailEnv, pt, st); return { ...m, subject: '[PREVIEW] ' + m.subject }; });
      return json({ ok: true, status: r, to });
    }
    case 'gift_batch': { // card fisiche: N codici senza acquisto online, da attivare alla consegna
      const n = Number(a.count), people = Number(a.people);
      const tier = (await getTiers(db, 'wine-tasting', true)).find((t) => t.id === a.tier);
      if (!tier || !Number.isInteger(n) || n < 1 || n > 50 || (people !== 1 && people !== 2)) return bad();
      const now = new Date().toISOString(); const made: string[] = [];
      for (let i = 0; i < n; i++) {
        for (let k = 0; k < 4; k++) { // collisione sul codice: si riprova
          const code = genCode();
          try {
            await db.prepare("INSERT INTO gift_codes (id, token, code, tier, people, value_cents, source, status, lang, created_at, note) VALUES (?, ?, ?, ?, ?, 0, 'batch', 'inactive', ?, ?, ?)")
              .bind(crypto.randomUUID(), newToken(), code, tier.id, people, a.lang === 'it' ? 'it' : 'en', now, String(a.note ?? '').slice(0, 120) || null).run();
            made.push(code); break;
          } catch (e) { if (k === 3) throw e; }
        }
      }
      return json({ ok: true, codes: made });
    }
    case 'gift_activate': { // la card fisica è stata consegnata: da qui partono i mesi di validità
      const now = new Date();
      const r = await db.prepare("UPDATE gift_codes SET status = 'active', paid_at = ?, expires_at = ?, note = COALESCE(?, note) WHERE id = ? AND status = 'inactive'")
        .bind(now.toISOString(), addMonths(now, giftMonths(env as GiftEnv)).toISOString(), a.note ? String(a.note).slice(0, 120) : null, String(a.id)).run();
      return r.meta.changes === 1 ? ok() : bad('not_inactive');
    }
    case 'gift_extend': { // proroga la scadenza di N mesi (anche di un regalo già scaduto)
      const months = Number(a.months); if (!Number.isInteger(months) || months < 1 || months > 24) return bad();
      const g = await db.prepare('SELECT * FROM gift_codes WHERE id = ?').bind(String(a.id)).first<Gift>();
      if (!g || g.status !== 'active' || !g.expires_at) return bad('not_active');
      const base = new Date(Math.max(Date.parse(g.expires_at), Date.now()));
      await db.prepare('UPDATE gift_codes SET expires_at = ? WHERE id = ?').bind(addMonths(base, months).toISOString(), g.id).run(); return ok();
    }
    case 'gift_void': { // annulla un regalo non usato e, se richiesto, rimborsa chi l'ha comprato
      const g = await db.prepare('SELECT * FROM gift_codes WHERE id = ?').bind(String(a.id)).first<Gift>();
      if (!g) return bad('not_found');
      if (g.status === 'redeemed') return bad('already_used');
      // Prima si annulla (così nessuno lo usa nel frattempo), poi si rimborsa
      const upd = await db.prepare("UPDATE gift_codes SET status = 'void', note = COALESCE(note,'') || ? WHERE id = ? AND status IN ('active','inactive')").bind(` [annullato da ${who}${a.refund ? ', rimborsato' : ''}]`, g.id).run();
      if (upd.meta.changes !== 1) return bad('not_voidable');
      if (a.refund && g.stripe_payment_intent && env.STRIPE_SECRET_KEY) {
        try { await refund(env, g.stripe_payment_intent); }
        catch { await db.prepare("UPDATE gift_codes SET note = COALESCE(note,'') || ' [RIMBORSO NON RIUSCITO: farlo da Stripe]' WHERE id = ?").bind(g.id).run(); return json({ error: 'refund_failed' }, 502); }
      }
      return ok();
    }
    case 'gift_resend': { // rimanda le email del regalo (es. indirizzo del destinatario corretto)
      const g = await db.prepare('SELECT * FROM gift_codes WHERE id = ?').bind(String(a.id)).first<Gift>();
      if (!g || g.source !== 'purchase' || !['active', 'redeemed'].includes(g.status)) return bad('not_found');
      if (typeof a.recipientEmail === 'string' && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(a.recipientEmail)) { g.recipient_email = a.recipientEmail.slice(0, 120); g.delivery = 'email'; await db.prepare("UPDATE gift_codes SET recipient_email = ?, delivery = 'email' WHERE id = ?").bind(g.recipient_email, g.id).run(); }
      await db.prepare("DELETE FROM email_log WHERE booking_id = ? AND kind IN ('gift_recipient','gift_buyer')").bind(g.id).run();
      await db.prepare('UPDATE gift_codes SET sent_at = NULL, send_at = NULL WHERE id = ?').bind(g.id).run(); g.sent_at = null; g.send_at = null;
      await sendGiftMails(env as MailEnv, g);
      return json({ ok: true, configured: !!(env as MailEnv).RESEND_API_KEY });
    }
    default: return bad('unknown_action');
  }
};
