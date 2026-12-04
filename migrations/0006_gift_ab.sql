-- Test A/B della pagina regalo: per ogni acquisto avviato, quale pagina l'ha generato (a = attuale, b = guidata).
-- L'acquisto è "completato" quando gift_codes.paid_at è valorizzato (dal webhook Stripe).
CREATE TABLE IF NOT EXISTS gift_ab (
  gift_id TEXT PRIMARY KEY,
  variant TEXT NOT NULL,     -- a | b
  src TEXT NOT NULL,         -- meta | other
  vid TEXT,                  -- id casuale della visita (come in page_events)
  ts TEXT NOT NULL           -- ISO UTC
);
