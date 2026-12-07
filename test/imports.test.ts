import { describe, expect, it } from "vitest";
import type { CopyInput } from "../src/shared/api";
import { collectionSummary, listCollection } from "../src/worker/collection";
import { applyChunk, startImport } from "../src/worker/imports";
import { testDb } from "./d1";
import { card } from "./fixtures";

export const copy = (id: string, over: Partial<CopyInput> = {}): CopyInput => ({
  scryfallId: id,
  finish: "nonfoil",
  condition: "near_mint",
  language: "it",
  signed: false,
  altered: false,
  misprint: false,
  quantity: 1,
  referencePrice: 1000,
  paidPrice: null,
  acquiredAt: "2026-11-06T10:00:00Z",
  ...over,
});
const NOW = "2026-12-07T10:00:00Z";
const price = (id: string, eur: number | null, eur_foil: number | null = null) => ({
  scryfall_id: id, day: "2026-12-07", eur, eur_foil, usd: null,
});

describe("import collezione", () => {
  it("baseline: fonde le copie, calcola valore e non riesporta", async () => {
    const db = testDb();
    const id = await startImport(db, "baseline", "collezione.csv", NOW);
    await applyChunk(db, id, 0, {
      cards: [card("a"), card("b")],
      prices: [price("a", 2000, 5000), price("b", null)],
      items: [copy("a", { quantity: 2 }), copy("a", { quantity: 2, referencePrice: 2000 }), copy("a", { finish: "foil" }), copy("b")],
    }, NOW);

    const s = await collectionSummary(db);
    expect(s).toMatchObject({ entries: 3, copies: 6, value: 4 * 2000 + 5000, unpriced: 1 });

    const list = await listCollection(db, {});
    const a = list.find((e) => e.scryfallId === "a" && e.finish === "nonfoil")!;
    expect(a.quantity).toBe(4);
    expect(a.referencePrice).toBe(1500); // media ponderata
    expect(a.paidPrice).toBeNull(); // Manabox non dà il prezzo pagato

    const pending = await db.prepare("SELECT COUNT(*) AS n FROM collection_events WHERE export_id IS NULL").first<{ n: number }>();
    expect(pending!.n).toBe(0);
  });

  it("baseline rifiutato se la collezione non è vuota", async () => {
    const db = testDb();
    const id = await startImport(db, "baseline", null, NOW);
    await applyChunk(db, id, 0, { cards: [card("a")], prices: [], items: [copy("a")] }, NOW);
    await expect(startImport(db, "baseline", null, NOW)).rejects.toThrow("non è vuota");
  });

  it("un blocco ripetuto non duplica le carte", async () => {
    const db = testDb();
    const id = await startImport(db, "batch", null, NOW);
    const chunk = { cards: [card("a")], prices: [], items: [copy("a", { quantity: 3 })] };
    expect(await applyChunk(db, id, 0, chunk, NOW)).toEqual({ applied: true });
    expect(await applyChunk(db, id, 0, chunk, NOW)).toEqual({ applied: false });
    expect((await collectionSummary(db)).copies).toBe(3);
  });

  it("un blocco fallito non lascia dati a metà", async () => {
    const db = testDb();
    const id = await startImport(db, "batch", null, NOW);
    await expect(
      applyChunk(db, id, 0, { cards: [card("a")], prices: [], items: [copy("a", { quantity: 0 })] }, NOW),
    ).rejects.toThrow();
    expect((await collectionSummary(db)).copies).toBe(0);
    expect(await applyChunk(db, id, 0, { cards: [card("a")], prices: [], items: [copy("a")] }, NOW)).toEqual({ applied: true });
  });

  it("in arrivo: un ordine per giorno, anche tra blocchi diversi", async () => {
    const db = testDb();
    const id = await startImport(db, "incoming", "in_arrivo.csv", NOW);
    await applyChunk(db, id, 0, { cards: [card("a"), card("b")], prices: [], items: [copy("a", { quantity: 2 }), copy("b")] }, NOW);
    await applyChunk(db, id, 1, {
      cards: [card("c")], prices: [],
      items: [copy("c", { acquiredAt: "2026-11-30T09:00:00Z", referencePrice: 2 })],
    }, NOW);
    const orders = await db.prepare("SELECT ordered_at, (SELECT COUNT(*) FROM order_items WHERE order_id = orders.id) AS n FROM orders ORDER BY ordered_at").all();
    const est = await db.prepare("SELECT MIN(price_is_estimate) AS e FROM order_items").first<{ e: number }>();
    expect(est!.e).toBe(1);
    expect(orders.results).toEqual([{ ordered_at: "2026-11-06", n: 2 }, { ordered_at: "2026-11-30", n: 1 }]);
    const s = await collectionSummary(db);
    expect(s).toMatchObject({ copies: 0, incomingCopies: 4, incomingCost: 3 * 1000 + 2 });
  });

  it("rifiuta carte senza dati Scryfall", async () => {
    const db = testDb();
    const id = await startImport(db, "batch", null, NOW);
    await expect(applyChunk(db, id, 0, { cards: [], prices: [], items: [copy("x")] }, NOW)).rejects.toThrow("Dati Scryfall mancanti");
  });
});
