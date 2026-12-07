import { describe, expect, it } from "vitest";
import type { CopyInput } from "../src/shared/api";
import { listCollection } from "../src/worker/collection";
import { confirmDelta, deltaPreview, fullExport } from "../src/worker/exports";
import { applyChunk, startImport } from "../src/worker/imports";
import { addCopyStatements, cardStatement, removeCopies } from "../src/worker/stock";
import { testDb } from "./d1";
import { card } from "./fixtures";

const NOW = "2026-12-07T10:00:00Z";
const copy = (id: string, over: Partial<CopyInput> = {}): CopyInput => ({
  scryfallId: id, finish: "nonfoil", condition: "near_mint", language: "it",
  signed: false, altered: false, misprint: false, quantity: 1,
  referencePrice: null, paidPrice: null, acquiredAt: NOW, ...over,
});
const manual = (kind: "manual_add" | "manual_remove") => ({ kind, refType: "manual", refId: null, exportId: null, now: NOW });

async function add(db: D1Database, c: CopyInput) {
  await db.batch([cardStatement(db, card(c.scryfallId)), ...addCopyStatements(db, c, manual("manual_add"))]);
}
const item = async (db: D1Database, id: string) => (await listCollection(db, {})).find((e) => e.scryfallId === id);

describe("aggiunta e rimozione manuale", () => {
  it("prezzo pagato: media solo sulle copie con prezzo noto", async () => {
    const db = testDb();
    const imp = await startImport(db, "baseline", null, NOW);
    await applyChunk(db, imp, 0, { cards: [card("a")], prices: [], items: [copy("a", { quantity: 2, referencePrice: 5000 })] }, NOW);
    await add(db, copy("a", { quantity: 2, paidPrice: 3000 }));
    const a = (await item(db, "a"))!;
    expect(a.quantity).toBe(4);
    expect(a.paidPrice).toBe(3000); // non contaminato dal riferimento Manabox
  });

  it("rimozione parziale riduce il pagato in proporzione, poi cancella la riga", async () => {
    const db = testDb();
    await add(db, copy("a", { quantity: 4, paidPrice: 1000 }));
    const id = (await item(db, "a"))!.id;
    expect(await removeCopies(db, id, 1, manual("manual_remove"))).toEqual({ remaining: 3 });
    expect((await item(db, "a"))!.paidPrice).toBe(1000);
    await removeCopies(db, id, 3, manual("manual_remove"));
    expect(await item(db, "a")).toBeUndefined();
  });

  it("non si tolgono più copie di quelle possedute", async () => {
    const db = testDb();
    await add(db, copy("a", { quantity: 2 }));
    const id = (await item(db, "a"))!.id;
    await expect(removeCopies(db, id, 3, manual("manual_remove"))).rejects.toThrow("Ne possiedi solo 2");
    await expect(removeCopies(db, id, 0, manual("manual_remove"))).rejects.toThrow("Quantità non valida");
    expect((await item(db, "a"))!.quantity).toBe(2);
  });
});

describe("export verso Manabox", () => {
  it("delta: esclude ciò che viene da Manabox, compensa aggiunte e rimozioni", async () => {
    const db = testDb();
    const imp = await startImport(db, "baseline", null, NOW);
    await applyChunk(db, imp, 0, { cards: [card("a"), card("b")], prices: [], items: [copy("a", { quantity: 3 }), copy("b")] }, NOW);

    await add(db, copy("c", { quantity: 2 })); // nuova
    await add(db, copy("d")); // aggiunta e poi tolta: si compensa
    await removeCopies(db, (await item(db, "d"))!.id, 1, manual("manual_remove"));
    await removeCopies(db, (await item(db, "a"))!.id, 1, manual("manual_remove")); // tolta una importata

    const d = await deltaPreview(db);
    expect(d.added.map((i) => [i.scryfallId, i.quantity])).toEqual([["c", 2]]);
    expect(d.removed.map((i) => [i.scryfallId, i.quantity])).toEqual([["a", 1]]);

    await confirmDelta(db, d.upToEventId!, NOW);
    const after = await deltaPreview(db);
    expect(after.added).toEqual([]);
    expect(after.removed).toEqual([]);
  });

  it("le variazioni successive all'anteprima non vengono segnate dalla conferma", async () => {
    const db = testDb();
    await add(db, copy("a"));
    const d = await deltaPreview(db);
    await add(db, copy("b")); // arriva dopo l'anteprima
    await confirmDelta(db, d.upToEventId!, NOW);
    expect((await deltaPreview(db)).added.map((i) => i.scryfallId)).toEqual(["b"]);
  });

  it("completo: una riga per copia identica, con flag e prezzo di riferimento", async () => {
    const db = testDb();
    const imp = await startImport(db, "baseline", null, NOW);
    await applyChunk(db, imp, 0, {
      cards: [card("a")], prices: [],
      items: [copy("a", { quantity: 2, referencePrice: 700 }), copy("a", { finish: "foil", signed: true })],
    }, NOW);
    const items = await fullExport(db);
    expect(items).toHaveLength(2);
    expect(items.find((i) => i.finish === "foil")).toMatchObject({ signed: true, quantity: 1 });
    expect(items.find((i) => i.finish === "nonfoil")).toMatchObject({ quantity: 2, purchasePrice: 700 });
  });
});
