-- Schema iniziale (Fase 1). Importi monetari in centesimi di euro (INTEGER).

-- Stampe note, cache da Scryfall. Una riga per stampa.
CREATE TABLE cards (
  scryfall_id      TEXT PRIMARY KEY,
  oracle_id        TEXT NOT NULL,
  name             TEXT NOT NULL,
  set_code         TEXT NOT NULL,
  set_name         TEXT NOT NULL,
  collector_number TEXT NOT NULL,
  released_at      TEXT NOT NULL,
  lang             TEXT NOT NULL,
  rarity           TEXT NOT NULL,
  frame            TEXT NOT NULL,          -- 1993, 1997, 2003, 2015, future
  full_art         INTEGER NOT NULL,       -- 0/1
  finishes         TEXT NOT NULL,          -- JSON: ["nonfoil","foil","etched"]
  reserved         INTEGER NOT NULL,       -- Reserved List
  type_line        TEXT NOT NULL,
  image_uri        TEXT,
  legalities       TEXT NOT NULL,          -- JSON di Scryfall
  updated_at       TEXT NOT NULL
);
CREATE INDEX idx_cards_oracle ON cards(oracle_id);
CREATE INDEX idx_cards_name ON cards(name);

-- Storico prezzi giornaliero.
CREATE TABLE card_prices (
  scryfall_id   TEXT NOT NULL REFERENCES cards(scryfall_id),
  day           TEXT NOT NULL,             -- YYYY-MM-DD
  eur           INTEGER,
  eur_foil      INTEGER,
  usd           INTEGER,                   -- centesimi di dollaro
  PRIMARY KEY (scryfall_id, day)
);

-- Prezzo più recente di ogni stampa.
CREATE VIEW latest_prices AS
  SELECT p.* FROM card_prices p
  JOIN (SELECT scryfall_id, MAX(day) AS day FROM card_prices GROUP BY scryfall_id) m
    ON m.scryfall_id = p.scryfall_id AND m.day = p.day;

-- Collezione: una riga per combinazione stampa/finitura/condizione/lingua/stato.
CREATE TABLE collection_items (
  id             INTEGER PRIMARY KEY,
  scryfall_id    TEXT NOT NULL REFERENCES cards(scryfall_id),
  finish         TEXT NOT NULL DEFAULT 'nonfoil' CHECK (finish IN ('nonfoil','foil','etched')),
  condition      TEXT NOT NULL DEFAULT 'near_mint',
  language       TEXT NOT NULL DEFAULT 'en',
  status         TEXT NOT NULL DEFAULT 'available' CHECK (status IN ('available','reserved','lent_out')),
  quantity       INTEGER NOT NULL CHECK (quantity > 0),
  signed         INTEGER NOT NULL DEFAULT 0,
  altered        INTEGER NOT NULL DEFAULT 0,
  misprint       INTEGER NOT NULL DEFAULT 0,
  reference_price INTEGER,                 -- prezzo unitario di riferimento da Manabox (NON pagato)
  paid_total     INTEGER NOT NULL DEFAULT 0, -- somma pagata per le copie con prezzo noto
  paid_qty       INTEGER NOT NULL DEFAULT 0, -- copie con prezzo pagato noto (<= quantity)
  acquired_at    TEXT,
  note           TEXT
);
CREATE UNIQUE INDEX idx_collection_key ON collection_items
  (scryfall_id, finish, condition, language, signed, altered, misprint, status);

-- Ogni variazione di quantità in collezione: storico ed export delta verso Manabox.
CREATE TABLE collection_events (
  id            INTEGER PRIMARY KEY,
  ts            TEXT NOT NULL,
  kind          TEXT NOT NULL,             -- manual_add, manual_remove, manabox_import, order_received, sale_shipped, adjust
  scryfall_id   TEXT NOT NULL,
  finish        TEXT NOT NULL,
  condition     TEXT NOT NULL,
  language      TEXT NOT NULL,
  signed        INTEGER NOT NULL DEFAULT 0,
  altered       INTEGER NOT NULL DEFAULT 0,
  misprint      INTEGER NOT NULL DEFAULT 0,
  delta         INTEGER NOT NULL,          -- +n / -n
  ref_type      TEXT,
  ref_id        INTEGER,
  export_id     INTEGER REFERENCES manabox_exports(id)  -- NULL = non ancora esportato
);
CREATE INDEX idx_events_unexported ON collection_events(export_id);

