// Email automatiche agli ospiti, inviate con Resend (API REST, gira nel Worker).
// Senza RESEND_API_KEY non parte nulla: l'invio viene registrato come "skipped" in email_log (utile in locale).
import { maltaNow, minutesUntil, type Env } from './booking';
import { promoHost } from './gift';

export interface MailEnv extends Env {
  RESEND_API_KEY?: string; MAIL_FROM?: string; MAIL_REPLY_TO?: string; GOOGLE_REVIEW_URL?: string; TRIPADVISOR_URL?: string; REFUND_HOURS?: string;
}
export type Kind = 'confirmation' | 'reminder' | 'review' | 'cancelled' | 'staff_cancelled' | 'staff_new';
type B = { id: string; experience_id: string; date: string; time: string; people: number; name: string; email: string; lang: string; amount_cents: number; tier?: string | null; manage_token?: string | null; refunded_cents?: number; source?: string; gift_id?: string | null };

export const TIERS: Record<string, { en: string; it: string }> = { maltese: { en: 'Local Maltese', it: 'Locale maltese' }, italian: { en: 'Italian', it: 'Italiano' }, premium: { en: 'Premium', it: 'Premium' } };
export const refundHours = (env: MailEnv) => Number(env.REFUND_HOURS ?? 48);
export const site = (env: MailEnv) => env.SITE_URL ?? 'http://localhost:8787';
export const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));
export const first = (n: string) => n.trim().split(/\s+/)[0];

export function manageUrl(env: MailEnv, b: B) {
  return `${site(env)}${b.lang === 'it' ? '/it/gestisci-prenotazione' : '/manage-booking'}?b=${b.id}&t=${b.manage_token}`;
}
export async function ensureToken(db: D1Database, b: B) {
  if (b.manage_token) return b.manage_token;
  const t = [...crypto.getRandomValues(new Uint8Array(18))].map((x) => x.toString(16).padStart(2, '0')).join('');
  await db.prepare('UPDATE bookings SET manage_token = COALESCE(manage_token, ?) WHERE id = ?').bind(t, b.id).run();
  const r = await db.prepare('SELECT manage_token FROM bookings WHERE id = ?').bind(b.id).first<{ manage_token: string }>();
  b.manage_token = r!.manage_token;
  return b.manage_token;
}

