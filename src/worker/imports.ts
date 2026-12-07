// Import da Manabox a blocchi. Il browser legge il CSV e interroga Scryfall;
// qui si scrive soltanto nel database, con un'unica batch D1 per blocco
// (piano gratuito: 10 ms di CPU e 50 sottorichieste per invocazione).

import type { CopyInput, ImportChunk, ImportKind } from "../shared/api";
import { addCopyStatements, cardStatement, priceStatement, StockError } from "./stock";


export async function startImport(
  db: D1Database,
  kind: ImportKind,
  filename: string | null,
  now: string,
): Promise<number> {
  if (kind === "baseline") {
    const row = await db.prepare("SELECT COUNT(*) AS n FROM collection_items").first<{ n: number }>();
    if ((row?.n ?? 0) > 0)
      throw new StockError(
        "La collezione non è vuota: l'import completo si fa una sola volta. Per aggiungere carte usa l'import di un lotto.",
        409,
      );
  }
  let exportId: number | null = null;
  if (kind !== "incoming") {
    // Le carte arrivano da Manabox: non vanno riesportate verso Manabox.
    const ex = await db
      .prepare("INSERT INTO manabox_exports (ts, kind) VALUES (?, 'in_manabox') RETURNING id")
      .bind(now)
      .first<{ id: number }>();
    exportId = ex!.id;
  }
  const imp = await db
    .prepare("INSERT INTO imports (ts, kind, filename, export_id) VALUES (?, ?, ?, ?) RETURNING id")
    .bind(now, kind, filename, exportId)
    .first<{ id: number }>();
  return imp!.id;
}

/** Carte ordinate e non ancora arrivate: un ordine per giorno di inserimento. */
function incomingStatements(db: D1Database, i: CopyInput, importId: number) {
  const day = (i.acquiredAt ?? "").slice(0, 10) || new Date().toISOString().slice(0, 10);
  return [
    db
      .prepare(
        `INSERT INTO orders (source, ordered_at, status, envelope, import_id, notes)
         SELECT 'Da Manabox (in arrivo)', ?, 'ordered', 'short', ?, 'Venditore e spedizione da completare'
         WHERE NOT EXISTS (SELECT 1 FROM orders WHERE import_id = ? AND ordered_at = ?)`,
      )
      .bind(day, importId, importId, day),
    db
      .prepare(
        `INSERT INTO order_items (order_id, scryfall_id, finish, condition, language, quantity, unit_price,
           price_is_estimate)
         VALUES ((SELECT id FROM orders WHERE import_id = ? AND ordered_at = ?), ?,?,?,?,?,?,?)`,
      )
      .bind(
        importId, day, i.scryfallId, i.finish, i.condition, i.language, i.quantity,
        i.paidPrice ?? i.referencePrice ?? 0, i.paidPrice == null ? 1 : 0,
      ),
  ];
}

export async function applyChunk(
  db: D1Database,
  importId: number,
  chunkIndex: number,
  chunk: ImportChunk,
  now: string,
): Promise<{ applied: boolean }> {
  const imp = await db
    .prepare(
      `SELECT kind, export_id,
         EXISTS (SELECT 1 FROM import_chunks WHERE import_id = imports.id AND chunk_index = ?) AS done
       FROM imports WHERE id = ?`,
    )
    .bind(chunkIndex, importId)
    .first<{ kind: ImportKind; export_id: number | null; done: number }>();
  if (!imp) throw new StockError("Import inesistente", 404);
  if (imp.done) return { applied: false };

  const known = new Set(chunk.cards.map((c) => c.scryfall_id));
  const unknown = chunk.items.filter((i) => !known.has(i.scryfallId));
  if (unknown.length)
    throw new StockError(`Dati Scryfall mancanti per ${unknown.length} carte del blocco`, 400);

  const stmts = [
    ...chunk.cards.map((c) => cardStatement(db, c)),
    ...chunk.prices.map((p) => priceStatement(db, p)),
    ...chunk.items.flatMap((i) =>
      imp.kind === "incoming"
        ? incomingStatements(db, i, importId)
        : addCopyStatements(db, i, {
            kind: "manabox_import",
            refType: "import",
            refId: importId,
            exportId: imp.export_id,
            now,
          }),
    ),
    db
      .prepare("INSERT INTO import_chunks (import_id, chunk_index, rows) VALUES (?,?,?)")
      .bind(importId, chunkIndex, chunk.items.length),
  ];
  await db.batch(stmts); // transazione unica: o tutto o niente
  return { applied: true };
}
