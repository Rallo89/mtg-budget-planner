// Client Scryfall: rispetta le linee guida (User-Agent, Accept, max ~10 richieste/s).
// Usato dal browser (Scryfall consente CORS) e dagli script Node.
// Nel browser lo User-Agent non si imposta: lo fornisce il browser stesso.
// https://scryfall.com/docs/api

import { parsePrice } from "./money";

const BASE = "https://api.scryfall.com";
const MIN_INTERVAL_MS = 100;

export interface ScryfallCard {
  id: string;
  oracle_id?: string;
  name: string;
  set: string;
  set_name: string;
  collector_number: string;
  released_at: string;
  lang: string;
  rarity: string;
  frame: string;
  full_art: boolean;
  finishes: string[];
  reserved: boolean;
  type_line?: string;
  legalities: Record<string, string>;
  prices: Record<string, string | null>;
  image_uris?: { normal?: string; small?: string };
  card_faces?: Array<{ oracle_id?: string; type_line?: string; image_uris?: { normal?: string; small?: string } }>;
}

interface ListResponse<T> {
  data: T[];
  has_more?: boolean;
  next_page?: string;
  not_found?: unknown[];
}

export class ScryfallClient {
  private last = 0;

  constructor(
    private readonly userAgent?: string,
    private readonly fetchImpl: typeof fetch = (input, init) => fetch(input, init),
  ) {}

  private async request<T>(url: string, init?: RequestInit): Promise<T> {
    const wait = this.last + MIN_INTERVAL_MS - Date.now();
    if (wait > 0) await new Promise((r) => setTimeout(r, wait));
    this.last = Date.now();
    const res = await this.fetchImpl(url, {
      ...init,
      headers: {
        ...(this.userAgent ? { "User-Agent": this.userAgent } : {}),
        Accept: "application/json",
        ...(init?.body ? { "Content-Type": "application/json" } : {}),
      },
    });
    if (!res.ok) throw new Error(`Scryfall ${res.status} su ${url}`);
    return (await res.json()) as T;
  }

  /** Nomi per l'autocompletamento (max 20). */
  async autocomplete(q: string): Promise<string[]> {
    const r = await this.request<ListResponse<string>>(
      `${BASE}/cards/autocomplete?q=${encodeURIComponent(q)}`,
    );
    return r.data;
  }

  /** Tutte le stampe di una carta, per nome esatto. */
  async printsByName(name: string): Promise<ScryfallCard[]> {
    const q = `!"${name.replaceAll('"', "")}" unique:prints game:paper`;
    return this.searchAll(q);
  }

  /** Tutte le stampe di una carta, per oracle_id. */
  async printsByOracleId(oracleId: string): Promise<ScryfallCard[]> {
    return this.searchAll(`oracleid:${oracleId} unique:prints game:paper`);
  }

  private async searchAll(q: string): Promise<ScryfallCard[]> {
    const out: ScryfallCard[] = [];
    let url: string | undefined = `${BASE}/cards/search?q=${encodeURIComponent(q)}&order=released`;
    while (url) {
      const r: ListResponse<ScryfallCard> = await this.request(url);
      out.push(...r.data);
      url = r.has_more ? r.next_page : undefined;
    }
    return out;
  }

  /** Carte per Scryfall ID, a blocchi da 75 (limite dell'endpoint). */
  async cardsById(ids: string[]): Promise<{ found: ScryfallCard[]; notFound: string[] }> {
    const found: ScryfallCard[] = [];
    const notFound: string[] = [];
    for (let i = 0; i < ids.length; i += 75) {
      const chunk = ids.slice(i, i + 75);
      const r = await this.request<ListResponse<ScryfallCard>>(`${BASE}/cards/collection`, {
        method: "POST",
        body: JSON.stringify({ identifiers: chunk.map((id) => ({ id })) }),
      });
      found.push(...r.data);
      for (const nf of r.not_found ?? []) {
        const id = (nf as { id?: string }).id;
        if (id) notFound.push(id);
      }
    }
    return { found, notFound };
  }
}

export type CardRow = ReturnType<typeof toCardRow>;
export type PriceRow = ReturnType<typeof toPriceRow>;

/** Riga per la tabella `cards`. */
export function toCardRow(c: ScryfallCard, now: string) {
  const face = c.card_faces?.[0];
  return {
    scryfall_id: c.id,
    oracle_id: c.oracle_id ?? face?.oracle_id ?? "",
    name: c.name,
    set_code: c.set,
    set_name: c.set_name,
    collector_number: c.collector_number,
    released_at: c.released_at,
    lang: c.lang,
    rarity: c.rarity,
    frame: c.frame,
    full_art: c.full_art ? 1 : 0,
    finishes: JSON.stringify(c.finishes),
    reserved: c.reserved ? 1 : 0,
    type_line: c.type_line ?? face?.type_line ?? "",
    image_uri: c.image_uris?.normal ?? face?.image_uris?.normal ?? null,
    legalities: JSON.stringify(c.legalities),
    updated_at: now,
  };
}

/** Riga per la tabella `card_prices`. */
export function toPriceRow(c: ScryfallCard, day: string) {
  return {
    scryfall_id: c.id,
    day,
    eur: parsePrice(c.prices.eur),
    eur_foil: parsePrice(c.prices.eur_foil),
    usd: parsePrice(c.prices.usd),
  };
}
