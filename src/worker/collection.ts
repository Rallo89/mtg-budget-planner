// Letture della collezione.

import type { CollectionEntry, CollectionSummary } from "../shared/api";

// Prezzo unitario per la finitura posseduta (foil/etched -> eur_foil, con ripiego su eur).
const priceFor = (alias: string) => `CASE WHEN ${alias}.finish = 'nonfoil' THEN lp.eur ELSE COALESCE(lp.eur_foil, lp.eur) END`;
const UNIT_PRICE = priceFor("ci");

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
export type CollectionView = "owned" | "incoming" | "all";

// Copie in collezione (le riservate sono vendute in attesa di spedizione, restano visibili).
const OWNED = `SELECT ci.id, ci.scryfall_id AS scryfallId, c.name, c.set_code AS setCode, c.set_name AS setName,
    c.collector_number AS collectorNumber, ci.finish, ci.condition, ci.language, ci.status, ci.quantity,
    CASE WHEN ci.paid_qty > 0 THEN ci.paid_total / ci.paid_qty END AS paidPrice,
    ci.reference_price AS referencePrice, ci.signed, ci.altered, ci.misprint,
    ${UNIT_PRICE} AS price, c.image_uri AS imageUri,
    NULL AS orderId, NULL AS orderSource, NULL AS orderedAt, ci.acquired_at AS sortDate
  FROM collection_items ci
  JOIN cards c ON c.scryfall_id = ci.scryfall_id
  LEFT JOIN latest_prices lp ON lp.scryfall_id = ci.scryfall_id`;

// Copie ordinate e non ancora arrivate. L'id è negativo per non confondersi con le righe di collezione.
const INCOMING = `SELECT -oi.id AS id, oi.scryfall_id AS scryfallId, c.name, c.set_code AS setCode, c.set_name AS setName,
    c.collector_number AS collectorNumber, oi.finish, oi.condition, oi.language, 'incoming' AS status,
    oi.quantity - oi.received_qty AS quantity,
    CASE WHEN oi.price_is_estimate = 0 THEN oi.unit_price END AS paidPrice,
    CASE WHEN oi.price_is_estimate = 1 THEN oi.unit_price END AS referencePrice, 0 AS signed, 0 AS altered, 0 AS misprint,
    ${priceFor("oi")} AS price, c.image_uri AS imageUri,
    o.id AS orderId, o.source AS orderSource, o.ordered_at AS orderedAt, o.ordered_at AS sortDate
  FROM order_items oi
  JOIN orders o ON o.id = oi.order_id
  JOIN cards c ON c.scryfall_id = oi.scryfall_id
  LEFT JOIN latest_prices lp ON lp.scryfall_id = oi.scryfall_id
  WHERE o.status IN ('ordered','shipped','problem') AND oi.quantity > oi.received_qty`;

export async function listCollection(
  db: D1Database,
  opts: { q?: string; sort?: CollectionSort; view?: CollectionView; limit?: number; offset?: number },
): Promise<CollectionEntry[]> {
  const source = opts.view === "incoming" ? INCOMING : opts.view === "all" ? `${OWNED} UNION ALL ${INCOMING}` : OWNED;
  const order =
    opts.sort === "name"
      ? "name ASC"
      : opts.sort === "recent"
        ? "sortDate DESC, id DESC"
        : "price * quantity DESC NULLS LAST, name ASC";
  const where = opts.q ? "WHERE name LIKE ?1" : "";
  const stmt = db.prepare(
    `SELECT * FROM (${source}) ${where}
     ORDER BY ${order}
     LIMIT ${Math.min(opts.limit ?? 50, 200)} OFFSET ${Math.max(opts.offset ?? 0, 0)}`,
  );
  const res = await (opts.q ? stmt.bind(`%${opts.q}%`) : stmt).all<CollectionEntry>();
  return res.results;
}
