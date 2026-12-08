// Mazzi e stampe delle carte che contengono.

import type { Format } from "../shared/editions";
import type { CardRow, PriceRow } from "../shared/scryfall";
import { cardStatement, priceStatement, StockError } from "./stock";

export interface DeckMeta {
  name: string;
  format: Format;
  status: "active" | "future" | "archived";
  priority: number;
  targetDate: string | null;
  notes?: string | null;
}

export interface DeckCardInput {
  oracleId: string;
  name: string;
  quantity: number;
  board: "main" | "side";
}

const FORMATS = ["standard", "pioneer", "modern", "legacy"];
const STATUSES = ["active", "future", "archived"];

function validateMeta(m: Partial<DeckMeta>, full: boolean) {
  if (full || m.name !== undefined) if (!m.name?.trim()) throw new StockError("Dai un nome al mazzo", 400);
  if (full || m.format !== undefined) if (!FORMATS.includes(m.format!)) throw new StockError("Formato non valido", 400);
  if (m.status !== undefined && !STATUSES.includes(m.status)) throw new StockError("Stato non valido", 400);
  if (m.priority !== undefined && (!Number.isInteger(m.priority) || m.priority < 1 || m.priority > 9))
    throw new StockError("Priorità da 1 a 9", 400);
  if (m.targetDate && !/^\d{4}-\d{2}-\d{2}$/.test(m.targetDate)) throw new StockError("Data non valida", 400);
}

function validateCards(cards: DeckCardInput[], cardRows: CardRow[]) {
  if (cards.length === 0) throw new StockError("La lista è vuota", 400);
  const known = new Set(cardRows.map((c) => c.oracle_id));
  for (const c of cards) {
    if (!Number.isInteger(c.quantity) || c.quantity <= 0) throw new StockError(`Quantità non valida per ${c.name}`, 400);
    if (!["main", "side"].includes(c.board)) throw new StockError("Sezione non valida", 400);
    if (!known.has(c.oracleId)) throw new StockError(`Dati Scryfall mancanti per ${c.name}`, 400);
  }
}

function cardsStatements(db: D1Database, deckId: number | string, cards: DeckCardInput[], cardRows: CardRow[]) {
  // Stessa carta e sezione su più righe: si sommano.
  const merged = new Map<string, DeckCardInput>();
  for (const c of cards) {
    const k = `${c.oracleId}|${c.board}`;
    const prev = merged.get(k);
    merged.set(k, prev ? { ...prev, quantity: prev.quantity + c.quantity } : c);
  }
  return [
    ...cardRows.map((r) => cardStatement(db, r)),
    ...[...merged.values()].map((c) =>
      typeof deckId === "number"
        ? db
            .prepare("INSERT INTO deck_cards (deck_id, oracle_id, card_name, board, quantity) VALUES (?,?,?,?,?)")
            .bind(deckId, c.oracleId, c.name, c.board, c.quantity)
        : db
            .prepare(
              `INSERT INTO deck_cards (deck_id, oracle_id, card_name, board, quantity)
               VALUES ((SELECT MAX(id) FROM decks), ?,?,?,?)`,
            )
            .bind(c.oracleId, c.name, c.board, c.quantity),
    ),
  ];
}

export async function createDeck(db: D1Database, meta: DeckMeta, cards: DeckCardInput[], cardRows: CardRow[], ts: string) {
  validateMeta(meta, true);
  validateCards(cards, cardRows);
  // Una sola batch (transazione): il mazzo appena creato è quello con l'id più alto.
  const res = await db.batch([
    db
      .prepare(
        `INSERT INTO decks (name, format, status, priority, target_date, notes, created_at)
         VALUES (?,?,?,?,?,?,?)`,
      )
      .bind(meta.name.trim(), meta.format, meta.status ?? "active", meta.priority ?? 3, meta.targetDate || null, meta.notes ?? null, ts),
    ...cardsStatements(db, "new", cards, cardRows),
    db.prepare("SELECT MAX(id) AS id FROM decks"),
  ]);
  return (res.at(-1)!.results[0] as { id: number }).id;
}

