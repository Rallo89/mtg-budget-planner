// Listino prezzi pubblico di Cardmarket (aggiornato una volta al giorno, ~27 MB).
// Scryfall dà solo il trend; il minimo arriva da qui, collegato tramite cardmarket_id.

export const PRICE_GUIDE_URL = "https://downloads.s3.cardmarket.com/productCatalog/priceGuide/price_guide_1.json";

export interface GuideEntry {
  idProduct: number;
  low?: number | null;
  "low-foil"?: number | null;
  trend?: number | null;
}

export interface LowPrice {
  eurLow: number | null; // centesimi
  eurFoilLow: number | null;
}

const cents = (v: number | null | undefined) => (typeof v === "number" && v > 0 ? Math.round(v * 100) : null);

/** idProduct -> minimi in centesimi. */
export function indexGuide(guide: { priceGuides: GuideEntry[] }): Map<number, LowPrice> {
  const m = new Map<number, LowPrice>();
  for (const g of guide.priceGuides) m.set(g.idProduct, { eurLow: cents(g.low), eurFoilLow: cents(g["low-foil"]) });
  return m;
}
