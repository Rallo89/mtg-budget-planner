// Operazioni Scryfall dal browser per i mazzi: risoluzione dei nomi e stampe.

import { lookupName, normalizeName, parseDeckList } from "../shared/decklist";
import { toCardRow, toPriceRow, type CardRow, type ScryfallCard } from "../shared/scryfall";
import { indexGuide, type GuideEntry, type LowPrice } from "../shared/cardmarket";
import { apiGet, apiPost } from "./api";
import { sf } from "./CardPicker";

export interface ResolvedDeck {
  cards: Array<{ oracleId: string; name: string; quantity: number; board: "main" | "side" }>;
  cardRows: CardRow[];
  errors: string[];
}

const oracleOf = (c: ScryfallCard) => c.oracle_id ?? c.card_faces?.[0]?.oracle_id ?? "";

/** Testo della lista -> carte con oracle_id, più gli errori da correggere. */
export async function resolveDeckText(text: string): Promise<ResolvedDeck> {
  const { lines, errors } = parseDeckList(text);
  if (lines.length === 0) return { cards: [], cardRows: [], errors: errors.length ? errors : ["Nessuna carta nella lista"] };
  const names = [...new Set(lines.map((l) => lookupName(l.name)))];
  const { found } = await sf.cardsByName(names);
  const byKey = new Map<string, ScryfallCard>();
  for (const c of found) {
    byKey.set(normalizeName(c.name), c);
    for (const f of (c.card_faces ?? []) as Array<{ name?: string }>) if (f.name) byKey.set(normalizeName(f.name), c);
  }
  const now = new Date().toISOString();
  const rows = new Map<string, CardRow>();
  const cards: ResolvedDeck["cards"] = [];
  for (const l of lines) {
    const c = byKey.get(normalizeName(l.name));
    if (!c) {
      errors.push(`Carta non trovata: "${l.name}"`);
      continue;
    }
    rows.set(c.id, toCardRow(c, now));
    cards.push({ oracleId: oracleOf(c), name: c.name, quantity: l.quantity, board: l.board });
  }
  return { cards, cardRows: [...rows.values()], errors };
}

/** Scarica tutte le stampe delle carte dei mazzi che non le hanno (o sono vecchie di 7 giorni). */
let running: Promise<number> | null = null;
const listeners = new Set<(done: number, total: number, name: string) => void>();

/** Un solo aggiornamento alla volta: chi lo chiede mentre è in corso aspetta quello. */
export function syncPrintings(onProgress: (done: number, total: number, name: string) => void): Promise<number> {
  listeners.add(onProgress);
  running ??= doSync((d, t, n) => listeners.forEach((l) => l(d, t, n))).finally(() => {
    running = null;
    listeners.clear();
  });
  return running;
}

async function doSync(onProgress: (done: number, total: number, name: string) => void): Promise<number> {
  const { cards } = await apiGet<{ cards: Array<{ oracleId: string; name: string }> }>("/api/decks/sync-needed");
  const now = new Date().toISOString();
  const day = now.slice(0, 10);
  for (const [i, c] of cards.entries()) {
    onProgress(i, cards.length, c.name);
    const prints = await sf.printsByOracleId(c.oracleId);
    // Il Worker accetta al massimo 400 righe per richiesta.
    for (let k = 0; k < Math.max(prints.length, 1); k += 150) {
      const part = prints.slice(k, k + 150);
      const last = k + 150 >= prints.length;
      await apiPost("/api/cards/bulk", {
        cards: part.map((p) => toCardRow(p, now)),
        prices: part.map((p) => toPriceRow(p, day)),
        oracleIds: last ? [c.oracleId] : [],
      });
    }
  }
  onProgress(cards.length, cards.length, "");
  return cards.length;
}

/** Minimi Cardmarket per le stampe dei mazzi che non li hanno ancora (listino via Worker, letto qui). */
let lowRunning: Promise<number> | null = null;
let guideCache: { at: number; guide: Promise<Map<number, LowPrice>> } | null = null;

function priceGuide() {
  if (!guideCache || Date.now() - guideCache.at > 3600_000) {
    const guide = fetch("/api/cardmarket/price-guide").then(async (res) => {
      if (!res.ok) throw new Error(`listino Cardmarket non disponibile (${res.status})`);
      return indexGuide((await res.json()) as { priceGuides: GuideEntry[] });
    });
    guide.catch(() => (guideCache = null));
    guideCache = { at: Date.now(), guide };
  }
  return guideCache.guide;
}

export function syncLowPrices(onProgress: (msg: string | null) => void): Promise<number> {
  lowRunning ??= doSyncLow(onProgress).finally(() => (lowRunning = null));
  return lowRunning;
}

async function doSyncLow(onProgress: (msg: string | null) => void): Promise<number> {
  const { cards } = await apiGet<{ cards: Array<{ scryfallId: string; cardmarketId: number }> }>("/api/prices/low-needed");
  if (cards.length === 0) return 0;
  onProgress("Scarico i prezzi minimi da Cardmarket…");
  const guide = await priceGuide();
  const rows = cards.map((c) => ({ scryfallId: c.scryfallId, ...(guide.get(c.cardmarketId) ?? { eurLow: null, eurFoilLow: null }) }));
  for (let i = 0; i < rows.length; i += 300) {
    onProgress(`Salvo i prezzi minimi: ${Math.min(i + 300, rows.length)}/${rows.length}`);
    await apiPost("/api/prices/low", { rows: rows.slice(i, i + 300) });
  }
  onProgress(null);
  return rows.length;
}
