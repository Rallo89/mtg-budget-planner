import type { CardRow } from "../src/shared/scryfall";

export function card(id: string, over: Partial<CardRow> = {}): CardRow {
  return {
    scryfall_id: id,
    oracle_id: `o-${id}`,
    name: `Carta ${id}`,
    set_code: "mh3",
    set_name: "Modern Horizons 3",
    collector_number: "1",
    released_at: "2024-06-14",
    lang: "en",
    rarity: "rare",
    frame: "2015",
    full_art: 0,
    finishes: '["nonfoil","foil"]',
    reserved: 0,
    type_line: "Land",
    image_uri: null,
    legalities: "{}",
    cardmarket_id: null,
    updated_at: "2026-12-07",
    ...over,
  };
}
