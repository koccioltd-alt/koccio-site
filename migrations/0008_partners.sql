-- Strutture partner (hotel, B&B, gestori di appartamenti) che mandano ospiti al wine tasting.
-- Nessuno sconto all'ospite: il codice serve solo a tracciare. La struttura guadagna pct% di quanto paga l'ospite (Giovanni, 16/12/2026).
CREATE TABLE partners (
  code TEXT PRIMARY KEY,               -- es. BOUTIQUE248: link kocciovalletta.com/p/BOUTIQUE248
  name TEXT NOT NULL,
  email TEXT NOT NULL,                 -- riceve l'avviso a ogni prenotazione e il riepilogo mensile
  contact TEXT,                        -- persona di riferimento
  pct INTEGER NOT NULL DEFAULT 10,     -- commissione sul pagato
  active INTEGER NOT NULL DEFAULT 1,
  note TEXT,
  created_at TEXT NOT NULL
);
-- Cash out: pagamenti fatti alla struttura (li segna Giovanni dal backoffice dopo averli concordati)
CREATE TABLE partner_payouts (
  id TEXT PRIMARY KEY,
  code TEXT NOT NULL,
  amount_cents INTEGER NOT NULL,
  paid_at TEXT NOT NULL,
  note TEXT
);
ALTER TABLE bookings ADD COLUMN partner TEXT;       -- codice della struttura che ha mandato l'ospite
ALTER TABLE bookings ADD COLUMN partner_pct INTEGER; -- commissione valida al momento della prenotazione
CREATE INDEX bookings_partner ON bookings (partner, date);

-- Primo partner: ha detto sì il 15/12/2026
INSERT OR IGNORE INTO partners (code, name, email, contact, pct, active, note, created_at)
VALUES ('BOUTIQUE248', '248 Boutique Studios', 'housetwo4eight@gmail.com', 'Charlene Buttigieg', 10, 1, 'Sliema', '2026-12-16T12:00:00Z');