CREATE TABLE manabox_exports (
  id    INTEGER PRIMARY KEY,
  ts    TEXT NOT NULL,
  kind  TEXT NOT NULL CHECK (kind IN ('full','delta','in_manabox'))  -- in_manabox: righe arrivate da Manabox, da non riesportare
);

-- Import da Manabox, caricati a blocchi dal browser.
CREATE TABLE imports (
  id         INTEGER PRIMARY KEY,
  ts         TEXT NOT NULL,
  kind       TEXT NOT NULL CHECK (kind IN ('baseline','batch','incoming')),
  filename   TEXT,
  export_id  INTEGER REFERENCES manabox_exports(id)  -- marca 'in_manabox' per baseline e batch
);

-- Blocchi già applicati: un nuovo tentativo dello stesso blocco non duplica le carte.
CREATE TABLE import_chunks (
  import_id    INTEGER NOT NULL REFERENCES imports(id),
  chunk_index  INTEGER NOT NULL,
  rows         INTEGER NOT NULL,
  PRIMARY KEY (import_id, chunk_index)
);

-- Mazzi.
CREATE TABLE decks (
  id           INTEGER PRIMARY KEY,
  name         TEXT NOT NULL,
  format       TEXT NOT NULL CHECK (format IN ('standard','pioneer','modern','legacy')),
  status       TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','future','archived')),
  priority     INTEGER NOT NULL DEFAULT 3, -- 1 = massima
  target_date  TEXT,
  notes        TEXT,
  created_at   TEXT NOT NULL
);

CREATE TABLE deck_cards (
  deck_id    INTEGER NOT NULL REFERENCES decks(id) ON DELETE CASCADE,
  oracle_id  TEXT NOT NULL,
  card_name  TEXT NOT NULL,
  board      TEXT NOT NULL DEFAULT 'main' CHECK (board IN ('main','side')),
  quantity   INTEGER NOT NULL CHECK (quantity > 0),
  PRIMARY KEY (deck_id, oracle_id, board)
);

-- Carte di cui sono note tutte le stampe (per suggerire la stampa da comprare).
CREATE TABLE oracle_sync (
  oracle_id  TEXT PRIMARY KEY,
  synced_at  TEXT NOT NULL
);

-- Regole di edizione: per formato, con eccezioni per singola carta.
CREATE TABLE edition_rules (
  format  TEXT PRIMARY KEY,
  rule    TEXT NOT NULL CHECK (rule IN ('any','preferred'))
);
INSERT INTO edition_rules (format, rule) VALUES
  ('standard','any'), ('pioneer','any'), ('modern','preferred'), ('legacy','preferred');

CREATE TABLE card_rule_overrides (
  oracle_id  TEXT PRIMARY KEY,
  card_name  TEXT NOT NULL,
  rule       TEXT NOT NULL CHECK (rule IN ('any','preferred')),
  note       TEXT
);

-- Ordini in arrivo.
CREATE TABLE orders (
  id             INTEGER PRIMARY KEY,
  source         TEXT NOT NULL,            -- venditore / negozio / Cardmarket
  ordered_at     TEXT NOT NULL,
  status         TEXT NOT NULL DEFAULT 'ordered' CHECK (status IN ('ordered','shipped','received','problem','cancelled')),
  shipping_cost  INTEGER NOT NULL DEFAULT 0,
  tracking_code  TEXT,
  envelope       TEXT NOT NULL CHECK (envelope IN ('short','long','opportunity')),
  import_id      INTEGER REFERENCES imports(id),  -- ordini creati dall'import "in arrivo"
  notes          TEXT
);

CREATE TABLE order_items (
  id            INTEGER PRIMARY KEY,
  order_id      INTEGER NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  scryfall_id   TEXT NOT NULL REFERENCES cards(scryfall_id),
  finish        TEXT NOT NULL DEFAULT 'nonfoil',
  condition     TEXT NOT NULL DEFAULT 'near_mint',
  language      TEXT NOT NULL DEFAULT 'en',
  quantity      INTEGER NOT NULL CHECK (quantity > 0),
  unit_price    INTEGER NOT NULL,
  price_is_estimate INTEGER NOT NULL DEFAULT 0, -- 1 = prezzo di riferimento Manabox, non pagato
  received_qty  INTEGER NOT NULL DEFAULT 0
);

