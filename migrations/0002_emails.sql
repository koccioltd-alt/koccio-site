-- Email automatiche (conferma, promemoria il giorno prima, recensione il giorno dopo) e cancellazione self-service
ALTER TABLE bookings ADD COLUMN manage_token TEXT;      -- segreto nel link "gestisci / cancella" delle email
ALTER TABLE bookings ADD COLUMN refunded_cents INTEGER NOT NULL DEFAULT 0;
ALTER TABLE bookings ADD COLUMN cancelled_at TEXT;
-- Registro invii: una riga per (prenotazione, tipo). La UNIQUE impedisce doppi invii anche se il cron si sovrappone.
CREATE TABLE email_log (
  booking_id TEXT NOT NULL,
  kind TEXT NOT NULL,                 -- confirmation | reminder | review | cancelled | staff_cancelled
  to_addr TEXT NOT NULL,
  status TEXT NOT NULL,               -- sending | sent | failed | skipped (nessuna chiave email configurata)
  error TEXT,
  created_at TEXT NOT NULL,
  PRIMARY KEY (booking_id, kind)
);
