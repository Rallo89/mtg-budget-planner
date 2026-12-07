// Prestiti. In uscita: la copia resta tua ma non è disponibile.
// In entrata: la carta non è tua (non entra in collezione) ma coprirà i mazzi.

import type { Finish } from "../shared/editions";
import type { CardRow } from "../shared/scryfall";
import { cardStatement, getItem, getItemByKey, moveStatements, StockError, type ItemRow } from "./stock";

const validDate = (d: string | null | undefined) => d == null || d === "" || /^\d{4}-\d{2}-\d{2}$/.test(d);

export async function lendOut(
  db: D1Database,
  l: { itemId: number; quantity: number; person: string; startedAt: string; dueAt?: string | null; notes?: string | null },
): Promise<void> {
  if (!l.person.trim()) throw new StockError("Indica a chi presti la carta", 400);
  if (!validDate(l.startedAt) || !validDate(l.dueAt)) throw new StockError("Data non valida", 400);
  const row = await getItem(db, l.itemId);
  if (row.status !== "available") throw new StockError("Si prestano solo copie disponibili", 409);
  await db.batch([
    ...moveStatements(db, row, l.quantity, "lent_out"),
    db
      .prepare(
        `INSERT INTO loans (direction, person, scryfall_id, finish, condition, language, signed, altered, misprint,
           quantity, started_at, due_at, notes) VALUES ('out',?,?,?,?,?,?,?,?,?,?,?,?)`,
      )
      .bind(
        l.person.trim(), row.scryfall_id, row.finish, row.condition, row.language, row.signed, row.altered, row.misprint,
        l.quantity, l.startedAt, l.dueAt || null, l.notes ?? null,
      ),
  ]);
}

export async function borrowIn(
  db: D1Database,
  l: { card: CardRow; finish?: Finish; quantity: number; person: string; startedAt: string; dueAt?: string | null; notes?: string | null },
): Promise<void> {
  if (!l.person.trim()) throw new StockError("Indica chi ti presta la carta", 400);
  if (!Number.isInteger(l.quantity) || l.quantity <= 0) throw new StockError("Quantità non valida", 400);
  if (!validDate(l.startedAt) || !validDate(l.dueAt)) throw new StockError("Data non valida", 400);
  await db.batch([
    cardStatement(db, l.card),
    db
      .prepare(
        `INSERT INTO loans (direction, person, scryfall_id, finish, quantity, started_at, due_at, notes)
         VALUES ('in',?,?,?,?,?,?,?)`,
      )
      .bind(l.person.trim(), l.card.scryfall_id, l.finish ?? "nonfoil", l.quantity, l.startedAt, l.dueAt || null, l.notes ?? null),
  ]);
}

export async function returnLoan(db: D1Database, id: number, returnedAt: string) {
  const loan = await db.prepare("SELECT * FROM loans WHERE id = ?").bind(id).first<ItemRow & { direction: string; returned_at: string | null }>();
  if (!loan) throw new StockError("Prestito inesistente", 404);
  if (loan.returned_at) throw new StockError("Prestito già chiuso", 409);
  const close = db.prepare("UPDATE loans SET returned_at = ? WHERE id = ?").bind(returnedAt, id);
  if (loan.direction === "in") return void (await close.run());
  const row = await getItemByKey(db, loan, "lent_out");
  if (!row || row.quantity < loan.quantity) throw new StockError("Copie prestate non trovate in collezione", 409);
  await db.batch([...moveStatements(db, row, loan.quantity, "available"), close]);
}

export async function listLoans(db: D1Database, open: boolean) {
  const res = await db
    .prepare(
      `SELECT l.id, l.direction, l.person, l.quantity, l.started_at AS startedAt, l.due_at AS dueAt,
         l.returned_at AS returnedAt, l.notes, l.finish, c.name, c.set_code AS setCode, c.collector_number AS collectorNumber
       FROM loans l JOIN cards c ON c.scryfall_id = l.scryfall_id
       ${open ? "WHERE l.returned_at IS NULL" : ""}
       ORDER BY l.returned_at IS NOT NULL, COALESCE(l.due_at, '9999') ASC, l.started_at DESC LIMIT 200`,
    )
    .all();
  return res.results;
}