-- Vendite in uscita.
CREATE TABLE sales (
  id             INTEGER PRIMARY KEY,
  channel        TEXT NOT NULL,            -- Cardmarket, negozio, privato
  sold_at        TEXT NOT NULL,
  status         TEXT NOT NULL DEFAULT 'reserved' CHECK (status IN ('reserved','shipped','cancelled')),
  fees           INTEGER NOT NULL DEFAULT 0,
  shipping_cost  INTEGER NOT NULL DEFAULT 0,
  envelope       TEXT NOT NULL CHECK (envelope IN ('short','long','opportunity')),
  notes          TEXT
);

-- Le colonne della copia identificano la riga 'reserved' in collection_items.
CREATE TABLE sale_items (
  id            INTEGER PRIMARY KEY,
  sale_id       INTEGER NOT NULL REFERENCES sales(id) ON DELETE CASCADE,
  scryfall_id   TEXT NOT NULL REFERENCES cards(scryfall_id),
  finish        TEXT NOT NULL,
  condition     TEXT NOT NULL,
  language      TEXT NOT NULL,
  signed        INTEGER NOT NULL DEFAULT 0,
  altered       INTEGER NOT NULL DEFAULT 0,
  misprint      INTEGER NOT NULL DEFAULT 0,
  quantity      INTEGER NOT NULL CHECK (quantity > 0),
  unit_price    INTEGER NOT NULL
);

-- Prestiti in entrata (in) e in uscita (out).
CREATE TABLE loans (
  id           INTEGER PRIMARY KEY,
  direction    TEXT NOT NULL CHECK (direction IN ('in','out')),
  person       TEXT NOT NULL,
  scryfall_id  TEXT NOT NULL REFERENCES cards(scryfall_id),
  -- Copia prestata ('out'): identifica la riga 'lent_out' in collection_items.
  finish       TEXT NOT NULL DEFAULT 'nonfoil',
  condition    TEXT NOT NULL DEFAULT 'near_mint',
  language     TEXT NOT NULL DEFAULT 'en',
  signed       INTEGER NOT NULL DEFAULT 0,
  altered      INTEGER NOT NULL DEFAULT 0,
  misprint     INTEGER NOT NULL DEFAULT 0,
  quantity     INTEGER NOT NULL CHECK (quantity > 0),
  started_at   TEXT NOT NULL,
  due_at       TEXT,
  returned_at  TEXT,
  notes        TEXT
);

-- Budget: registro dei movimenti. amount con segno (+ entrata, - uscita).
CREATE TABLE ledger_entries (
  id        INTEGER PRIMARY KEY,
  ts        TEXT NOT NULL,
  month     TEXT NOT NULL,                 -- YYYY-MM
  kind      TEXT NOT NULL CHECK (kind IN ('allowance','extra','purchase','sale','transfer','adjust')),
  envelope  TEXT NOT NULL CHECK (envelope IN ('short','long','opportunity')),
  amount    INTEGER NOT NULL,
  ref_type  TEXT,
  ref_id    INTEGER,
  note      TEXT
);
CREATE INDEX idx_ledger_month ON ledger_entries(month);
CREATE INDEX idx_ledger_ref ON ledger_entries(ref_type, ref_id);

-- Budget mensile, modificabile mese per mese.
CREATE TABLE monthly_budgets (
  month   TEXT PRIMARY KEY,                -- YYYY-MM
  amount  INTEGER NOT NULL
);

-- Calendario rotazione Standard.
CREATE TABLE standard_sets (
  set_code   TEXT PRIMARY KEY,
  set_name   TEXT NOT NULL,
  enters_at  TEXT,
  exits_at   TEXT                          -- NULL = data non ancora annunciata
);

-- Impostazioni (valori JSON).
CREATE TABLE settings (
  key    TEXT PRIMARY KEY,
  value  TEXT NOT NULL
);
INSERT INTO settings (key, value) VALUES
  ('default_monthly_budget', '20000'),
  ('envelope_split', '{"short":60,"long":30,"opportunity":10}'),
  ('extra_income_envelope', '"long"'),
  ('rotation_threshold_months', '4'),
  ('sell_threshold', '500'),
  ('plan_allow_long', 'false');
