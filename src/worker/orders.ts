// Ordini in arrivo. La spesa entra nel budget all'ordine, non alla consegna.
// Gli ordini importati da Manabox ("in arrivo") restano fuori dal budget.

import type { Finish } from "../shared/editions";
import type { CardRow, PriceRow } from "../shared/scryfall";
import { ENVELOPES, type Envelope } from "./budget";
import { addCopyStatements, cardStatement, priceStatement, StockError } from "./stock";

export type OrderStatus = "ordered" | "shipped" | "received" | "problem" | "cancelled";

export interface OrderItemInput {
  card: CardRow;
  price: PriceRow | null;
  finish: Finish;
  condition: string;
  language: string;
  quantity: number;
  unitPrice: number;
}

export interface OrderInput {
  source: string;
  orderedAt: string; // YYYY-MM-DD
  envelope: Envelope;
  shippingCost: number;
  trackingCode?: string | null;
  notes?: string | null;
  items: OrderItemInput[];
}

/** Ricalcola il movimento di budget dell'ordine (un solo movimento per ordine). */
function ledgerSync(db: D1Database, orderId: number, ts: string) {
  return [
    db.prepare("DELETE FROM ledger_entries WHERE ref_type = 'order' AND ref_id = ?").bind(orderId),
    db
      .prepare(
        `INSERT INTO ledger_entries (ts, month, kind, envelope, amount, ref_type, ref_id, note)
         SELECT ?, substr(o.ordered_at, 1, 7), 'purchase', o.envelope,
           -(COALESCE((SELECT SUM(quantity * unit_price) FROM order_items WHERE order_id = o.id), 0) + o.shipping_cost),
           'order', o.id, 'Ordine: ' || o.source
         FROM orders o WHERE o.id = ? AND o.status <> 'cancelled' AND o.import_id IS NULL`,
      )
      .bind(ts, orderId),
  ];
}

function validateItem(i: OrderItemInput) {
  if (!Number.isInteger(i.quantity) || i.quantity <= 0) throw new StockError("Quantità non valida", 400);
  if (!Number.isInteger(i.unitPrice) || i.unitPrice < 0) throw new StockError("Prezzo non valido", 400);
  if (!["nonfoil", "foil", "etched"].includes(i.finish)) throw new StockError("Finitura non valida", 400);
}

function itemStatements(db: D1Database, orderId: number, i: OrderItemInput) {
  return [
    cardStatement(db, i.card),
    ...(i.price ? [priceStatement(db, i.price)] : []),
    db
      .prepare(
        `INSERT INTO order_items (order_id, scryfall_id, finish, condition, language, quantity, unit_price)
         VALUES (?,?,?,?,?,?,?)`,
      )
      .bind(orderId, i.card.scryfall_id, i.finish, i.condition, i.language, i.quantity, i.unitPrice),
  ];
}

export async function createOrder(db: D1Database, o: OrderInput, ts: string): Promise<number> {
  if (!o.source.trim()) throw new StockError("Indica dove hai comprato", 400);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(o.orderedAt)) throw new StockError("Data non valida", 400);
  if (!ENVELOPES.includes(o.envelope)) throw new StockError("Busta non valida", 400);
  if (!Number.isInteger(o.shippingCost) || o.shippingCost < 0) throw new StockError("Spedizione non valida", 400);
  if (o.items.length === 0) throw new StockError("L'ordine non ha carte", 400);
  o.items.forEach(validateItem);

  const created = await db
    .prepare(
      `INSERT INTO orders (source, ordered_at, status, shipping_cost, tracking_code, envelope, notes)
       VALUES (?, ?, 'ordered', ?, ?, ?, ?) RETURNING id`,
    )
    .bind(o.source.trim(), o.orderedAt, o.shippingCost, o.trackingCode ?? null, o.envelope, o.notes ?? null)
    .first<{ id: number }>();
  const id = created!.id;
  try {
    await db.batch([...o.items.flatMap((i) => itemStatements(db, id, i)), ...ledgerSync(db, id, ts)]);
  } catch (e) {
    await db.prepare("DELETE FROM orders WHERE id = ?").bind(id).run();
    throw e;
  }
  return id;
}

async function getOrderRow(db: D1Database, id: number) {
  const o = await db
    .prepare(
      `SELECT id, status, import_id AS importId,
         (SELECT COALESCE(SUM(received_qty), 0) FROM order_items WHERE order_id = orders.id) AS received
       FROM orders WHERE id = ?`,
    )
    .bind(id)
    .first<{ id: number; status: OrderStatus; importId: number | null; received: number }>();
  if (!o) throw new StockError("Ordine inesistente", 404);
  return o;
}