export function fmtDate(date: string, lang: string) {
  return new Intl.DateTimeFormat(lang === 'it' ? 'it-IT' : 'en-GB', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' }).format(new Date(date + 'T12:00:00Z'));
}
export const eur = (c: number) => '€' + (c / 100).toFixed(c % 100 ? 2 : 0);

export function layout(title: string, bodyHtml: string, cta?: { href: string; label: string }, foot = '') {
  return `<!doctype html><html><body style="margin:0;background:#0B0A1F;padding:32px 12px;font-family:Helvetica,Arial,sans-serif">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center">
<table role="presentation" width="100%" style="max-width:560px;background:#15133A;border-radius:22px;border:1px solid #2A2760" cellpadding="0" cellspacing="0"><tr><td style="padding:36px 32px;color:#D9D6EE;font-size:16px;line-height:1.6">
<p style="margin:0 0 20px;font-size:12px;letter-spacing:.16em;text-transform:uppercase;color:#B9B6E0">Koccio · Valletta</p>
<h1 style="margin:0 0 20px;font-family:Georgia,'Times New Roman',serif;font-weight:400;font-size:32px;line-height:1.1;color:#F3EFE6">${title}</h1>
${bodyHtml}
${cta ? `<p style="margin:28px 0 0"><a href="${cta.href}" style="display:inline-block;padding:16px 28px;border-radius:999px;background:#F3EFE6;color:#0B0A1F;text-decoration:none;font-size:13px;letter-spacing:.14em;text-transform:uppercase">${cta.label}</a></p>` : ''}
${foot}
<p style="margin:32px 0 0;font-size:13px;color:#8F8BB8">Koccio · 190 Triq Santa Luċija, Valletta · <a href="https://maps.app.goo.gl/cDVx3g9xGS5C3APM8" style="color:#B9B6E0">Maps</a></p>
</td></tr></table></td></tr></table></body></html>`;
}
export const p = (s: string) => `<p style="margin:0 0 14px">${s}</p>`;
export const box = (rows: [string, string][]) => `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:8px 0 6px;border-top:1px solid #2A2760">${rows.map(([k, v]) => `<tr><td style="padding:12px 0;border-bottom:1px solid #2A2760;font-size:12px;letter-spacing:.12em;text-transform:uppercase;color:#B9B6E0;width:38%">${k}</td><td style="padding:12px 0;border-bottom:1px solid #2A2760;color:#F3EFE6;font-family:Georgia,serif;font-size:18px">${v}</td></tr>`).join('')}</table>`;

/** Tutte le email partono in inglese, anche se si prenota dalla versione italiana (Giovanni, 3/12/2026). Metti 'it' per tornare alla lingua della prenotazione. */
export const MAIL_LANG: 'en' | 'it' = 'en';

export function render(env: MailEnv, kind: Kind, b0: B, extra: { refundable?: boolean } = {}): { subject: string; html: string; text: string } {
  const b: B = MAIL_LANG === 'en' ? { ...b0, lang: 'en' } : b0; // anche il link "Manage booking" punta alla pagina inglese
  const it = b.lang === 'it';
  const n = esc(first(b.name));
  const when = `${fmtDate(b.date, b.lang)}, ${b.time}`;
  const tierName = b.tier ? (TIERS[b.tier]?.[it ? 'it' : 'en'] ?? b.tier) : '';
  const rows: [string, string][] = it
    ? [['Esperienza', 'Degustazione di vini' + (tierName ? ` · ${tierName}` : '')], ['Quando', esc(when)], ['Persone', String(b.people)], ['Incluso', 'Starter, main e dolce a persona'], ['Totale', eur(b.amount_cents)]]
    : [['Experience', 'Wine tasting' + (tierName ? ` · ${tierName}` : '')], ['When', esc(when)], ['Guests', String(b.people)], ['Included', 'A starter, a main and a dessert each'], ['Total', eur(b.amount_cents)]];
  const gift = !!b.gift_id; // prenotazione coperta da un regalo: niente importi, e annullando in tempo il codice torna valido
  if (gift) rows[rows.length - 1] = it ? ['Totale', 'Coperto dal tuo regalo'] : ['Total', 'Covered by your gift'];
  const manage = b.manage_token ? manageUrl(env, b) : site(env);
  const rh = refundHours(env);
  const review = env.GOOGLE_REVIEW_URL ?? 'https://maps.app.goo.gl/cDVx3g9xGS5C3APM8';
  const trip = env.TRIPADVISOR_URL ?? 'https://www.tripadvisor.com/Restaurant_Review-g190328-d27503081-Reviews-Koccio_Valletta-Valletta_Island_of_Malta.html';
  let subject = '', html = '', text = '';
  if (kind === 'confirmation') {
    subject = it ? `Confermato: degustazione da Koccio, ${when}` : `Confirmed: wine tasting at Koccio, ${when}`;
    html = layout(it ? `Ci vediamo presto, ${n}.` : `See you soon, ${n}.`,
      p(gift ? (it ? 'La tua degustazione è confermata: è coperta dal tuo regalo.' : 'Your wine tasting is booked: it is covered by your gift.') : it ? 'La tua degustazione è confermata e pagata.' : 'Your wine tasting is booked and paid.') + box(rows) +
      p(gift ? (it ? `Allergie o intolleranze? Rispondi a questa email. Se cancelli fino a ${rh} ore prima il codice regalo torna valido e scegli un'altra data.` : `Allergies or intolerances? Just reply to this email. If you cancel up to ${rh} hours before, your gift code becomes valid again and you can pick another date.`) : it ? `Allergie o intolleranze? Rispondi a questa email. Puoi cancellare con rimborso pieno fino a ${rh} ore prima, oppure cedere il posto a un amico.` : `Allergies or intolerances? Just reply to this email. You can cancel for a full refund up to ${rh} hours before, or pass your seat to a friend.`) +
      p(it ? 'Santa Lucija è una strada a gradini: vieni a piedi e cerca la porta blu aperta.' : 'St Lucy Street is a stepped street: come on foot and look for the open blue door.'),
      { href: manage, label: it ? 'Gestisci la prenotazione' : 'Manage booking' });
  } else if (kind === 'reminder') {
    subject = it ? `Domani alle ${b.time}: la tua degustazione da Koccio` : `Tomorrow at ${b.time}: your wine tasting at Koccio`;
    html = layout(it ? `A domani, ${n}.` : `See you tomorrow, ${n}.`,
      p(it ? 'Ti aspettiamo per la degustazione.' : 'We are getting the glasses ready.') + box(rows) +
      p(gift ? (it ? 'Se non riesci più a venire, cancella dal link qui sotto: così liberiamo il posto per qualcun altro. Ormai siamo dentro le ' + rh + ' ore, quindi il codice regalo non torna valido, ma puoi sempre cedere il posto rispondendo a questa email con il nome di chi viene.' : `If you can no longer make it, please cancel below so we can give the seat to someone else. We are now inside the ${rh}-hour window, so the gift code does not come back, but you can pass your seat to a friend by replying with their name.`) : it ? 'Se non riesci più a venire, cancella dal link qui sotto: così liberiamo il posto per qualcun altro. Ormai siamo dentro le ' + rh + ' ore, quindi la cancellazione non prevede rimborso, ma puoi sempre cedere il posto rispondendo a questa email con il nome di chi viene.' : `If you can no longer make it, please cancel below so we can give the seat to someone else. We are now inside the ${rh}-hour window, so cancelling is not refundable, but you can pass your seat to a friend by replying with their name.`),
      { href: manage, label: it ? 'Non posso venire: cancella' : 'I can’t make it: cancel' });
  } else if (kind === 'review') {
    subject = it ? `Com'è andata, ${first(b.name)}?` : `How was it, ${first(b.name)}?`;
    html = layout(it ? `Grazie per ieri, ${n}.` : `Thank you for yesterday, ${n}.`,
      p(it ? 'Speriamo che la degustazione ti sia piaciuta. Siamo un locale piccolo e le recensioni ci aiutano più di qualsiasi pubblicità: due righe su Google per noi valgono tantissimo.' : 'We hope you enjoyed the tasting. We are a small place and reviews help us more than any advert: two lines on Google mean a lot to us.') +
      p(it ? `Preferisci Tripadvisor? <a href="${trip}" style="color:#B9B6E0">Lascia la recensione qui</a>. Qualcosa non è andato? Rispondi a questa email, la leggiamo noi.` : `Prefer Tripadvisor? <a href="${trip}" style="color:#B9B6E0">Leave your review here</a>. Something not right? Reply to this email, we read every one.`),
      { href: review, label: it ? 'Lascia una recensione' : 'Leave a review' });
  } else if (kind === 'cancelled') {
    subject = it ? 'Prenotazione cancellata · Koccio' : 'Booking cancelled · Koccio';
    const refunded = b.refunded_cents ?? 0;
    html = layout(it ? 'Prenotazione cancellata.' : 'Booking cancelled.',
      p(it ? `Abbiamo cancellato la tua degustazione di ${esc(when)}.` : `We have cancelled your wine tasting on ${esc(when)}.`) +
      p(gift ? (extra.refundable ? (it ? 'Il tuo codice regalo è di nuovo valido: puoi scegliere un\'altra data quando vuoi, entro la scadenza.' : 'Your gift code is valid again: pick another date whenever you like, before it expires.') : (it ? 'Il codice regalo non torna valido perché la cancellazione è arrivata a meno di ' + rh + ' ore dall\'inizio.' : `The gift code does not come back because the cancellation came less than ${rh} hours before the start.`)) : refunded ? (it ? `Ti rimborsiamo ${eur(refunded)} sulla carta usata: di solito arriva in 5–10 giorni lavorativi.` : `We are refunding ${eur(refunded)} to your card; it usually arrives within 5–10 business days.`) : (it ? 'Non è previsto rimborso perché la cancellazione è arrivata a meno di ' + rh + ' ore dall\'inizio.' : `No refund applies because the cancellation came less than ${rh} hours before the start.`)) +
      p(it ? 'Speriamo di vederti un\'altra volta.' : 'We hope to see you another time.'));
  } else if (kind === 'staff_new') {
    const hostCode = promoHost((b as any).note);
    subject = `${hostCode ? `HOTEL CODE · ${hostCode.host} · ` : ''}New booking: ${b.name}, ${b.date} ${b.time}, ${b.people} ${b.people === 1 ? 'guest' : 'guests'}${tierName ? ' · ' + tierName : ''}`;
    html = layout('New booking from the website', p(`${esc(b.name)} has booked and paid for the wine tasting.`) + box([['When', esc(when)], ['Tasting', tierName || '—'], ['Guests', String(b.people)], ['Total', gift ? 'Gift (prepaid or physical card)' : eur(b.amount_cents)], ...(hostCode ? [['Hotel code', `${esc(hostCode.code)} (${esc(hostCode.host)}), free trial`]] : []), ['Email', esc(b.email || '—')], ['Phone', esc((b as any).phone || '—')], ['Notes', esc((b as any).note || '—')]]) + p(`All bookings: <a href="${site(env)}/admin">${site(env)}/admin</a>`));
  } else {
    subject = `Online cancellation: ${b.name}, ${b.date} ${b.time}, ${b.people} ${b.people === 1 ? 'guest' : 'guests'}`;
    html = layout('Cancelled on the website', p(`${esc(b.name)} (${esc(b.email)}) cancelled their wine tasting online.`) + box([['When', esc(when)], ['Tasting', tierName || '—'], ['Guests', String(b.people)], ['Refund', gift ? (extra.refundable ? 'gift code valid again' : 'none (gift used up)') : (b.refunded_cents ?? 0) ? eur(b.refunded_cents!) : 'none']]) + p('The seat is already available again on the website.'));
  }
  text = htmlToText(html);
  return { subject, html, text };
}

export const htmlToText = (html: string) => html.replace(/<br\s*\/?>/g, '\n').replace(/<style[\s\S]*?<\/style>/g, '').replace(/<a [^>]*href="([^"]+)"[^>]*>([^<]*)<\/a>/g, '$2: $1').replace(/<\/(p|h1|tr)>/g, '\n').replace(/<[^>]+>/g, '').replace(/&amp;/g, '&').replace(/&#39;/g, "'").replace(/&quot;/g, '"').replace(/\n{3,}/g, '\n\n').trim();

