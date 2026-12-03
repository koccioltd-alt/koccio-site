-- Regalo: un codice che vale una wine tasting precisa (percorso + persone), a data aperta.
-- Il codice vive qui, non in Stripe: il Worker impone percorso, persone, uso singolo e scadenza.
CREATE TABLE gift_codes (
  id TEXT PRIMARY KEY,                 -- uuid interno (i link usano id + token, mai il solo codice)
  token TEXT NOT NULL,                 -- segreto dei link "card" (conferma, stampa)
  code TEXT UNIQUE,                    -- KOC-XXXX-XXXX; nasce al pagamento (o alla creazione per le card fisiche)
  tier TEXT NOT NULL,                  -- maltese | italian | premium
  people INTEGER NOT NULL,             -- 1 o 2
  value_cents INTEGER NOT NULL,        -- prezzo pagato (0 per le card fisiche)
  source TEXT NOT NULL,                -- purchase | batch
  status TEXT NOT NULL,                -- pending (non pagato) | inactive (card fisica da attivare) | active | redeemed | void
  lang TEXT NOT NULL DEFAULT 'en',
  buyer_name TEXT, buyer_email TEXT, buyer_phone TEXT,
  recipient_name TEXT, recipient_email TEXT,
  message TEXT, from_name TEXT,
  delivery TEXT,                       -- email | print
  send_at TEXT, sent_at TEXT,          -- invio programmato al destinatario (UTC)
  stripe_session TEXT, stripe_payment_intent TEXT,
  redeemed_booking_id TEXT, redeemed_at TEXT,
  expires_at TEXT,                     -- parte dal pagamento o dall'attivazione
  paid_at TEXT, created_at TEXT NOT NULL, note TEXT
);
CREATE INDEX gift_codes_status ON gift_codes (status, send_at);
CREATE INDEX gift_codes_session ON gift_codes (stripe_session);
ALTER TABLE bookings ADD COLUMN gift_id TEXT;   -- prenotazione coperta da un regalo
-- Freno ai tentativi sul controllo del codice (per IP e ora)
CREATE TABLE gift_attempts (
  ip TEXT NOT NULL, bucket TEXT NOT NULL, n INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (ip, bucket)
);
