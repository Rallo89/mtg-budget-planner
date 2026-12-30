import { describe, expect, it } from "vitest";
import { listCollection } from "../src/worker/collection";
import { createOrder, receiveOrder } from "../src/worker/orders";
import { addCopyStatements, cardStatement } from "../src/worker/stock";
import { testDb } from "./d1";
import { card } from "./fixtures";

const TS = "2026-12-30T10:00:00Z";
const bolt = card("bolt", { name: "Lightning Bolt" });
const ocelot = card("ocelot", { name: "Ocelot Pride" });

describe("vista della collezione", () => {
  it("in collezione, in arrivo (solo la parte non arrivata) e tutte", async () => {
    const db = testDb();
    await db.batch([cardStatement(db, bolt), ...addCopyStatements(db, { scryfallId: "bolt", finish: "nonfoil", condition: "near_mint",
      language: "en", signed: false, altered: false, misprint: false, quantity: 2, referencePrice: null, paidPrice: null, acquiredAt: TS },
      { kind: "manual_add", refType: null, refId: null, exportId: null, now: TS })]);
    const orderId = await createOrder(db, { source: "Cardmarket", orderedAt: "2026-12-28", envelope: "short", shippingCost: 0,
      items: [{ card: ocelot, price: null, finish: "nonfoil", condition: "near_mint", language: "it", quantity: 3, unitPrice: 3500 }] }, TS);
    const itemId = (await db.prepare("SELECT id FROM order_items").first<{ id: number }>())!.id;
    await receiveOrder(db, orderId, [{ itemId, quantity: 1 }], TS);

    expect((await listCollection(db, {})).map((e) => [e.name, e.quantity, e.status])).toEqual([
      ["Lightning Bolt", 2, "available"], ["Ocelot Pride", 1, "available"]]);
    expect(await listCollection(db, { view: "incoming" })).toMatchObject([
      { name: "Ocelot Pride", quantity: 2, status: "incoming", paidPrice: 3500, orderId, orderSource: "Cardmarket", orderedAt: "2026-12-28" }]);
    expect((await listCollection(db, { view: "all", sort: "name", q: "ocelot" })).map((e) => [e.quantity, e.status])).toEqual([
      [1, "available"], [2, "incoming"]]);
  });
});
