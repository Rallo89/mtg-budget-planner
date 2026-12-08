-- Prezzo minimo Cardmarket (listino pubblico), accanto al trend che arriva da Scryfall.
-- Il minimo è il più basso tra tutte le inserzioni: qualsiasi condizione e lingua.

ALTER TABLE cards ADD COLUMN cardmarket_id INTEGER;
CREATE INDEX idx_cards_cardmarket ON cards(cardmarket_id);

ALTER TABLE card_prices ADD COLUMN eur_low INTEGER;
ALTER TABLE card_prices ADD COLUMN eur_foil_low INTEGER;

DROP VIEW latest_prices;
CREATE VIEW latest_prices AS
  SELECT p.* FROM card_prices p
  JOIN (SELECT scryfall_id, MAX(day) AS day FROM card_prices GROUP BY scryfall_id) m
    ON m.scryfall_id = p.scryfall_id AND m.day = p.day;

-- Riga già confrontata con il listino Cardmarket (anche se il minimo non c'è).
ALTER TABLE card_prices ADD COLUMN low_checked INTEGER NOT NULL DEFAULT 0;

-- Le stampe dei mazzi vanno riscaricate per avere l'id Cardmarket.
DELETE FROM oracle_sync;

-- Base dei prezzi per il piano: 'low' (minimo Cardmarket) o 'trend'.
INSERT INTO settings (key, value) VALUES ('price_basis', '"low"');