export interface OrderPatch {
  status?: "ordered" | "shipped" | "problem" | "cancelled";
  source?: string;
  orderedAt?: string;
  envelope?: Envelope;
  shippingCost?: number;
  trackingCode?: string | null;
  notes?: string | null;
}

export async function updateOrder(db: D1Database, id: number, p: OrderPatch, ts: string) {
  const o = await getOrderRow(db, id);
  if (p.status) {
    if (!["ordered", "shipped", "problem", "cancelled"].includes(p.status)) throw new StockError("Stato non valido", 400);
    if (o.status === "received") throw new StockError("Ordine già ricevuto per intero", 409);
    if (p.status === "cancelled" && o.received > 0)
      throw new StockError("Alcune carte sono già arrivate: togli quelle non arrivate invece di annullare", 409);
  }
  if (p.envelope && !ENVELOPES.includes(p.envelope)) throw new StockError("Busta non valida", 400);
  if (p.orderedAt && !/^\d{4}-\d{2}-\d{2}$/.test(p.orderedAt)) throw new StockError("Data non valida", 400);
  if (p.shippingCost !== undefined && (!Number.isInteger(p.shippingCost) || p.shippingCost < 0))
    throw new StockError("Spedizione non valida", 400);

  const fields: Array<[string, unknown]> = [];
  if (p.status) fields.push(["status", p.status]);
  if (p.source !== undefined) fields.push(["source", p.source.trim()]);
  if (p.orderedAt) fields.push(["ordered_at", p.orderedAt]);
  if (p.envelope) fields.push(["envelope", p.envelope]);
  if (p.shippingCost !== undefined) fields.push(["shipping_cost", p.shippingCost]);
  if (p.trackingCode !== undefined) fields.push(["tracking_code", p.trackingCode]);
  if (p.notes !== undefined) fields.push(["notes", p.notes]);
  if (fields.length === 0) return;
  await db.batch([
    db
      .prepare(`UPDATE orders SET ${fields.map(([k]) => `${k} = ?`).join(", ")} WHERE id = ?`)
      .bind(...fields.map(([, v]) => v), id),
    ...ledgerSync(db, id, ts),
  ]);
}

export async function addOrderItems(db: D1Database, id: number, items: OrderItemInput[], ts: string) {
  const o = await getOrderRow(db, id);
  if (o.status === "cancelled" || o.status === "received") throw new StockError("Ordine chiuso", 409);
  items.forEach(validateItem);
  await db.batch([
    ...items.flatMap((i) => itemStatements(db, id, i)),
    db.prepare("UPDATE orders SET status = 'ordered' WHERE id = ? AND status = 'received'").bind(id),
    ...ledgerSync(db, id, ts),
  ]);
}

/** Toglie una riga non ancora arrivata (es. carta mancante e rimborsata). */
export async function removeOrderItem(db: D1Database, orderId: number, itemId: number, ts: string) {
  const it = await db
    .prepare("SELECT received_qty, quantity FROM order_items WHERE id = ? AND order_id = ?")
    .bind(itemId, orderId)
    .first<{ received_qty: number; quantity: number }>();
  if (!it) throw new StockError("Riga inesistente", 404);
  await db.batch([
    it.received_qty > 0
      ? // Arrivata in parte: resta solo la parte ricevuta.
        db.prepare("UPDATE order_items SET quantity = received_qty WHERE id = ?").bind(itemId)
      : db.prepare("DELETE FROM order_items WHERE id = ?").bind(itemId),
    ...statusAfterReceipt(db, orderId),
    ...ledgerSync(db, orderId, ts),
  ]);
}

function statusAfterReceipt(db: D1Database, orderId: number) {
  return [
    db
      .prepare(
        `UPDATE orders SET status = 'received'
         WHERE id = ? AND status <> 'cancelled'
           AND EXISTS (SELECT 1 FROM order_items WHERE order_id = orders.id)
           AND NOT EXISTS (SELECT 1 FROM order_items WHERE order_id = orders.id AND received_qty < quantity)`,
      )
      .bind(orderId),
  ];
}