/**
 * Invio vero e proprio, una volta sola per (riferimento, tipo): la riga in email_log fa da lucchetto.
 * waitForKey: senza RESEND_API_KEY non registra nulla, così l'email parte appena la chiave viene configurata (usato per i regali).
 */
export async function deliver(env: MailEnv, refId: string, kind: string, to: string, build: () => { subject: string; html: string; text: string } | Promise<{ subject: string; html: string; text: string }>, opts: { waitForKey?: boolean } = {}) {
  if (!to) return 'no_address';
  if (opts.waitForKey && !env.RESEND_API_KEY) return 'skipped';
  const now = new Date().toISOString();
  const claim = await env.DB.prepare("INSERT OR IGNORE INTO email_log (booking_id, kind, to_addr, status, created_at) VALUES (?, ?, ?, 'sending', ?)").bind(refId, kind, to, now).run();
  if (claim.meta.changes !== 1) return 'already';
  const m = await build();
  let status = 'skipped', error: string | null = null;
  if (env.RESEND_API_KEY) {
    try {
      const r = await fetch('https://api.resend.com/emails', {
        method: 'POST', headers: { Authorization: `Bearer ${env.RESEND_API_KEY.trim()}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ from: env.MAIL_FROM ?? 'Koccio <bookings@kocciovalletta.com>', to: [to], reply_to: env.MAIL_REPLY_TO ?? 'koccioltd@gmail.com', subject: m.subject, html: m.html, text: m.text }),
      });
      status = r.ok ? 'sent' : 'failed';
      if (!r.ok) error = (await r.text()).slice(0, 300);
    } catch (e: any) { status = 'failed'; error = String(e?.message ?? e).slice(0, 300); }
  }
  await env.DB.prepare('UPDATE email_log SET status = ?, error = ? WHERE booking_id = ? AND kind = ?').bind(status, error, refId, kind).run();
  // Un invio fallito resta 'failed' in email_log ed è visibile nel backoffice (niente tentativi a raffica)
  return status;
}

/** Invia una volta sola per (prenotazione, tipo). Restituisce lo stato finale. */
export async function sendOnce(env: MailEnv, kind: Kind, b: B, extra: { refundable?: boolean; to?: string } = {}) {
  return deliver(env, b.id, kind, extra.to ?? b.email, async () => {
    if (kind !== 'review' && kind !== 'staff_cancelled' && kind !== 'staff_new') await ensureToken(env.DB, b);
    return render(env, kind, b, extra);
  });
}

const addDays = (date: string, n: number) => new Date(Date.parse(date + 'T12:00:00Z') + n * 86400000).toISOString().slice(0, 10);

/**
 * Lavoro del cron (ogni 5 minuti):
 * - promemoria: prenotazioni pagate di domani, dalle 10:00 di Malta (salta chi ha prenotato nelle ultime 6 ore)
 * - recensione: prenotazioni di ieri, dalle 11:00 di Malta, esclusi i no-show (recupera fino a 2 giorni indietro)
 */
export async function runMailJobs(env: MailEnv, now = new Date()) {
  const m = maltaNow(now);
  const out = { reminders: 0, reviews: 0 };
  if (m.time >= '10:00') {
    const since = new Date(now.getTime() - 6 * 3600000).toISOString();
    const { results } = await env.DB.prepare(
      `SELECT * FROM bookings b WHERE status = 'paid' AND date = ? AND email <> '' AND created_at < ?
       AND NOT EXISTS (SELECT 1 FROM email_log l WHERE l.booking_id = b.id AND l.kind = 'reminder') LIMIT 50`).bind(addDays(m.date, 1), since).all<B>();
    for (const b of results) if ((await sendOnce(env, 'reminder', b)) !== 'already') out.reminders++;
  }
  if (m.time >= '11:00') {
    const { results } = await env.DB.prepare(
      `SELECT * FROM bookings b WHERE status = 'paid' AND arrived <> -1 AND date IN (?, ?) AND email <> ''
       AND NOT EXISTS (SELECT 1 FROM email_log l WHERE l.booking_id = b.id AND l.kind = 'review') LIMIT 50`).bind(addDays(m.date, -1), addDays(m.date, -2)).all<B>();
    for (const b of results) if ((await sendOnce(env, 'review', b)) !== 'already') out.reviews++;
  }
  return out;
}

/** Cancellazione chiesta dall'ospite dal link nell'email */
export function cancelTerms(env: MailEnv, b: B & { stripe_payment_intent?: string | null }, now = new Date()) {
  const mins = minutesUntil(b.date, b.time, now);
  return { started: mins <= 0, refundable: mins >= refundHours(env) * 60 && (!!b.gift_id || (!!b.stripe_payment_intent && b.amount_cents > 0)), refundHours: refundHours(env) };
}

/** Avvisa lo staff (primo indirizzo di ADMIN_EMAILS, o STAFF_EMAIL) di una nuova prenotazione pagata. */
export async function notifyStaffNew(env: MailEnv & { ADMIN_EMAILS?: string; STAFF_EMAIL?: string }, b: B) {
  const staff = (env.STAFF_EMAIL ?? (env.ADMIN_EMAILS ?? '').split(',')[0] ?? '').trim();
  if (staff) return sendOnce(env, 'staff_new', b, { to: staff });
  return 'no_address';
}

/** Email di prova dal backoffice: non scrive in email_log, restituisce l'esito di Resend. */
export async function sendTestEmail(env: MailEnv, to: string) {
  if (!env.RESEND_API_KEY) return { status: 'not_configured' as const };
  const from = env.MAIL_FROM ?? 'Koccio <bookings@kocciovalletta.com>';
  const html = layout('Test email', p('If you are reading this, the Koccio website can send email: confirmations, reminders, review requests and staff alerts will go out from here.') + p(`Sender: ${esc(from)}`));
  try {
    const r = await fetch('https://api.resend.com/emails', {
      method: 'POST', headers: { Authorization: `Bearer ${env.RESEND_API_KEY.trim()}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ from, to: [to], reply_to: env.MAIL_REPLY_TO ?? 'koccioltd@gmail.com', subject: 'Koccio · test email from the website', html, text: 'Test email from the Koccio website: sending works.' }),
    });
    if (r.ok) return { status: 'sent' as const };
    return { status: 'failed' as const, error: (await r.text()).slice(0, 300) };
  } catch (e: any) { return { status: 'failed' as const, error: String(e?.message ?? e).slice(0, 300) }; }
}
