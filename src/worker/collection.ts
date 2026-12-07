// Letture della collezione.

import type { CollectionEntry, CollectionSummary } from "../shared/api";

// Prezzo unitario per la finitura posseduta (foil/etched -> eur_foil, con ripiego su eur).
const UNIT_PRICE = `CASE WHEN ci.finish = 'nonfoil' THEN lp.eur ELSE COALESCE(lp.eur_foil, lp.eur) END`;

export async function collectionSummary(db: D1Database): Promise<CollectionSummary> {
  const [coll, incoming, day] = await db.batch<Record<string, number | string | null>>([
    db.prepare(
      `SELECT COUNT(*) AS entries, COALESCE(SUM(ci.quantity), 0) AS copies,
         COALESCE(SUM(ci.quantity * ${UNIT_PRICE}), 0) AS value,
         COALESCE(SUM(CASE WHEN ${UNIT_PRICE} IS NULL THEN ci.quantity ELSE 0 END), 0) AS unpriced
       FROM collection_items ci LEFT JOIN latest_prices lp ON lp.scryfall_id = ci.scryfall_id
       WHERE ci.status <> 'reserved'  -- le riservate sono già vendute`,
    ),
    db.prepare(
      `SELECT COALESCE(SUM(oi.quantity - oi.received_qty), 0) AS copies,
         COALESCE(SUM((oi.quantity - oi.received_qty) * oi.unit_price), 0) AS cost
       FROM order_items oi JOIN orders o ON o.id = oi.order_id
       WHERE o.status IN ('ordered','shipped','problem')`,
    ),
    db.prepare("SELECT MAX(day) AS day FROM card_prices"),
  ]);
  const c = coll!.results[0]!;
  const i = incoming!.results[0]!;
  return {
    entries: Number(c.entries),
    copies: Number(c.copies),
    value: Math.round(Number(c.value)),
    unpriced: Number(c.unpriced),
    incomingCopies: Number(i.copies),
    incomingCost: Number(i.cost),
    lastPriceDay: (day!.results[0]?.day as string | null) ?? null,
  };
}

export type CollectionSort = "value" | "name" | "recent";

export async function listCollection(
  db: D1Database,
  opts: { q?: string; sort?: CollectionSort; limit?: number; offset?: number },
): Promise<CollectionEntry[]> {
  const order =
    opts.sort === "name"
      ? "c.name ASC"
      : opts.sort === "recent"
        ? "ci.acquired_at DESC, ci.id DESC"
        : `${UNIT_PRICE} * ci.quantity DESC NULLS LAST, c.name ASC`;
  const where = opts.q ? "WHERE c.name LIKE ?1" : "";
  const stmt = db
    .prepare(
      `SELECT ci.id, ci.scryfall_id AS scryfallId, c.name, c.set_code AS setCode, c.set_name AS setName,
         c.collector_number AS collectorNumber, ci.finish, ci.condition, ci.language, ci.status, ci.quantity,
         CASE WHEN ci.paid_qty > 0 THEN ci.paid_total / ci.paid_qty END AS paidPrice,
         ci.reference_price AS referencePrice, ci.signed, ci.altered, ci.misprint,
         ${UNIT_PRICE} AS price, c.image_uri AS imageUri
       FROM collection_items ci
       JOIN cards c ON c.scryfall_id = ci.scryfall_id
       LEFT JOIN latest_prices lp ON lp.scryfall_id = ci.scryfall_id
       ${where}
       ORDER BY ${order}
       LIMIT ${Math.min(opts.limit ?? 50, 200)} OFFSET ${Math.max(opts.offset ?? 0, 0)}`,
    );
  const res = await (opts.q ? stmt.bind(`%${opts.q}%`) : stmt).all<CollectionEntry>();
  return res.results;
}
