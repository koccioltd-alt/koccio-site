# Koccio sito

Astro 5 + Cloudflare Workers + D1. Pagine statiche EN/IT, prenotazione wine tasting con Stripe Checkout, backoffice /admin.

## In locale
    npm install
    npx wrangler d1 migrations apply koccio --local
    printf 'ADMIN_KEY=una-chiave-lunga-almeno-16\nDEV_AUTOCONFIRM=1\n' > .dev.vars
    npm run build && npx wrangler dev        # http://localhost:8787 , backoffice su /admin

## Dove si cambia cosa
- Testi, prezzi, foto: `src/data/*.json`, `src/views/*`
- Capienza, turni, giorni, chiusure, orari: dal backoffice /admin (tabella D1)
- Redirect WordPress: `public/_redirects`

## Pubblicazione su Cloudflare
1. `npx wrangler d1 create koccio` → copia l'id in `wrangler.jsonc`
2. `npx wrangler d1 migrations apply koccio --remote`
3. Segreti: `wrangler secret put STRIPE_SECRET_KEY` e `STRIPE_WEBHOOK_SECRET` (chiavi di test)
4. Cloudflare Access su `/admin*` e `/api/admin*` per le email in `ADMIN_EMAILS`
5. Webhook Stripe → `https://<dominio>/api/stripe/webhook` (eventi checkout.session.completed, checkout.session.expired)

## Test fatti (29/11/2026, in locale)
12 richieste contemporanee su un turno da 10 posti: 10 accettate, 2 rifiutate. Giorno chiuso, turno chiuso, posti bloccati GYG, prenotazioni sospese, domenica: tutti rifiutati correttamente. Backoffice senza chiave: 401. Webhook senza firma: 400.

## Ancora da fare
Email di conferma e promemoria (Gmail API), cancellazione self-service con rimborso, testi lunghi, menu, privacy e condizioni.

## Email automatiche (aggiunte 29/11 sera)
- Conferma subito dopo il pagamento (webhook Stripe), promemoria il giorno prima dalle 10:00 con link "non posso venire: cancella", richiesta recensione il giorno dopo dalle 11:00 (Google, con link Tripadvisor). Niente recensione ai no-show segnati nel backoffice.
- Le invia il cron del Worker ogni 5 minuti (`src/worker.ts`). Registro in tabella `email_log` (migrazione `0002_emails.sql`): ogni email parte una volta sola; nel backoffice ogni prenotazione mostra lo stato delle email.
- Invio con Resend: secret `RESEND_API_KEY`, variabili `MAIL_FROM` (es. `Koccio <bookings@kocciovalletta.com>`, dominio da verificare su Resend con 3 record DNS), `MAIL_REPLY_TO` (default koccioltd@gmail.com), `GOOGLE_REVIEW_URL` (link "scrivi recensione" dalla scheda Google), `REFUND_HOURS` (default 48). Senza chiave le email non partono e restano "skipped".
- Pagina `/manage-booking` e `/it/gestisci-prenotazione`: l'ospite vede la prenotazione e cancella; oltre 48 ore rimborso automatico su Stripe, dentro le 48 ore cancella senza rimborso (il posto torna libero). Allo staff arriva un'email.
- Test locale: `npx wrangler dev --test-scheduled`, poi `curl "localhost:8787/__scheduled?cron=*/5+*+*+*+*"`.

## Menu e video
- Menu in `src/data/menu.json`, preso dall'highlight "Menú" di Instagram (29/11). Dolci: nessuna lista nell'highlight.
- Video da Wine Notes v2 in `public/assets/media` (hero home desktop/mobile, versata nella pagina degustazione).

## Regali (aggiunti 3/12/2026)
- `/gift` e `/it/regala`: si compra un codice che vale una degustazione precisa (percorso + 1 o 2 persone), a data aperta. Non è una gift card a importo.
- Il regalo viene salvato come `pending` in `gift_codes` (migrazione `0004_gifts.sql`) e diventa `active`, con il suo codice `KOC-XXXX-XXXX`, solo dal webhook Stripe `checkout.session.completed`. Scadenza: `GIFT_MONTHS` (6) mesi dal pagamento.
- Card: `/gift-card?g=<id>&t=<token>` (IT `/it/regalo-card`). Da lì si scarica il PDF A4 da piegare a metà, generato nel browser (`src/lib/giftpdf.ts`, font in `public/assets/fonts/pdf`).
- Riscatto: nel form di `/wine-tasting`, "Hai un codice regalo?" oppure link `?gift=KOC-…`. Il codice blocca il percorso, limita le persone, porta il totale a 0 e conferma senza Stripe. Uso singolo garantito da una scrittura atomica. Massimo 20 controlli l'ora per IP.
- Annullando una prenotazione fatta con regalo più di 48 ore prima, il codice torna valido.
- Email (Resend): al destinatario subito o alle 08:00 di Malta del giorno scelto, ricevuta con IVA 18% a chi compra, avviso allo staff. Senza `RESEND_API_KEY` restano in coda e partono dal cron appena la chiave c'è.
- Backoffice, pannello "Regali": elenco, card fisiche (nascono "da attivare", i mesi partono dall'attivazione), proroga, annulla/rimborsa, rimanda email, export CSV con IVA.
- Test locale: come sopra, poi `/gift`. Con `DEV_AUTOCONFIRM=1` e senza chiave Stripe il regalo si attiva subito.

## Strutture partner (aggiunte 16/12/2026)
Hotel, B&B e gestori di appartamenti che mandano ospiti al wine tasting. **Nessuno sconto all'ospite**: la struttura guadagna la sua % (di base 10%) su quanto paga l'ospite.
- Tabelle `partners` e `partner_payouts`, colonne `bookings.partner` / `partner_pct` (migrazione 0008). Il primo partner, BOUTIQUE248, è già nella migrazione.
- Link e QR: `/p/CODICE` (`src/pages/p/[code].ts`) ricorda la struttura per 30 giorni (cookie `koccio_partner`) e apre `/wine-tasting`. Il codice si può anche scrivere nel campo "gift or promo code".
- Email (`src/lib/partners.ts`): `partner_new` a ogni prenotazione pagata (nome ospite, percorso, persone, commissione); `partner_statement` il 1° del mese dalle 09:00 di Malta con il riepilogo del mese prima (solo degustazioni già fatte, annullate escluse). Per il cash out la struttura risponde all'email (reply-to koccioltd@gmail.com).
- Backoffice, pannello "Strutture partner": aggiungi/modifica/sospendi, saldo da pagare, prenotazioni, "Segna cash out" (scala dal saldo), anteprima del riepilogo mandata a noi.
