// Email dei regali: al destinatario (subito o programmata), a chi compra (ricevuta + card), allo staff.
import { box, deliver, esc, eur, htmlToText, layout, MAIL_LANG, p, site, TIERS, type MailEnv } from './mail';
import type { Gift } from './gift';

export const VAT_RATE = 0.18; // IVA 18% inclusa nel prezzo del buono (Giovanni, 3/12/2026)
export const vatOf = (cents: number) => Math.round(cents - cents / (1 + VAT_RATE));

const day = (iso: string, lang: string) => new Intl.DateTimeFormat(lang === 'it' ? 'it-IT' : 'en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Europe/Malta' }).format(new Date(iso));
export const tierLabel = (g: Gift, lang = g.lang) => TIERS[g.tier]?.[lang === 'it' ? 'it' : 'en'] ?? g.tier;
export const cardUrl = (env: MailEnv, g: Gift) => `${site(env)}${g.lang === 'it' ? '/it/regalo-card' : '/gift-card'}?g=${g.id}&t=${g.token}`;
export const redeemUrl = (env: MailEnv, g: Gift) => `${site(env)}${g.lang === 'it' ? '/it/degustazione-vini' : '/wine-tasting'}?gift=${g.code}`;

/** La card dentro l'email: per chi, messaggio, da chi, codice in evidenza. */
function card(g: Gift, it: boolean) {
  const guests = it ? (g.people === 1 ? 'per una persona' : 'per due persone') : (g.people === 1 ? 'for one guest' : 'for two guests');
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:8px 0 18px;border:1px solid #3A3780;border-radius:22px;background:#0B0A1F"><tr><td style="padding:28px 24px;text-align:center">
<p style="margin:0 0 10px;font-size:12px;letter-spacing:.16em;text-transform:uppercase;color:#B9B6E0">${it ? 'Degustazione di vini' : 'Wine tasting'} · ${esc(tierLabel(g, it ? 'it' : 'en'))} · ${guests}</p>
${g.recipient_name ? `<p style="margin:0 0 14px;font-family:Georgia,'Times New Roman',serif;font-size:28px;line-height:1.15;color:#F3EFE6">${it ? 'Per' : 'For'} ${esc(g.recipient_name)}</p>` : ''}
${g.message ? `<p style="margin:0 0 14px;font-family:Georgia,'Times New Roman',serif;font-style:italic;font-size:18px;line-height:1.5;color:#D9D6EE">${esc(g.message).replace(/\n/g, '<br>')}</p>` : ''}
${g.from_name ? `<p style="margin:0 0 20px;font-size:14px;color:#B9B6E0">${it ? 'Da parte di' : 'From'} ${esc(g.from_name)}</p>` : ''}
<p style="margin:0 0 6px;font-size:11px;letter-spacing:.16em;text-transform:uppercase;color:#8F8BB8">${it ? 'Il tuo codice' : 'Your code'}</p>
<p style="margin:0;font-family:'Courier New',Courier,monospace;font-size:26px;letter-spacing:.08em;color:#F3EFE6">${g.code}</p>
${g.expires_at ? `<p style="margin:10px 0 0;font-size:13px;color:#8F8BB8">${it ? 'Valido fino al' : 'Valid until'} ${day(g.expires_at, it ? 'it' : 'en')}</p>` : ''}
</td></tr></table>`;
}

export function renderGift(env: MailEnv, kind: 'gift_recipient' | 'gift_buyer' | 'staff_gift', g0: Gift) {
  const g: Gift = MAIL_LANG === 'en' ? { ...g0, lang: 'en' } : g0; // email in inglese, link alle pagine inglesi
  const it = g.lang === 'it';
  const from = g.from_name || g.buyer_name || 'Koccio';
  let subject = '', html = '';
  if (kind === 'gift_recipient') {
    subject = it ? `${from} ti ha regalato una degustazione da Koccio 🍷` : `${from} sent you a wine tasting at Koccio 🍷`;
    html = layout(it ? 'Un regalo per te.' : 'A gift for you.',
      card(g, it) +
      p(it ? 'Vino, uno starter, un main e un dolce al nostro tavolo sui gradini di Santa Lucija, a La Valletta. Scegli tu il giorno: dal lunedì al venerdì, alle 12:00 o alle 18:00.' : 'Wine, a starter, a main and a dessert at our table on the steps of Santa Lucija, Valletta. You choose the day: Monday to Friday, at 12:00 or 18:00.') +
      p(it ? 'Il codice è già inserito nel link qui sotto. Si usa una volta sola, per maggiori di 18 anni.' : 'Your code is already filled in at the link below. It can be used once, by guests aged 18 or over.'),
      { href: redeemUrl(env, g), label: it ? 'Scegli la tua data →' : 'Choose your date →' },
      `<p style="margin:22px 0 0;font-size:14px;color:#8F8BB8"><a href="${cardUrl(env, g)}" style="color:#B9B6E0">${it ? 'Apri la card da stampare' : 'Open the printable card'}</a> · <a href="${site(env)}${it ? '/it/condizioni-regalo' : '/gift-terms'}" style="color:#B9B6E0">${it ? 'Condizioni del regalo' : 'Gift terms'}</a></p>`);
  } else if (kind === 'gift_buyer') {
    subject = it ? `Il tuo regalo è pronto · Koccio` : `Your gift is ready · Koccio`;
    const how = g.delivery === 'email'
      ? (g.sent_at || !g.send_at || g.send_at <= new Date().toISOString()
        ? (it ? `Inviato a ${esc(g.recipient_email ?? '')}` : `Sent to ${esc(g.recipient_email ?? '')}`)
        : (it ? `Parte per ${esc(g.recipient_email ?? '')} il ${day(g.send_at, 'it')} alle 08:00 (ora di Malta)` : `Goes to ${esc(g.recipient_email ?? '')} on ${day(g.send_at, 'en')} at 08:00 (Malta time)`))
      : (it ? 'Da stampare: apri la card e scarica il PDF' : 'To print: open the card and download the PDF');
    html = layout(it ? 'Il tuo regalo è pronto.' : 'Your gift is ready.',
      p(it ? 'Grazie. Qui sotto trovi la ricevuta e la card: tienila come copia, anche se l\'abbiamo già spedita noi.' : 'Thank you. Below are your receipt and the card: keep it as a copy, even if we are sending it for you.') +
      card(g, it) +
      box(it
        ? [['Regalo', `Degustazione ${esc(tierLabel(g, 'it'))}, ${g.people} ${g.people === 1 ? 'persona' : 'persone'}`], ['Consegna', how], ['Pagato', `${eur(g.value_cents)} (IVA 18% inclusa: ${eur(vatOf(g.value_cents))})`], ['Data', day(g.paid_at ?? g.created_at, 'it')]]
        : [['Gift', `${esc(tierLabel(g, 'en'))} wine tasting, ${g.people} ${g.people === 1 ? 'guest' : 'guests'}`], ['Delivery', how], ['Paid', `${eur(g.value_cents)} (18% VAT included: ${eur(vatOf(g.value_cents))})`], ['Date', day(g.paid_at ?? g.created_at, 'en')]]) +
      p(it ? 'Puoi chiedere il rimborso entro 14 giorni dall\'acquisto, se il codice non è stato usato: rispondi a questa email.' : 'You can ask for a refund within 14 days of purchase if the code has not been used: just reply to this email.'),
      { href: cardUrl(env, g), label: it ? 'Apri la card' : 'Open the card' });
  } else {
    subject = `Gift sold: ${tierLabel(g, 'en')} for ${g.people}, ${eur(g.value_cents)}`;
    html = layout('New gift from the website', p(`${esc(g.buyer_name ?? '')} bought a gift.`) + box([['Gift', `${esc(tierLabel(g, 'en'))} · ${g.people} ${g.people === 1 ? 'guest' : 'guests'}`], ['Code', g.code ?? '—'], ['Paid', eur(g.value_cents)], ['For', esc(g.recipient_name ?? '—')], ['Delivery', g.delivery === 'email' ? `email to ${esc(g.recipient_email ?? '')}` : 'print'], ['Buyer', `${esc(g.buyer_email ?? '')} ${esc(g.buyer_phone ?? '')}`]]) + p(`All gifts: <a href="${site(env)}/admin">${site(env)}/admin</a>`));
  }
  return { subject, html, text: htmlToText(html) };
}

/**
 * Manda quello che manca per un regalo attivo: ricevuta a chi compra, avviso allo staff,
 * email al destinatario se è l'ora. Ogni email parte una volta sola (email_log).
 */
export async function sendGiftMails(env: MailEnv & { ADMIN_EMAILS?: string; STAFF_EMAIL?: string }, g: Gift, now = new Date()) {
  if (g.source !== 'purchase' || !['active', 'redeemed'].includes(g.status) || !g.code) return;
  const due = g.delivery === 'email' && !!g.recipient_email && (!g.send_at || g.send_at <= now.toISOString());
  if (due) {
    const st = await deliver(env, g.id, 'gift_recipient', g.recipient_email!, () => renderGift(env, 'gift_recipient', g), { waitForKey: true });
    if (st === 'sent') { g.sent_at = now.toISOString(); await env.DB.prepare('UPDATE gift_codes SET sent_at = ? WHERE id = ?').bind(g.sent_at, g.id).run(); }
  }
  if (g.buyer_email) await deliver(env, g.id, 'gift_buyer', g.buyer_email, () => renderGift(env, 'gift_buyer', g), { waitForKey: true });
  const staff = (env.STAFF_EMAIL ?? (env.ADMIN_EMAILS ?? '').split(',')[0] ?? '').trim();
  if (staff) await deliver(env, g.id, 'staff_gift', staff, () => renderGift(env, 'staff_gift', g), { waitForKey: true });
}

/** Cron: invii programmati arrivati all'ora, email rimaste indietro (chiave non ancora configurata), pulizia dei non pagati. */
export async function runGiftJobs(env: MailEnv, now = new Date()) {
  const iso = now.toISOString();
  await env.DB.prepare("DELETE FROM gift_codes WHERE status = 'pending' AND created_at < ?").bind(new Date(now.getTime() - 2 * 86400000).toISOString()).run();
  await env.DB.prepare('DELETE FROM gift_attempts WHERE bucket < ?').bind(new Date(now.getTime() - 86400000).toISOString().slice(0, 13)).run();
  if (!env.RESEND_API_KEY) return { gifts: 0 };
  const { results } = await env.DB.prepare(
    `SELECT * FROM gift_codes g WHERE source = 'purchase' AND status IN ('active','redeemed') AND (
       (delivery = 'email' AND sent_at IS NULL AND (send_at IS NULL OR send_at <= ?1) AND NOT EXISTS (SELECT 1 FROM email_log l WHERE l.booking_id = g.id AND l.kind = 'gift_recipient'))
       OR NOT EXISTS (SELECT 1 FROM email_log l WHERE l.booking_id = g.id AND l.kind = 'gift_buyer')
     ) LIMIT 30`).bind(iso).all<Gift>();
  for (const g of results) await sendGiftMails(env, g, now);
  return { gifts: results.length };
}
