// Variazioni della collezione. Ogni variazione scrive anche un evento in
// collection_events, da cui nascono lo storico e l'export delta verso Manabox.

import type { CopyInput } from "../shared/api";
import type { CardRow, PriceRow } from "../shared/scryfall";

export class StockError extends Error {
  constructor(
    message: string,
    readonly status: 400 | 404 | 409 | 502,
  ) {
    super(message);
  }
}

const b = (v: boolean) => (v ? 1 : 0);

export function cardStatement(db: D1Database, c: CardRow) {
  return db
    .prepare(
      `INSERT INTO cards (scryfall_id, oracle_id, name, set_code, set_name, collector_number, released_at,
         lang, rarity, frame, full_art, finishes, reserved, type_line, image_uri, legalities, cardmarket_id, updated_at)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
       ON CONFLICT (scryfall_id) DO UPDATE SET
         oracle_id=excluded.oracle_id, name=excluded.name, set_name=excluded.set_name,
         frame=excluded.frame, full_art=excluded.full_art, finishes=excluded.finishes,
         reserved=excluded.reserved, type_line=excluded.type_line, image_uri=excluded.image_uri,
         legalities=excluded.legalities, updated_at=excluded.updated_at,
         cardmarket_id=COALESCE(excluded.cardmarket_id, cards.cardmarket_id)`,
    )
    .bind(
      c.scryfall_id, c.oracle_id, c.name, c.set_code, c.set_name, c.collector_number, c.released_at,
      c.lang, c.rarity, c.frame, c.full_art, c.finishes, c.reserved, c.type_line, c.image_uri,
      c.legalities, c.cardmarket_id ?? null, c.updated_at,
    );
}

export function priceStatement(db: D1Database, p: PriceRow) {
  return db
    .prepare(
      `INSERT INTO card_prices (scryfall_id, day, eur, eur_foil, usd) VALUES (?,?,?,?,?)
       ON CONFLICT (scryfall_id, day) DO UPDATE SET eur=excluded.eur, eur_foil=excluded.eur_foil, usd=excluded.usd`,
    )
    .bind(p.scryfall_id, p.day, p.eur, p.eur_foil, p.usd);
}

export interface EventMeta {
  kind: "manabox_import" | "manual_add" | "manual_remove" | "order_received" | "sale_shipped" | "adjust";
  refType: string | null;
  refId: number | null;
  /** Valorizzato quando la variazione è già presente in Manabox (non va riesportata). */
  exportId: number | null;
  now: string;
}

