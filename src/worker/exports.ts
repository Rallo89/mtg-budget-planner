// Export verso Manabox. Il Worker restituisce righe JSON; il CSV lo genera il browser
// (meno CPU sul piano gratuito). L'export delta è in due fasi: anteprima, poi conferma.

import type { ExportItem } from "../shared/manabox";

const ROW = `c.name, c.set_code AS setCode, c.set_name AS setName, c.collector_number AS collectorNumber,
  c.rarity, %KEY%.scryfall_id AS scryfallId, %KEY%.finish, %KEY%.condition, %KEY%.language,
  %KEY%.signed, %KEY%.altered, %KEY%.misprint`;

interface DbRow extends Omit<ExportItem, "signed" | "altered" | "misprint" | "finish"> {
  finish: ExportItem["finish"];
  signed: number;
  altered: number;
  misprint: number;
}

const toItem = (r: DbRow): ExportItem => ({
  ...r,
  signed: r.signed === 1,
  altered: r.altered === 1,
  misprint: r.misprint === 1,
});

/** Collezione completa (tutte le copie fisicamente possedute, anche riservate o prestate). */
export async function fullExport(db: D1Database): Promise<ExportItem[]> {
  const res = await db
    .prepare(
      `SELECT ${ROW.replaceAll("%KEY%", "ci")}, SUM(ci.quantity) AS quantity,
         MAX(ci.reference_price) AS purchasePrice, MIN(ci.acquired_at) AS added
       FROM collection_items ci JOIN cards c ON c.scryfall_id = ci.scryfall_id
       GROUP BY ci.scryfall_id, ci.finish, ci.condition, ci.language, ci.signed, ci.altered, ci.misprint
       ORDER BY c.name`,
    )
    .all<DbRow>();
  return res.results.map(toItem);
}

export interface DeltaPreview {
  upToEventId: number | null; // da passare alla conferma
  added: ExportItem[];
  removed: ExportItem[];
}

/** Variazioni non ancora esportate, sommate per copia identica. */
export async function deltaPreview(db: D1Database): Promise<DeltaPreview> {
  const [max, rows] = await db.batch<Record<string, unknown>>([
    db.prepare("SELECT MAX(id) AS id FROM collection_events WHERE export_id IS NULL"),
    db.prepare(
      `SELECT ${ROW.replaceAll("%KEY%", "e")}, SUM(e.delta) AS quantity, NULL AS purchasePrice, NULL AS added
       FROM collection_events e JOIN cards c ON c.scryfall_id = e.scryfall_id
       WHERE e.export_id IS NULL
       GROUP BY e.scryfall_id, e.finish, e.condition, e.language, e.signed, e.altered, e.misprint
       HAVING SUM(e.delta) <> 0
       ORDER BY c.name`,
    ),
  ]);
  const items = (rows!.results as unknown as DbRow[]).map(toItem);
  return {
    upToEventId: (max!.results[0]?.id as number | null) ?? null,
    added: items.filter((i) => i.quantity > 0),
    removed: items.filter((i) => i.quantity < 0).map((i) => ({ ...i, quantity: -i.quantity })),
  };
}

/** Segna come esportate le variazioni fino all'evento indicato. */
export async function confirmDelta(db: D1Database, upToEventId: number, now: string): Promise<number> {
  const ex = await db
    .prepare("INSERT INTO manabox_exports (ts, kind) VALUES (?, 'delta') RETURNING id")
    .bind(now)
    .first<{ id: number }>();
  await db
    .prepare("UPDATE collection_events SET export_id = ? WHERE export_id IS NULL AND id <= ?")
    .bind(ex!.id, upToEventId)
    .run();
  return ex!.id;
}
