// Import da Manabox a blocchi. Il browser legge il CSV e interroga Scryfall;
// qui si scrive soltanto nel database, con un'unica batch D1 per blocco
// (piano gratuito: 10 ms di CPU e 50 sottorichieste per invocazione).

import type { CopyInput, ImportChunk, ImportKind } from "../shared/api";
import type { CardRow, PriceRow } from "../shared/scryfall";

export class ImportError extends Error {
  constructor(
    message: string,
    readonly status: 400 | 404 | 409,
  ) {
    super(message);
  }
}

export async function startImport(
  db: D1Database,
  kind: ImportKind,
  filename: string | null,
  now: string,
): Promise<number> {
  if (kind === "baseline") {
    const row = await db.prepare("SELECT COUNT(*) AS n FROM collection_items").first<{ n: number }>();
    if ((row?.n ?? 0) > 0)
      throw new ImportError(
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

function cardStatement(db: D1Database, c: CardRow) {
  return db
    .prepare(
      `INSERT INTO cards (scryfall_id, oracle_id, name, set_code, set_name, collector_number, released_at,
         lang, rarity, frame, full_art, finishes, reserved, type_line, image_uri, legalities, updated_at)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
       ON CONFLICT (scryfall_id) DO UPDATE SET
         oracle_id=excluded.oracle_id, name=excluded.name, set_name=excluded.set_name,
         frame=excluded.frame, full_art=excluded.full_art, finishes=excluded.finishes,
         reserved=excluded.reserved, type_line=excluded.type_line, image_uri=excluded.image_uri,
         legalities=excluded.legalities, updated_at=excluded.updated_at`,
    )
    .bind(
      c.scryfall_id, c.oracle_id, c.name, c.set_code, c.set_name, c.collector_number, c.released_at,
      c.lang, c.rarity, c.frame, c.full_art, c.finishes, c.reserved, c.type_line, c.image_uri,
      c.legalities, c.updated_at,
    );
}

function priceStatement(db: D1Database, p: PriceRow) {
  return db
    .prepare(
      `INSERT INTO card_prices (scryfall_id, day, eur, eur_foil, usd) VALUES (?,?,?,?,?)
       ON CONFLICT (scryfall_id, day) DO UPDATE SET eur=excluded.eur, eur_foil=excluded.eur_foil, usd=excluded.usd`,
    )
    .bind(p.scryfall_id, p.day, p.eur, p.eur_foil, p.usd);
}

const b = (v: boolean) => (v ? 1 : 0);

/** Aggiunge copie in collezione (fonde con la riga esistente, prezzo medio ponderato). */
function collectionStatements(db: D1Database, i: CopyInput, importId: number, exportId: number | null, now: string) {
  return [
    db
      .prepare(
        `INSERT INTO collection_items (scryfall_id, finish, condition, language, status, signed, altered, misprint,
           quantity, purchase_price, acquired_at)
         VALUES (?,?,?,?,'available',?,?,?,?,?,?)
         ON CONFLICT (scryfall_id, finish, condition, language, signed, altered, misprint, status) DO UPDATE SET
           purchase_price = CASE
             WHEN collection_items.purchase_price IS NULL THEN excluded.purchase_price
             WHEN excluded.purchase_price IS NULL THEN collection_items.purchase_price
             ELSE (collection_items.purchase_price * collection_items.quantity
                   + excluded.purchase_price * excluded.quantity)
                  / (collection_items.quantity + excluded.quantity) END,
           quantity = collection_items.quantity + excluded.quantity,
           acquired_at = COALESCE(collection_items.acquired_at, excluded.acquired_at)`,
      )
      .bind(
        i.scryfallId, i.finish, i.condition, i.language, b(i.signed), b(i.altered), b(i.misprint),
        i.quantity, i.purchasePrice, i.acquiredAt,
      ),
    db
      .prepare(
        `INSERT INTO collection_events (ts, kind, scryfall_id, finish, condition, language, signed, altered, misprint,
           delta, ref_type, ref_id, export_id)
         VALUES (?, 'manabox_import', ?,?,?,?,?,?,?,?, 'import', ?, ?)`,
      )
      .bind(now, i.scryfallId, i.finish, i.condition, i.language, b(i.signed), b(i.altered), b(i.misprint),
        i.quantity, importId, exportId),
  ];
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
        `INSERT INTO order_items (order_id, scryfall_id, finish, condition, language, quantity, unit_price)
         VALUES ((SELECT id FROM orders WHERE import_id = ? AND ordered_at = ?), ?,?,?,?,?,?)`,
      )
      .bind(importId, day, i.scryfallId, i.finish, i.condition, i.language, i.quantity, i.purchasePrice ?? 0),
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
  if (!imp) throw new ImportError("Import inesistente", 404);
  if (imp.done) return { applied: false };

  const known = new Set(chunk.cards.map((c) => c.scryfall_id));
  const unknown = chunk.items.filter((i) => !known.has(i.scryfallId));
  if (unknown.length)
    throw new ImportError(`Dati Scryfall mancanti per ${unknown.length} carte del blocco`, 400);

  const stmts = [
    ...chunk.cards.map((c) => cardStatement(db, c)),
    ...chunk.prices.map((p) => priceStatement(db, p)),
    ...chunk.items.flatMap((i) =>
      imp.kind === "incoming"
        ? incomingStatements(db, i, importId)
        : collectionStatements(db, i, importId, imp.export_id, now),
    ),
    db
      .prepare("INSERT INTO import_chunks (import_id, chunk_index, rows) VALUES (?,?,?)")
      .bind(importId, chunkIndex, chunk.items.length),
  ];
  await db.batch(stmts); // transazione unica: o tutto o niente
  return { applied: true };
}
