import { describe, expect, it } from "vitest";
import { computePlan } from "../src/shared/planner";
import { createDeck, deleteDeck, getDeck, listDecks, replaceDeckCards, saveCardsBulk, syncNeeded, updateDeck } from "../src/worker/decks";
import { createOrder } from "../src/worker/orders";
import { planData, setCardRule } from "../src/worker/plan";
import { addCopyStatements, cardStatement } from "../src/worker/stock";
import { borrowIn } from "../src/worker/loans";
import { testDb } from "./d1";
import { card } from "./fixtures";

const TS = "2026-12-08T10:00:00Z";
const price = (id: string, eur: number | null) => ({ scryfall_id: id, day: "2026-12-08", eur, eur_foil: null, usd: null });

// Polluted Delta: tre stampe (moderna, retro, Onslaught) con oracle comune.
const pdModern = card("pd-mh3", { oracle_id: "pd", name: "Polluted Delta", frame: "2015" });
const pdRetro = card("pd-retro", { oracle_id: "pd", name: "Polluted Delta", frame: "1997" });
const pdOns = card("pd-ons", { oracle_id: "pd", name: "Polluted Delta", frame: "1997", set_code: "ons" });
const pdFoilOnly = card("pd-foil", { oracle_id: "pd", name: "Polluted Delta", frame: "1997", finishes: '["foil"]' });
const ts = card("ts-1", { oracle_id: "ts", name: "Thoughtseize", frame: "2015" });
const island = card("isl", { oracle_id: "island", name: "Island", type_line: "Basic Land — Island" });

async function seed() {
  const db = testDb();
  await saveCardsBulk(db, [pdModern, pdRetro, pdOns, pdFoilOnly, ts, island],
    [price("pd-mh3", 1900), price("pd-retro", 3700), price("pd-ons", 6800), price("pd-foil", 100), price("ts-1", 1200)], ["pd", "ts"], TS);
  return db;
}
const lines = (pd: number, t = 0, isl = 0) => [
  { oracleId: "pd", name: "Polluted Delta", quantity: pd, board: "main" as const },
  ...(t ? [{ oracleId: "ts", name: "Thoughtseize", quantity: t, board: "side" as const }] : []),
  ...(isl ? [{ oracleId: "island", name: "Island", quantity: isl, board: "main" as const }] : []),
];

describe("mazzi", () => {
  it("creazione, modifica, sostituzione lista, cancellazione", async () => {
    const db = await seed();
    const id = await createDeck(db, { name: "Murktide", format: "modern", status: "active", priority: 1, targetDate: null },
      lines(4, 2, 3), [pdModern, ts, island], TS);
    expect(await listDecks(db)).toMatchObject([{ id, name: "Murktide", main: 7, side: 2 }]);
    await updateDeck(db, id, { status: "future", targetDate: "2027-01-10" });
    await replaceDeckCards(db, id, lines(3), [pdModern]);
    expect(await getDeck(db, id)).toMatchObject({ status: "future", targetDate: "2027-01-10", cards: [{ name: "Polluted Delta", quantity: 3 }] });
    await expect(createDeck(db, { name: "X", format: "modern", status: "active", priority: 1, targetDate: null }, lines(1), [], TS))
      .rejects.toThrow("Dati Scryfall mancanti");
    await deleteDeck(db, id);
    expect(await listDecks(db)).toEqual([]);
  });

  it("stampe da sincronizzare: escluse le terre base e quelle già note", async () => {
    const db = testDb();
    await createDeck(db, { name: "A", format: "modern", status: "active", priority: 1, targetDate: null }, lines(4, 2, 3), [pdModern, ts, island], TS);
    expect((await syncNeeded(db, TS)).map((c) => c.oracleId)).toEqual(["pd", "ts"]);
    await saveCardsBulk(db, [], [], ["pd"], TS);
    expect((await syncNeeded(db, TS)).map((c) => c.oracleId)).toEqual(["ts"]);
  });
});

describe("dati del piano dal database", () => {
  it("stampa preferita più economica, copertura da collezione, ordini e prestiti", async () => {
    const db = await seed();
    await createDeck(db, { name: "Murktide", format: "modern", status: "active", priority: 1, targetDate: null },
      lines(4, 4, 3), [pdModern, ts, island], TS);
    // Possedute: 1 Polluted Delta moderna (conta comunque), 1 in arrivo, 1 Thoughtseize in prestito.
    await db.batch(addCopyStatements(db, { scryfallId: "pd-mh3", finish: "foil", condition: "near_mint", language: "it",
      signed: false, altered: false, misprint: false, quantity: 1, referencePrice: null, paidPrice: null, acquiredAt: TS },
      { kind: "manual_add", refType: null, refId: null, exportId: null, now: TS }));
    await createOrder(db, { source: "CM", orderedAt: "2026-12-08", envelope: "short", shippingCost: 0,
      items: [{ card: pdRetro, price: null, finish: "nonfoil", condition: "near_mint", language: "it", quantity: 1, unitPrice: 3700 }] }, TS);
    await borrowIn(db, { card: ts, quantity: 1, person: "Luca", startedAt: "2026-12-08" });

    const input = await planData(db, TS);
    expect(input.cards.pd).toMatchObject({
      basic: false,
      cheapestAny: { scryfallId: "pd-mh3", price: 1900 },
      cheapestPreferred: { scryfallId: "pd-retro", price: 3700 }, // la solo-foil da 1 € non conta
    });
    expect(input.cards.island!.basic).toBe(true);
    expect(input.coverage.pd).toMatchObject({ owned: 1, incoming: 1 });
    expect(input.coverage.ts).toMatchObject({ borrowed: 1 });
    expect(input.balances.short).toBe(12000 - 3700);

    const plan = computePlan(input);
    expect(plan.gaps.find((g) => g.oracleId === "pd")).toMatchObject({ missing: 2, unitPrice: 3700, buyRule: "preferred" });
    expect(plan.purchases.map((p) => [p.name, p.quantity, p.printing.scryfallId])).toEqual([
      ["Polluted Delta", 2, "pd-retro"],
    ]);
    // 83 € - 74 € = 9 €: non bastano per un Thoughtseize da 12 €, il resto si risparmia.
    expect(plan.envelopes.short.left).toBe(900);
    expect(plan.gaps.find((g) => g.oracleId === "ts")).toMatchObject({ missing: 3, noPreferredPrinting: true });

    await setCardRule(db, "pd", "Polluted Delta", "any");
    const plan2 = computePlan(await planData(db, TS));
    expect(plan2.purchases[0]).toMatchObject({ name: "Polluted Delta", printing: { scryfallId: "pd-mh3" }, unitPrice: 1900 });
  });
});