/** Registra l'arrivo delle carte: entrano in collezione col prezzo pagato. Senza `items`, arriva tutto. */
export async function receiveOrder(
  db: D1Database,
  orderId: number,
  items: Array<{ itemId: number; quantity: number }> | null,
  ts: string,
) {
  const o = await getOrderRow(db, orderId);
  if (o.status === "cancelled") throw new StockError("Ordine annullato", 409);
  const rows = await db
    .prepare(
      `SELECT id, scryfall_id, finish, condition, language, quantity, received_qty, unit_price, price_is_estimate
       FROM order_items WHERE order_id = ?`,
    )
    .bind(orderId)
    .all<{
      id: number; scryfall_id: string; finish: Finish; condition: string; language: string;
      quantity: number; received_qty: number; unit_price: number; price_is_estimate: number;
    }>();
  const byId = new Map(rows.results.map((r) => [r.id, r]));
  const wanted =
    items ??
    rows.results.filter((r) => r.received_qty < r.quantity).map((r) => ({ itemId: r.id, quantity: r.quantity - r.received_qty }));
  if (wanted.length === 0) throw new StockError("Niente da ricevere", 409);

  const stmts = wanted.flatMap(({ itemId, quantity }) => {
    const r = byId.get(itemId);
    if (!r) throw new StockError("Riga inesistente", 404);
    if (!Number.isInteger(quantity) || quantity <= 0 || quantity > r.quantity - r.received_qty)
      throw new StockError(`Quantità non valida per la riga ${itemId}`, 400);
    const estimate = r.price_is_estimate === 1;
    return [
      ...addCopyStatements(
        db,
        {
          scryfallId: r.scryfall_id, finish: r.finish, condition: r.condition, language: r.language,
          signed: false, altered: false, misprint: false, quantity,
          referencePrice: estimate ? r.unit_price : null,
          paidPrice: estimate ? null : r.unit_price,
          acquiredAt: ts,
        },
        { kind: "order_received", refType: "order", refId: orderId, exportId: null, now: ts },
      ),
      db.prepare("UPDATE order_items SET received_qty = received_qty + ? WHERE id = ?").bind(quantity, itemId),
    ];
  });
  await db.batch([...stmts, ...statusAfterReceipt(db, orderId)]);
}

export interface OrderSummary {
  id: number;
  source: string;
  orderedAt: string;
  status: OrderStatus;
  envelope: Envelope;
  shippingCost: number;
  trackingCode: string | null;
  notes: string | null;
  imported: boolean;
  cards: number;
  received: number;
  total: number; // carte + spedizione
}

const SUMMARY_SQL = `
  SELECT o.id, o.source, o.ordered_at AS orderedAt, o.status, o.envelope, o.shipping_cost AS shippingCost,
    o.tracking_code AS trackingCode, o.notes, o.import_id IS NOT NULL AS imported,
    COALESCE(SUM(oi.quantity), 0) AS cards, COALESCE(SUM(oi.received_qty), 0) AS received,
    COALESCE(SUM(oi.quantity * oi.unit_price), 0) + o.shipping_cost AS total
  FROM orders o LEFT JOIN order_items oi ON oi.order_id = o.id`;

export async function listOrders(db: D1Database, open: boolean): Promise<OrderSummary[]> {
  const res = await db
    .prepare(
      `${SUMMARY_SQL}
       ${open ? "WHERE o.status IN ('ordered','shipped','problem')" : ""}
       GROUP BY o.id ORDER BY o.ordered_at DESC, o.id DESC LIMIT 200`,
    )
    .all<OrderSummary>();
  return res.results.map((r) => ({ ...r, imported: Boolean(r.imported) }));
}

export async function getOrder(db: D1Database, id: number) {
  const [o, items] = await db.batch<Record<string, unknown>>([
    db.prepare(`${SUMMARY_SQL} WHERE o.id = ? GROUP BY o.id`).bind(id),
    db
      .prepare(
        `SELECT oi.id, oi.scryfall_id AS scryfallId, c.name, c.set_code AS setCode, c.collector_number AS collectorNumber,
           oi.finish, oi.condition, oi.language, oi.quantity, oi.received_qty AS received,
           oi.unit_price AS unitPrice, oi.price_is_estimate AS priceIsEstimate, c.image_uri AS imageUri
         FROM order_items oi JOIN cards c ON c.scryfall_id = oi.scryfall_id
         WHERE oi.order_id = ? ORDER BY c.name`,
      )
      .bind(id),
  ]);
  const order = o!.results[0] as unknown as OrderSummary | undefined;
  if (!order) throw new StockError("Ordine inesistente", 404);
  return { ...order, imported: Boolean(order.imported), items: items!.results };
}
