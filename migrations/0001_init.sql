-- Koccio prenotazioni esperienze + backoffice
CREATE TABLE experiences (
  id TEXT PRIMARY KEY,
  name_en TEXT NOT NULL, name_it TEXT NOT NULL,
  price_cents INTEGER NOT NULL,
  capacity INTEGER NOT NULL,          -- posti per turno venduti dal sito
  days TEXT NOT NULL,                 -- JSON giorni della settimana 0=dom..6=sab
  slots TEXT NOT NULL,                -- JSON orari ["12:00","18:00"]
  bookings_open INTEGER NOT NULL DEFAULT 1,  -- interruttore generale "prenotazioni aperte"
  min_notice_hours INTEGER NOT NULL DEFAULT 2
);
-- Giorni di chiusura: experience_id '*' = tutto il locale
CREATE TABLE closures (
  date TEXT NOT NULL, experience_id TEXT NOT NULL DEFAULT '*', reason TEXT,
  PRIMARY KEY (date, experience_id)
);
-- Singolo turno: chiuso (pieno) o posti bloccati a mano (es. prenotazioni GetYourGuide)
CREATE TABLE slot_overrides (
  experience_id TEXT NOT NULL, date TEXT NOT NULL, time TEXT NOT NULL,
  closed INTEGER NOT NULL DEFAULT 0, blocked INTEGER NOT NULL DEFAULT 0, note TEXT,
  PRIMARY KEY (experience_id, date, time)
);
-- Orari di apertura mostrati sul sito (0=domenica)
CREATE TABLE hours (
  dow INTEGER PRIMARY KEY, opens TEXT, closes TEXT, closed INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE bookings (
  id TEXT PRIMARY KEY,
  experience_id TEXT NOT NULL, date TEXT NOT NULL, time TEXT NOT NULL, people INTEGER NOT NULL,
  name TEXT NOT NULL, email TEXT NOT NULL, phone TEXT, lang TEXT NOT NULL DEFAULT 'en',
  newsletter INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL,               -- hold | paid | cancelled | expired
  source TEXT NOT NULL DEFAULT 'web', -- web | manual
  amount_cents INTEGER NOT NULL DEFAULT 0,
  stripe_session TEXT, stripe_payment_intent TEXT,
  arrived INTEGER NOT NULL DEFAULT 0, note TEXT,
  created_at TEXT NOT NULL, expires_at TEXT
);
CREATE INDEX bookings_slot ON bookings (experience_id, date, time, status);
CREATE INDEX bookings_session ON bookings (stripe_session);

INSERT INTO experiences VALUES
 ('wine-tasting','Wine tasting','Degustazione di vini',4000,10,'[1,2,3,4,5]','["12:00","18:00"]',1,2);
INSERT INTO hours VALUES (0,NULL,NULL,1),(1,'11:00','22:00',0),(2,'11:00','22:00',0),(3,'11:00','22:00',0),(4,'11:00','22:00',0),(5,'11:00','22:30',0),(6,'11:00','22:30',0);
