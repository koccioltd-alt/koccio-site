// Strutture partner: tracciano le prenotazioni del wine tasting che arrivano dai loro ospiti.
// L'ospite paga il prezzo pieno (nessuno sconto); la struttura matura pct% di quanto ha pagato l'ospite.
// - kocciovalletta.com/p/CODICE salva il codice in un cookie per 30 giorni e apre la pagina del wine tasting
// - a ogni prenotazione pagata la struttura riceve un'email (nome dell'ospite, percorso, persone, commissione)
// - il 1° del mese, dalle 09:00 di Malta, riceve il riepilogo del mese prima; per il cash out risponde all'email
import { maltaNow } from './booking';
import { box, deliver, esc, eur, fmtDate, layout, p, site, TIERS, type MailEnv } from './mail';

export interface Partner { code: string; name: string; email: string; contact: string | null; pct: number; active: number; note: string | null; created_at: string }
type Row = { id: string; date: string; time: string; people: number; name: string; tier: string | null; amount_cents: number; refunded_cents: number; status: string; partner: string | null; partner_pct: number | null };

export const PARTNER_COOKIE = 'koccio_partner';
export const PARTNER_DAYS = 30;
export const normPartner = (raw: unknown) => {
  if (typeof raw !== 'string') return null;
  const c = raw.toUpperCase().replace(/[^A-Z0-9]/g, '');
  return c.length >= 3 && c.length <= 24 ? c : null;
};

export async function getPartner(db: D1Database, raw: unknown, onlyActive = true) {
  const code = normPartner(raw);
  if (!code) return null;
  return db.prepare(`SELECT * FROM partners WHERE code = ?${onlyActive ? ' AND active = 1' : ''}`).bind(code).first<Partner>();
}

/** Codice partner dal cookie messo da /p/CODICE */
export function partnerFromCookie(request: Request) {
  const m = (request.headers.get('cookie') ?? '').match(new RegExp(`(?:^|;\\s*)${PARTNER_COOKIE}=([A-Za-z0-9]+)`));
  return m ? normPartner(m[1]) : null;
}

/** Commissione di una prenotazione: pct% del pagato, meno eventuali rimborsi. Le annullate non contano. */
export const commission = (b: Pick<Row, 'amount_cents' | 'refunded_cents' | 'partner_pct' | 'status'>) =>
  b.status === 'paid' ? Math.round((Math.max(0, b.amount_cents - (b.refunded_cents ?? 0)) * (b.partner_pct ?? 0)) / 100) : 0;

const tierEn = (t: string | null) => (t ? TIERS[t]?.en ?? t : 'Wine tasting');
const monthName = (ym: string) => new Intl.DateTimeFormat('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(ym + '-15T12:00:00Z'));
export const prevMonth = (ym: string) => { const [y, m] = ym.split('-').map(Number); return m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, '0')}`; };
const nextMonth = (ym: string) => { const [y, m] = ym.split('-').map(Number); return m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, '0')}`; };

/** Avviso alla struttura per una prenotazione pagata con il suo codice (una volta sola, anche se Stripe ripete l'evento). */
export async function notifyPartnerBooking(env: MailEnv, b: Row) {
  if (!b.partner || b.status !== 'paid') return 'no_partner';
  const partner = await getPartner(env.DB, b.partner, false);
  if (!partner?.email) return 'no_partner';
  return deliver(env, b.id, 'partner_new', partner.email, () => {
    const c = commission(b);
    const when = `${fmtDate(b.date, 'en')}, ${b.time}`;
    const html = layout('A guest of yours just booked.',
      p(`Good news, ${esc(partner.name)}: a guest booked the wine tasting with your code <b>${esc(partner.code)}</b>.`) +
      box([['Guest', esc(b.name)], ['Tasting', esc(tierEn(b.tier))], ['When', esc(when)], ['Guests', String(b.people)], ['Paid', eur(b.amount_cents)], [`Your ${b.partner_pct ?? partner.pct}%`, eur(c)]]) +
      p('The amount is added to your credit once the tasting has taken place. At the start of every month we send you a statement with everything you earned; to cash it out, just reply to that email.') +
      p('Thank you for sending your guests to us.'));
    return { subject: `New booking with your code: ${b.name}, ${b.date} ${b.time}`, html, text: htmlText(html) };
  });
}