/** Aggiunge copie disponibili, fondendole con la riga identica se esiste. */
export function addCopyStatements(db: D1Database, i: CopyInput, meta: EventMeta) {
  const paidQty = i.paidPrice == null ? 0 : i.quantity;
  const paidTotal = i.paidPrice == null ? 0 : i.paidPrice * i.quantity;
  return [
    db
      .prepare(
        `INSERT INTO collection_items (scryfall_id, finish, condition, language, status, signed, altered, misprint,
           quantity, reference_price, paid_total, paid_qty, acquired_at)
         VALUES (?,?,?,?,'available',?,?,?,?,?,?,?,?)
         ON CONFLICT (scryfall_id, finish, condition, language, signed, altered, misprint, status) DO UPDATE SET
           reference_price = CASE
             WHEN collection_items.reference_price IS NULL THEN excluded.reference_price
             WHEN excluded.reference_price IS NULL THEN collection_items.reference_price
             ELSE (collection_items.reference_price * collection_items.quantity
                   + excluded.reference_price * excluded.quantity)
                  / (collection_items.quantity + excluded.quantity) END,
           paid_total = collection_items.paid_total + excluded.paid_total,
           paid_qty = collection_items.paid_qty + excluded.paid_qty,
           quantity = collection_items.quantity + excluded.quantity,
           acquired_at = COALESCE(collection_items.acquired_at, excluded.acquired_at)`,
      )
      .bind(
        i.scryfallId, i.finish, i.condition, i.language, b(i.signed), b(i.altered), b(i.misprint),
        i.quantity, i.referencePrice, paidTotal, paidQty, i.acquiredAt,
      ),
    db
      .prepare(
        `INSERT INTO collection_events (ts, kind, scryfall_id, finish, condition, language, signed, altered, misprint,
           delta, ref_type, ref_id, export_id)
         VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      )
      .bind(
        meta.now, meta.kind, i.scryfallId, i.finish, i.condition, i.language, b(i.signed), b(i.altered),
        b(i.misprint), i.quantity, meta.refType, meta.refId, meta.exportId,
      ),
  ];
}

/**
 * Toglie copie disponibili da una riga della collezione. Il prezzo pagato si
 * riduce in proporzione (non si sa quale copia è uscita).
 */
export async function removeCopies(db: D1Database, itemId: number, quantity: number, meta: EventMeta) {
  if (!Number.isInteger(quantity) || quantity <= 0) throw new StockError("Quantità non valida", 400);
  const item = await db
    .prepare("SELECT quantity, status FROM collection_items WHERE id = ?")
    .bind(itemId)
    .first<{ quantity: number; status: string }>();
  if (!item) throw new StockError("Carta non trovata in collezione", 404);
  if (item.status !== "available")
    throw new StockError("Copie riservate o prestate: chiudi prima la vendita o il prestito", 409);
  if (quantity > item.quantity)
    throw new StockError(`Ne possiedi solo ${item.quantity}`, 409);

  await db.batch([
    db
      .prepare(
        `INSERT INTO collection_events (ts, kind, scryfall_id, finish, condition, language, signed, altered, misprint,
           delta, ref_type, ref_id, export_id)
         SELECT ?, ?, scryfall_id, finish, condition, language, signed, altered, misprint, ?, ?, ?, ?
         FROM collection_items WHERE id = ?`,
      )
      .bind(meta.now, meta.kind, -quantity, meta.refType, meta.refId, meta.exportId, itemId),
    db
      .prepare(
        `UPDATE collection_items SET
           paid_total = CASE WHEN paid_qty > quantity - ?1
             THEN paid_total * (quantity - ?1) / paid_qty ELSE paid_total END,
           paid_qty = MIN(paid_qty, quantity - ?1),
           quantity = quantity - ?1
         WHERE id = ?2 AND quantity > ?1`,
      )
      .bind(quantity, itemId),
    db.prepare("DELETE FROM collection_items WHERE id = ? AND quantity = ?").bind(itemId, quantity),
  ]);
  return { remaining: item.quantity - quantity };
}

export type CopyStatus = "available" | "reserved" | "lent_out";

export interface ItemRow {
  id: number;
  scryfall_id: string;
  finish: string;
  condition: string;
  language: string;
  status: CopyStatus;
  signed: number;
  altered: number;
  misprint: number;
  quantity: number;
  reference_price: number | null;
  paid_total: number;
  paid_qty: number;
  acquired_at: string | null;
}

export interface CopyKey {
  scryfall_id: string;
  finish: string;
  condition: string;
  language: string;
  signed: number;
  altered: number;
  misprint: number;
}

export async function getItem(db: D1Database, id: number): Promise<ItemRow> {
  const row = await db.prepare("SELECT * FROM collection_items WHERE id = ?").bind(id).first<ItemRow>();
  if (!row) throw new StockError("Carta non trovata in collezione", 404);
  return row;
}

export async function getItemByKey(db: D1Database, k: CopyKey, status: CopyStatus): Promise<ItemRow | null> {
  return db
    .prepare(
      `SELECT * FROM collection_items WHERE scryfall_id = ? AND finish = ? AND condition = ? AND language = ?
         AND signed = ? AND altered = ? AND misprint = ? AND status = ?`,
    )
    .bind(k.scryfall_id, k.finish, k.condition, k.language, k.signed, k.altered, k.misprint, status)
    .first<ItemRow>();
}

/** Quota del prezzo pagato che segue `qty` copie su `row.quantity`. */
function paidShare(row: ItemRow, qty: number) {
  const paidQty = Math.floor((row.paid_qty * qty) / row.quantity);
  const paidTotal = row.paid_qty === 0 ? 0 : Math.round((row.paid_total * paidQty) / row.paid_qty);
  return { paidQty, paidTotal };
}

/** Toglie `qty` copie da una riga (aggiorna o cancella), conservando la quota di prezzo pagato. */
function takeStatements(db: D1Database, row: ItemRow, qty: number) {
  const { paidQty, paidTotal } = paidShare(row, qty);
  return qty === row.quantity
    ? [db.prepare("DELETE FROM collection_items WHERE id = ?").bind(row.id)]
    : [
        db
          .prepare(
            "UPDATE collection_items SET quantity = quantity - ?, paid_qty = paid_qty - ?, paid_total = paid_total - ? WHERE id = ?",
          )
          .bind(qty, paidQty, paidTotal, row.id),
      ];
}

/**
 * Sposta copie tra stati (disponibile, riservata, prestata). La proprietà non cambia:
 * nessun evento, nessun export verso Manabox.
 */
export function moveStatements(db: D1Database, row: ItemRow, qty: number, to: CopyStatus) {
  if (!Number.isInteger(qty) || qty <= 0) throw new StockError("Quantità non valida", 400);
  if (qty > row.quantity) throw new StockError(`Ne hai solo ${row.quantity} in questo stato`, 409);
  if (to === row.status) throw new StockError("Le copie sono già in questo stato", 409);
  const { paidQty, paidTotal } = paidShare(row, qty);
  return [
    ...takeStatements(db, row, qty),
    db
      .prepare(
        `INSERT INTO collection_items (scryfall_id, finish, condition, language, status, signed, altered, misprint,
           quantity, reference_price, paid_total, paid_qty, acquired_at)
         VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)
         ON CONFLICT (scryfall_id, finish, condition, language, signed, altered, misprint, status) DO UPDATE SET
           quantity = collection_items.quantity + excluded.quantity,
           paid_total = collection_items.paid_total + excluded.paid_total,
           paid_qty = collection_items.paid_qty + excluded.paid_qty,
           reference_price = COALESCE(collection_items.reference_price, excluded.reference_price)`,
      )
      .bind(
        row.scryfall_id, row.finish, row.condition, row.language, to, row.signed, row.altered, row.misprint,
        qty, row.reference_price, paidTotal, paidQty, row.acquired_at,
      ),
  ];
}

/** Le copie escono dalla collezione (es. vendita spedita): evento negativo, da riportare in Manabox. */
export function dropStatements(db: D1Database, row: ItemRow, qty: number, meta: EventMeta) {
  if (qty > row.quantity) throw new StockError(`Ne hai solo ${row.quantity}`, 409);
  return [
    db
      .prepare(
        `INSERT INTO collection_events (ts, kind, scryfall_id, finish, condition, language, signed, altered, misprint,
           delta, ref_type, ref_id, export_id)
         VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      )
      .bind(
        meta.now, meta.kind, row.scryfall_id, row.finish, row.condition, row.language, row.signed, row.altered,
        row.misprint, -qty, meta.refType, meta.refId, meta.exportId,
      ),
    ...takeStatements(db, row, qty),
  ];
}
