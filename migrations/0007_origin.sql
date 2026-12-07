-- Provenienza: canale (utm / referrer / fbclid / direct, più |mob o |desk) e pagina di ingresso del sito.
-- page_events: solo sulla riga 'view'. gift_ab: per ogni acquisto avviato (variant 'it' = /it/regala).
ALTER TABLE page_events ADD COLUMN ch TEXT;
ALTER TABLE page_events ADD COLUMN land TEXT;
ALTER TABLE gift_ab ADD COLUMN ch TEXT;
ALTER TABLE gift_ab ADD COLUMN land TEXT;
