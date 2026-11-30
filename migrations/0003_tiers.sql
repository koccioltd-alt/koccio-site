-- Wine tasting a tre percorsi (Giovanni 30/11): stesso turno e stessi posti, prezzo diverso per percorso.
-- Incluso a persona: uno starter, un main e un dolce. Tutto il resto escluso.
CREATE TABLE tiers (
  experience_id TEXT NOT NULL,
  id TEXT NOT NULL,
  name_en TEXT NOT NULL, name_it TEXT NOT NULL,
  price_cents INTEGER NOT NULL,
  sort INTEGER NOT NULL DEFAULT 0,
  active INTEGER NOT NULL DEFAULT 1,
  PRIMARY KEY (experience_id, id)
);
INSERT INTO tiers VALUES
 ('wine-tasting','maltese','Local Maltese','Locale maltese',4000,1,1),
 ('wine-tasting','italian','Italian','Italiano',5000,2,1),
 ('wine-tasting','premium','Premium','Premium',6000,3,1);
ALTER TABLE bookings ADD COLUMN tier TEXT;
