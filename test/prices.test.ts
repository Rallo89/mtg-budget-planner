import { describe, expect, it } from "vitest";
import { indexGuide } from "../src/shared/cardmarket";
import { createDeck, saveCardsBulk } from "../src/worker/decks";
import { lowNeeded, planData, saveLowPrices, setPriceBasis } from "../src/worker/plan";
import { testDb } from "./d1";
import { card } from "./fixtures";

const TS = "2026-12-08T10:00:00Z";
const price = (id: string, eur: number) => ({ scryfall_id: id, day: "2026-12-08", eur, eur_foil: null, usd: null });
const a = card("a", { oracle_id: "bolt", name: "Lightning Bolt", cardmarket_id: 11 });
const b = card("b", { oracle_id: "bolt", name: "Lightning Bolt", cardmarket_id: 22 });
const c = card("c", { oracle_id: "bolt", name: "Lightning Bolt" }); // senza id Cardmarket

describe("prezzi minimi Cardmarket", () => {
  it("listino: euro in centesimi, zero e null diventano null", () => {
    const g = indexGuide({ priceGuides: [{ idProduct: 1, low: 0.2, "low-foil": 0 }, { idProduct: 2, low: null }] });
    expect(g.get(1)).toEqual({ eurLow: 20, eurFoilLow: null });
    expect(g.get(2)).toEqual({ eurLow: null, eurFoilLow: null });
  });

  it("il piano usa il minimo, ripiega sul trend se manca, e torna al trend su richiesta", async () => {
    const db = testDb();
    await saveCardsBulk(db, [a, b, c], [price("a", 180), price("b", 120), price("c", 150)], ["bolt"], TS);
    await createDeck(db, { name: "Burn", format: "pioneer", status: "active", priority: 1, targetDate: null },
      [{ oracleId: "bolt", name: "Lightning Bolt", quantity: 4, board: "main" }], [a], TS);

    expect((await lowNeeded(db)).map((r) => r.scryfallId).sort()).toEqual(["a", "b"]);
    await saveLowPrices(db, [{ scryfallId: "a", eurLow: 20, eurFoilLow: null }, { scryfallId: "b", eurLow: null, eurFoilLow: null }]);
    expect(await lowNeeded(db)).toEqual([]); // già confrontate, anche senza minimo

    let d = await planData(db, TS);
    expect(d.priceBasis).toBe("low");
    expect(d.cards.bolt!.cheapestAny).toMatchObject({ scryfallId: "a", price: 20, low: 20, trend: 180 });

    await setPriceBasis(db, "trend");
    d = await planData(db, TS);
    expect(d.cards.bolt!.cheapestAny).toMatchObject({ scryfallId: "b", price: 120 });
    await expect(setPriceBasis(db, "avg")).rejects.toThrow("Base prezzi non valida");
  });
});