const htmlText = (html: string) => html.replace(/<br\s*\/?>/g, '\n').replace(/<\/(p|h1|tr)>/g, '\n').replace(/<\/td>/g, '  ').replace(/<[^>]+>/g, '').replace(/&amp;/g, '&').replace(/&#39;/g, "'").replace(/&quot;/g, '"').replace(/\n{3,}/g, '\n\n').trim();

/** Situazione di una struttura: prenotazioni del mese (degustazioni fatte in quel mese), totale maturato, pagato, saldo. */
export async function statement(db: D1Database, code: string, ym: string, now = new Date()) {
  const today = maltaNow(now).date;
  const rows = (await db.prepare(`SELECT id, date, time, people, name, tier, amount_cents, refunded_cents, status, partner, partner_pct FROM bookings
      WHERE partner = ? AND status = 'paid' AND date >= ? AND date < ? ORDER BY date, time`).bind(code, ym + '-01', nextMonth(ym) + '-01').all<Row>()).results
    .filter((r) => r.date < today);
  const month = rows.reduce((a, r) => a + commission(r), 0);
  const all = (await db.prepare(`SELECT amount_cents, refunded_cents, status, partner_pct FROM bookings WHERE partner = ? AND status = 'paid' AND date < ?`).bind(code, today).all<Row>()).results;
  const earned = all.reduce((a, r) => a + commission(r), 0);
  const paid = (await db.prepare('SELECT COALESCE(SUM(amount_cents),0) AS s FROM partner_payouts WHERE code = ?').bind(code).first<{ s: number }>())?.s ?? 0;
  const upcoming = (await db.prepare(`SELECT COUNT(*) AS n, COALESCE(SUM(amount_cents - refunded_cents),0) AS s, MAX(partner_pct) AS pct FROM bookings WHERE partner = ? AND status = 'paid' AND date >= ?`).bind(code, today).first<{ n: number; s: number; pct: number }>());
  return { ym, rows, month, earned, paid, balance: earned - paid, upcoming: { count: upcoming?.n ?? 0, cents: Math.round(((upcoming?.s ?? 0) * (upcoming?.pct ?? 0)) / 100) } };
}

export function renderStatement(env: MailEnv, partner: Partner, st: Awaited<ReturnType<typeof statement>>) {
  const name = monthName(st.ym);
  const list = st.rows.length
    ? `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:8px 0 6px;border-top:1px solid #2A2760;font-size:14px">${st.rows.map((r) => `<tr><td style="padding:10px 6px 10px 0;border-bottom:1px solid #2A2760;color:#B9B6E0;white-space:nowrap">${esc(r.date.slice(8))}/${esc(r.date.slice(5, 7))}</td><td style="padding:10px 6px;border-bottom:1px solid #2A2760;color:#F3EFE6">${esc(r.name)}<br><span style="color:#8F8BB8">${esc(tierEn(r.tier))} · ${r.people} ${r.people === 1 ? 'guest' : 'guests'} · paid ${eur(r.amount_cents - (r.refunded_cents ?? 0))}</span></td><td style="padding:10px 0 10px 6px;border-bottom:1px solid #2A2760;color:#F3EFE6;text-align:right;white-space:nowrap">${eur(commission(r))}</td></tr>`).join('')}</table>`
    : p(`No tastings with your code took place in ${name}.`);
  const html = layout(`Your statement for ${name}.`,
    p(`Hi ${esc(partner.contact ? partner.contact.split(/\s+/)[0] : partner.name)}, here is what your guests booked with your code <b>${esc(partner.code)}</b>. Only tastings that took place in ${name} are counted; cancelled bookings are not.`) +
    list +
    box([[`Earned in ${name.split(' ')[0]}`, eur(st.month)], ['Paid to you so far', eur(st.paid)], ['Available to cash out', `<b>${eur(st.balance)}</b>`]].concat(st.upcoming.count ? [['Coming up', `${st.upcoming.count} booking${st.upcoming.count === 1 ? '' : 's'} · about ${eur(st.upcoming.cents)}`] as [string, string]] : [])) +
    p(st.balance > 0 ? '<b>Want to cash it out?</b> Just reply to this email. We will get back to you and agree together on the easiest way to pay you.' : 'Nothing to cash out yet: your credit grows with every tasting your guests book.') +
    p(`Your guests' link: <a href="${site(env)}/p/${esc(partner.code)}" style="color:#B9B6E0">${site(env).replace(/^https?:\/\//, '')}/p/${esc(partner.code)}</a>`));
  return { subject: `Koccio · your ${name} statement: ${eur(st.balance)} available`, html, text: htmlText(html) };
}

/** Cron: il 1° del mese, dalle 09:00 di Malta, riepilogo del mese prima a ogni struttura attiva con qualcosa da dire. */
export async function runPartnerJobs(env: MailEnv, now = new Date()) {
  const m = maltaNow(now);
  if (m.date.slice(8) !== '01' || m.time < '09:00') return { statements: 0 };
  const ym = prevMonth(m.date.slice(0, 7));
  const { results } = await env.DB.prepare('SELECT * FROM partners WHERE active = 1').all<Partner>();
  let n = 0;
  for (const partner of results) {
    const st = await statement(env.DB, partner.code, ym, now);
    if (!st.rows.length && st.balance <= 0) continue;
    if ((await deliver(env, `stmt-${partner.code}-${ym}`, 'partner_statement', partner.email, () => renderStatement(env, partner, st))) !== 'already') n++;
  }
  return { statements: n };
}
