-- Statistiche anonime della pagina regalo (senza cookie né dati personali):
-- una riga per evento; vid è un numero casuale che vive solo finché la pagina è aperta.
CREATE TABLE IF NOT EXISTS page_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  ts TEXT NOT NULL,          -- ISO UTC
  day TEXT NOT NULL,         -- data a Malta YYYY-MM-DD
  page TEXT NOT NULL,        -- es. gift
  vid TEXT NOT NULL,         -- id casuale della singola visita
  ev TEXT NOT NULL,          -- view | scroll | click | checkout | leave
  val TEXT,                  -- es. 50 (scroll %), tier:premium (click), 42 (secondi)
  src TEXT NOT NULL          -- meta | other
);
CREATE INDEX IF NOT EXISTS page_events_day ON page_events (day, page);