export async function updateDeck(db: D1Database, id: number, meta: Partial<DeckMeta>) {
  validateMeta(meta, false);
  const fields: Array<[string, unknown]> = [];
  if (meta.name !== undefined) fields.push(["name", meta.name.trim()]);
  if (meta.format !== undefined) fields.push(["format", meta.format]);
  if (meta.status !== undefined) fields.push(["status", meta.status]);
  if (meta.priority !== undefined) fields.push(["priority", meta.priority]);
  if (meta.targetDate !== undefined) fields.push(["target_date", meta.targetDate || null]);
  if (meta.notes !== undefined) fields.push(["notes", meta.notes]);
  const exists = await db.prepare("SELECT 1 AS ok FROM decks WHERE id = ?").bind(id).first();
  if (!exists) throw new StockError("Mazzo inesistente", 404);
  if (fields.length === 0) return;
  await db
    .prepare(`UPDATE decks SET ${fields.map(([k]) => `${k} = ?`).join(", ")} WHERE id = ?`)
    .bind(...fields.map(([, v]) => v), id)
    .run();
}

export async function replaceDeckCards(db: D1Database, id: number, cards: DeckCardInput[], cardRows: CardRow[]) {
  validateCards(cards, cardRows);
  const exists = await db.prepare("SELECT 1 AS ok FROM decks WHERE id = ?").bind(id).first();
  if (!exists) throw new StockError("Mazzo inesistente", 404);
  await db.batch([db.prepare("DELETE FROM deck_cards WHERE deck_id = ?").bind(id), ...cardsStatements(db, id, cards, cardRows)]);
}

export async function deleteDeck(db: D1Database, id: number) {
  await db.batch([
    db.prepare("DELETE FROM deck_cards WHERE deck_id = ?").bind(id),
    db.prepare("DELETE FROM decks WHERE id = ?").bind(id),
  ]);
}

export async function listDecks(db: D1Database) {
  const res = await db
    .prepare(
      `SELECT d.id, d.name, d.format, d.status, d.priority, d.target_date AS targetDate, d.notes,
         COALESCE(SUM(CASE WHEN dc.board = 'main' THEN dc.quantity END), 0) AS main,
         COALESCE(SUM(CASE WHEN dc.board = 'side' THEN dc.quantity END), 0) AS side
       FROM decks d LEFT JOIN deck_cards dc ON dc.deck_id = d.id
       GROUP BY d.id ORDER BY d.status = 'archived', d.status = 'future', d.priority, d.name`,
    )
    .all();
  return res.results;
}

export async function getDeck(db: D1Database, id: number) {
  const [d, cards] = await db.batch<Record<string, unknown>>([
    db.prepare("SELECT id, name, format, status, priority, target_date AS targetDate, notes FROM decks WHERE id = ?").bind(id),
    db
      .prepare(
        `SELECT oracle_id AS oracleId, card_name AS name, board, quantity FROM deck_cards
         WHERE deck_id = ? ORDER BY board, card_name`,
      )
      .bind(id),
  ]);
  const deck = d!.results[0];
  if (!deck) throw new StockError("Mazzo inesistente", 404);
  return { ...deck, cards: cards!.results };
}

/** Carte dei mazzi in uso di cui non conosciamo (o non aggiorniamo da 7 giorni) tutte le stampe. */
export async function syncNeeded(db: D1Database, ts: string): Promise<Array<{ oracleId: string; name: string }>> {
  const weekAgo = new Date(new Date(ts).getTime() - 7 * 86400_000).toISOString();
  const res = await db
    .prepare(
      `SELECT DISTINCT dc.oracle_id AS oracleId, dc.card_name AS name
       FROM deck_cards dc JOIN decks d ON d.id = dc.deck_id
       LEFT JOIN oracle_sync s ON s.oracle_id = dc.oracle_id
       WHERE d.status IN ('active','future') AND (s.synced_at IS NULL OR s.synced_at < ?)
         AND NOT EXISTS (SELECT 1 FROM cards c WHERE c.oracle_id = dc.oracle_id AND c.type_line LIKE 'Basic %')
       ORDER BY dc.card_name`,
    )
    .bind(weekAgo)
    .all<{ oracleId: string; name: string }>();
  return res.results;
}

export async function saveCardsBulk(db: D1Database, cards: CardRow[], prices: PriceRow[], oracleIds: string[], ts: string) {
  if (cards.length + prices.length > 400) throw new StockError("Troppi dati in una richiesta", 400);
  await db.batch([
    ...cards.map((c) => cardStatement(db, c)),
    ...prices.map((p) => priceStatement(db, p)),
    ...oracleIds.map((o) =>
      db
        .prepare("INSERT INTO oracle_sync (oracle_id, synced_at) VALUES (?, ?) ON CONFLICT (oracle_id) DO UPDATE SET synced_at = excluded.synced_at")
        .bind(o, ts),
    ),
  ]);
}
