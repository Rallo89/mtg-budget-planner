// Vendite in uscita. Alla vendita le copie diventano "riservate" e il netto entra
// nel budget; alla spedizione escono dalla collezione (e vanno tolte da Manabox).

import { ENVELOPES, type Envelope } from "./budget";
import { dropStatements, getItem, getItemByKey, moveStatements, StockError, type ItemRow } from "./stock";

export interface SaleInput {
  channel: string;
  soldAt: string; // YYYY-MM-DD
  envelope: Envelope;
  fees: number;
  shippingCost: number;
  notes?: string | null;
  items: Array<{ itemId: number; quantity: number; unitPrice: number }>;
}

function ledgerSync(db: D1Database, saleId: number, ts: string) {
  return [
    db.prepare("DELETE FROM ledger_entries WHERE ref_type = 'sale' AND ref_id = ?").bind(saleId),
    db
      .prepare(
        `INSERT INTO ledger_entries (ts, month, kind, envelope, amount, ref_type, ref_id, note)
         SELECT ?, substr(s.sold_at, 1, 7), 'sale', s.envelope,
           COALESCE((SELECT SUM(quantity * unit_price) FROM sale_items WHERE sale_id = s.id), 0) - s.fees - s.shipping_cost,
           'sale', s.id, 'Vendita: ' || s.channel
         FROM sales s WHERE s.id = ? AND s.status <> 'cancelled'`,
      )
      .bind(ts, saleId),
  ];
}

export async function createSale(db: D1Database, s: SaleInput, ts: string): Promise<number> {
  if (!s.channel.trim()) throw new StockError("Indica dove hai venduto", 400);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s.soldAt)) throw new StockError("Data non valida", 400);
  if (!ENVELOPES.includes(s.envelope)) throw new StockError("Busta non valida", 400);
  for (const v of [s.fees, s.shippingCost])
    if (!Number.isInteger(v) || v < 0) throw new StockError("Commissioni o spedizione non valide", 400);
  if (s.items.length === 0) throw new StockError("La vendita non ha carte", 400);

  // Righe di collezione coinvolte, con la quantità totale richiesta per ciascuna.
  const rows = new Map<number, ItemRow>();
  const wanted = new Map<number, number>();
  for (const it of s.items) {
    if (wanted.has(it.itemId)) throw new StockError("La stessa carta compare due volte nella vendita", 400);
    if (!Number.isInteger(it.unitPrice) || it.unitPrice < 0) throw new StockError("Prezzo non valido", 400);
    if (!rows.has(it.itemId)) rows.set(it.itemId, await getItem(db, it.itemId));
    if (rows.get(it.itemId)!.status !== "available") throw new StockError("Si vendono solo copie disponibili", 409);
    wanted.set(it.itemId, (wanted.get(it.itemId) ?? 0) + it.quantity);
  }
  const moves = [...wanted].flatMap(([id, q]) => moveStatements(db, rows.get(id)!, q, "reserved"));

  const created = await db
    .prepare(
      `INSERT INTO sales (channel, sold_at, status, fees, shipping_cost, envelope, notes)
       VALUES (?, ?, 'reserved', ?, ?, ?, ?) RETURNING id`,
    )
    .bind(s.channel.trim(), s.soldAt, s.fees, s.shippingCost, s.envelope, s.notes ?? null)
    .first<{ id: number }>();
  const id = created!.id;
  try {
    await db.batch([
      ...moves,
      ...s.items.map((it) => {
        const r = rows.get(it.itemId)!;
        return db
          .prepare(
            `INSERT INTO sale_items (sale_id, scryfall_id, finish, condition, language, signed, altered, misprint,
               quantity, unit_price) VALUES (?,?,?,?,?,?,?,?,?,?)`,
          )
          .bind(id, r.scryfall_id, r.finish, r.condition, r.language, r.signed, r.altered, r.misprint, it.quantity, it.unitPrice);
      }),
      ...ledgerSync(db, id, ts),
    ]);
  } catch (e) {
    await db.prepare("DELETE FROM sales WHERE id = ?").bind(id).run();
    throw e;
  }
  return id;
}

async function saleWithItems(db: D1Database, id: number) {
  const sale = await db.prepare("SELECT id, status FROM sales WHERE id = ?").bind(id).first<{ id: number; status: string }>();
  if (!sale) throw new StockError("Vendita inesistente", 404);
  const items = await db
    .prepare("SELECT scryfall_id, finish, condition, language, signed, altered, misprint, quantity FROM sale_items WHERE sale_id = ?")
    .bind(id)
    .all<ItemRow>();
  return { sale, items: items.results };
}

/** Spedita: le copie riservate escono dalla collezione. */
export async function shipSale(db: D1Database, id: number, ts: string) {
  const { sale, items } = await saleWithItems(db, id);
  if (sale.status !== "reserved") throw new StockError("La vendita non è in attesa di spedizione", 409);
  const stmts: D1PreparedStatement[] = [];
  for (const it of items) {
    const row = await getItemByKey(db, it, "reserved");
    if (!row || row.quantity < it.quantity) throw new StockError("Copie riservate non trovate in collezione", 409);
    stmts.push(...dropStatements(db, row, it.quantity, { kind: "sale_shipped", refType: "sale", refId: id, exportId: null, now: ts }));
  }
  await db.batch([...stmts, db.prepare("UPDATE sales SET status = 'shipped' WHERE id = ?").bind(id)]);
}

/** Annullata prima della spedizione: le copie tornano disponibili e il netto esce dal budget. */
export async function cancelSale(db: D1Database, id: number, ts: string) {
  const { sale, items } = await saleWithItems(db, id);
  if (sale.status !== "reserved") throw new StockError("Si annullano solo vendite non ancora spedite", 409);
  const stmts: D1PreparedStatement[] = [];
  for (const it of items) {
    const row = await getItemByKey(db, it, "reserved");
    if (!row || row.quantity < it.quantity) throw new StockError("Copie riservate non trovate in collezione", 409);
    stmts.push(...moveStatements(db, row, it.quantity, "available"));
  }
  await db.batch([
    ...stmts,
    db.prepare("UPDATE sales SET status = 'cancelled' WHERE id = ?").bind(id),
    ...ledgerSync(db, id, ts),
  ]);
}

export async function listSales(db: D1Database, open: boolean) {
  const res = await db
    .prepare(
      `SELECT s.id, s.channel, s.sold_at AS soldAt, s.status, s.envelope, s.fees, s.shipping_cost AS shippingCost, s.notes,
         COALESCE(SUM(si.quantity), 0) AS cards,
         COALESCE(SUM(si.quantity * si.unit_price), 0) AS gross,
         COALESCE(SUM(si.quantity * si.unit_price), 0) - s.fees - s.shipping_cost AS net,
         GROUP_CONCAT(si.quantity || '× ' || c.name, ', ') AS summary
       FROM sales s
       LEFT JOIN sale_items si ON si.sale_id = s.id
       LEFT JOIN cards c ON c.scryfall_id = si.scryfall_id
       ${open ? "WHERE s.status = 'reserved'" : ""}
       GROUP BY s.id ORDER BY s.sold_at DESC, s.id DESC LIMIT 200`,
    )
    .all();
  return res.results;
}
