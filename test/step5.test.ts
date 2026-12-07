import { describe, expect, it } from "vitest";
import type { CopyInput } from "../src/shared/api";
import { addLedgerEntry, budgetView, monthsBetween, setMonthBudget, splitAmount, transfer } from "../src/worker/budget";
import { collectionSummary, listCollection } from "../src/worker/collection";
import { deltaPreview } from "../src/worker/exports";
import { applyChunk, startImport } from "../src/worker/imports";
import { borrowIn, lendOut, listLoans, returnLoan } from "../src/worker/loans";
import { addOrderItems, createOrder, getOrder, listOrders, receiveOrder, removeOrderItem, updateOrder, type OrderItemInput } from "../src/worker/orders";
import { cancelSale, createSale, listSales, shipSale } from "../src/worker/sales";
import { addCopyStatements, cardStatement } from "../src/worker/stock";
import { testDb } from "./d1";
import { card } from "./fixtures";

const TS = "2026-12-07T10:00:00Z";
const split = { short: 60, long: 30, opportunity: 10 };

const item = (id: string, quantity: number, unitPrice: number, over: Partial<OrderItemInput> = {}): OrderItemInput => ({
  card: card(id), price: null, finish: "nonfoil", condition: "near_mint", language: "it", quantity, unitPrice, ...over,
});
const order = (items: OrderItemInput[], over = {}) => ({
  source: "Cardmarket", orderedAt: "2026-12-05", envelope: "short" as const, shippingCost: 150, items, ...over,
});
async function own(db: D1Database, id: string, quantity: number, paidPrice: number | null = null) {
  const c: CopyInput = { scryfallId: id, finish: "nonfoil", condition: "near_mint", language: "it", signed: false,
    altered: false, misprint: false, quantity, referencePrice: null, paidPrice, acquiredAt: TS };
  await db.batch([cardStatement(db, card(id)),
    ...addCopyStatements(db, c, { kind: "manual_add", refType: "manual", refId: null, exportId: null, now: TS })]);
  return (await listCollection(db, {})).find((e) => e.scryfallId === id && e.status === "available")!;
}
/** Carta già presente in Manabox (import iniziale). */
async function ownFromManabox(db: D1Database, id: string, quantity: number) {
  const imp = await startImport(db, "baseline", null, TS);
  await applyChunk(db, imp, 0, { cards: [card(id)], prices: [], items: [{ scryfallId: id, finish: "nonfoil",
    condition: "near_mint", language: "it", signed: false, altered: false, misprint: false, quantity,
    referencePrice: 13904, paidPrice: null, acquiredAt: TS }] }, TS);
  return (await listCollection(db, {})).find((e) => e.scryfallId === id)!;
}
const bal = async (db: D1Database, month = "2026-12") => (await budgetView(db, month, TS)).balances;

describe("budget", () => {
  it("divide il mensile tra le buste, arrotondamenti sul breve", () => {
    expect(splitAmount(20000, split)).toEqual({ short: 12000, long: 6000, opportunity: 2000 });
    expect(splitAmount(999, split)).toEqual({ short: 601, long: 299, opportunity: 99 });
  });

  it("mesi tra due date, anche a cavallo d'anno", () => {
    expect(monthsBetween("2026-11", "2027-02")).toEqual(["2026-11", "2026-12", "2027-01", "2027-02"]);
  });

  it("stanzia il mese una sola volta e riporta l'avanzo", async () => {
    const db = testDb();
    expect(await bal(db)).toEqual({ short: 12000, long: 6000, opportunity: 2000 });
    await budgetView(db, "2026-12", TS); // seconda apertura: nessun doppio stanziamento
    const later = "2027-01-15T10:00:00Z";
    const jan = await budgetView(db, "2027-01", later);
    expect(jan.balances).toEqual({ short: 24000, long: 12000, opportunity: 4000 });
    expect(jan.monthTotals.allowance).toBe(20000);
  });

  it("budget del mese modificabile, anche a zero", async () => {
    const db = testDb();
    await bal(db);
    await setMonthBudget(db, "2026-12", 30000, TS);
    expect(await bal(db)).toEqual({ short: 18000, long: 9000, opportunity: 3000 });
    await setMonthBudget(db, "2026-12", 0, TS);
    expect(await bal(db)).toEqual({ short: 0, long: 0, opportunity: 0 });
    await budgetView(db, "2026-12", TS); // il mese a zero non viene ristanziato
    expect(await bal(db)).toEqual({ short: 0, long: 0, opportunity: 0 });
  });

  it("entrate extra, rettifiche e spostamenti tra buste", async () => {
    const db = testDb();
    await bal(db);
    await addLedgerEntry(db, { kind: "extra", envelope: "long", amount: 5000, note: "Regalo" }, TS);
    await addLedgerEntry(db, { kind: "adjust", envelope: "short", amount: -3000, note: "Speso prima dell'app" }, TS);
    await transfer(db, "opportunity", "short", 1000, TS);
    expect(await bal(db)).toEqual({ short: 10000, long: 11000, opportunity: 1000 });
    await expect(addLedgerEntry(db, { kind: "extra", envelope: "long", amount: -1 }, TS)).rejects.toThrow("positiva");
  });
});

describe("ordini", () => {
  it("la spesa entra nel budget all'ordine; le carte in collezione all'arrivo, col prezzo pagato", async () => {
    const db = testDb();
    await bal(db);
    const id = await createOrder(db, order([item("a", 4, 3700), item("b", 2, 500)]), TS);
    expect((await bal(db)).short).toBe(12000 - (4 * 3700 + 2 * 500 + 150));
    expect((await collectionSummary(db)).incomingCopies).toBe(6);

    const o = await getOrder(db, id);
    const rowA = (o.items as Array<{ id: number; scryfallId: string }>).find((i) => i.scryfallId === "a")!;
    await receiveOrder(db, id, [{ itemId: rowA.id, quantity: 3 }], TS);
    expect((await getOrder(db, id)).status).toBe("ordered");
    const a = (await listCollection(db, {})).find((e) => e.scryfallId === "a")!;
    expect(a).toMatchObject({ quantity: 3, paidPrice: 3700 });

    await receiveOrder(db, id, null, TS); // il resto
    expect((await getOrder(db, id)).status).toBe("received");
    expect((await collectionSummary(db)).incomingCopies).toBe(0);
    expect((await deltaPreview(db)).added.map((i) => [i.scryfallId, i.quantity])).toEqual([["a", 4], ["b", 2]]);
    await expect(receiveOrder(db, id, null, TS)).rejects.toThrow("Niente da ricevere");
  });

  it("annullare restituisce il budget; non si annulla se qualcosa è arrivato", async () => {
    const db = testDb();
    await bal(db);
    const id = await createOrder(db, order([item("a", 1, 1000)]), TS);
    await updateOrder(db, id, { status: "cancelled" }, TS);
    expect((await bal(db)).short).toBe(12000);

    const id2 = await createOrder(db, order([item("a", 2, 1000)]), TS);
    const it = (await getOrder(db, id2)).items[0] as { id: number };
    await receiveOrder(db, id2, [{ itemId: it.id, quantity: 1 }], TS);
    await expect(updateOrder(db, id2, { status: "cancelled" }, TS)).rejects.toThrow("già arrivate");
  });

  it("carta mancante rimborsata: si toglie la riga e il budget si aggiorna", async () => {
    const db = testDb();
    await bal(db);
    const id = await createOrder(db, order([item("a", 1, 1000), item("b", 1, 2000)], { shippingCost: 0 }), TS);
    await updateOrder(db, id, { status: "problem", notes: "manca b" }, TS);
    const b = ((await getOrder(db, id)).items as Array<{ id: number; scryfallId: string }>).find((i) => i.scryfallId === "b")!;
    await removeOrderItem(db, id, b.id, TS);
    expect((await bal(db)).short).toBe(12000 - 1000);
    await receiveOrder(db, id, null, TS);
    expect((await getOrder(db, id)).status).toBe("received");
  });

  it("modifiche successive: righe aggiunte, spedizione e busta cambiano il movimento", async () => {
    const db = testDb();
    await bal(db);
    const id = await createOrder(db, order([item("a", 1, 1000)], { shippingCost: 0 }), TS);
    await addOrderItems(db, id, [item("b", 1, 500)], TS);
    await updateOrder(db, id, { shippingCost: 200, envelope: "long", trackingCode: "RR123", status: "shipped" }, TS);
    expect(await bal(db)).toEqual({ short: 12000, long: 6000 - 1700, opportunity: 2000 });
    const [o] = await listOrders(db, true);
    expect(o).toMatchObject({ status: "shipped", trackingCode: "RR123", total: 1700, cards: 2 });
  });

  it("ordini importati da Manabox: fuori dal budget, prezzo stimato non diventa pagato", async () => {
    const db = testDb();
    await bal(db);
    const imp = await startImport(db, "incoming", null, TS);
    await applyChunk(db, imp, 0, { cards: [card("a")], prices: [], items: [{ scryfallId: "a", finish: "nonfoil",
      condition: "near_mint", language: "it", signed: false, altered: false, misprint: false, quantity: 2,
      referencePrice: 800, paidPrice: null, acquiredAt: "2026-11-06T10:00:00Z" }] }, TS);
    expect(await bal(db)).toEqual({ short: 12000, long: 6000, opportunity: 2000 });
    const [o] = await listOrders(db, true);
    await receiveOrder(db, o!.id, null, TS);
    const a = (await listCollection(db, {})).find((e) => e.scryfallId === "a")!;
    expect(a).toMatchObject({ quantity: 2, paidPrice: null, referencePrice: 800 });
  });
});

describe("vendite", () => {
  it("riserva le copie, accredita il netto, alla spedizione escono dalla collezione", async () => {
    const db = testDb();
    await bal(db);
    const pd = await ownFromManabox(db, "pd", 4);
    const id = await createSale(db, { channel: "Cardmarket", soldAt: "2026-12-07", envelope: "long", fees: 2400,
      shippingCost: 600, items: [{ itemId: pd.id, quantity: 4, unitPrice: 15000 }] }, TS);
    expect((await bal(db)).long).toBe(6000 + 60000 - 2400 - 600);
    const list = await listCollection(db, {});
    expect(list.map((e) => [e.status, e.quantity, e.referencePrice])).toEqual([["reserved", 4, 13904]]);
    expect((await collectionSummary(db)).copies).toBe(0);
    await expect(createSale(db, { channel: "x", soldAt: "2026-12-07", envelope: "long", fees: 0, shippingCost: 0,
      items: [{ itemId: list[0]!.id, quantity: 1, unitPrice: 1 }] }, TS)).rejects.toThrow("solo copie disponibili");

    await shipSale(db, id, TS);
    expect(await listCollection(db, {})).toEqual([]);
    expect((await deltaPreview(db)).removed.map((i) => [i.scryfallId, i.quantity])).toEqual([["pd", 4]]);
    expect(await listSales(db, false)).toMatchObject([{ status: "shipped", net: 57000, summary: "4× Carta pd" }]);
  });

  it("vendita parziale e annullamento: le copie tornano disponibili e il budget si ripristina", async () => {
    const db = testDb();
    await bal(db);
    const a = await own(db, "a", 4, 1000);
    const id = await createSale(db, { channel: "Negozio", soldAt: "2026-12-07", envelope: "short", fees: 0,
      shippingCost: 0, items: [{ itemId: a.id, quantity: 1, unitPrice: 800 }] }, TS);
    const list = await listCollection(db, {});
    expect(list.map((e) => [e.status, e.quantity]).sort()).toEqual([["available", 3], ["reserved", 1]]);
    await cancelSale(db, id, TS);
    const back = await listCollection(db, {});
    expect(back.map((e) => [e.status, e.quantity, e.paidPrice])).toEqual([["available", 4, 1000]]);
    expect((await bal(db)).short).toBe(12000);
    await expect(shipSale(db, id, TS)).rejects.toThrow("non è in attesa");
  });

  it("non si vendono più copie di quelle disponibili", async () => {
    const db = testDb();
    const a = await own(db, "a", 2);
    await expect(createSale(db, { channel: "x", soldAt: "2026-12-07", envelope: "short", fees: 0, shippingCost: 0,
      items: [{ itemId: a.id, quantity: 3, unitPrice: 1 }] }, TS)).rejects.toThrow("Ne hai solo 2");
    expect(await listSales(db, false)).toEqual([]);
  });
});

describe("prestiti", () => {
  it("in uscita: la copia resta tua ma non disponibile, poi torna", async () => {
    const db = testDb();
    const a = await own(db, "a", 4);
    await lendOut(db, { itemId: a.id, quantity: 2, person: "Marco", startedAt: "2026-12-07", dueAt: "2027-01-15" });
    const list = await listCollection(db, {});
    expect(list.map((e) => [e.status, e.quantity]).sort()).toEqual([["available", 2], ["lent_out", 2]]);
    expect((await collectionSummary(db)).copies).toBe(4);
    const [loan] = (await listLoans(db, true)) as Array<{ id: number; person: string }>;
    expect(loan!.person).toBe("Marco");
    await returnLoan(db, loan!.id, "2027-01-10");
    expect((await listCollection(db, {})).map((e) => [e.status, e.quantity])).toEqual([["available", 4]]);
    await expect(returnLoan(db, loan!.id, "2027-01-11")).rejects.toThrow("già chiuso");
    expect((await deltaPreview(db)).removed).toEqual([]); // nessuna variazione per Manabox
  });

  it("in entrata: non entra in collezione", async () => {
    const db = testDb();
    await borrowIn(db, { card: card("x"), quantity: 4, person: "Luca", startedAt: "2026-12-07", dueAt: "2027-02-01" });
    expect((await collectionSummary(db)).copies).toBe(0);
    const [loan] = (await listLoans(db, true)) as Array<{ id: number; direction: string }>;
    expect(loan!.direction).toBe("in");
    await returnLoan(db, loan!.id, "2027-02-01");
    expect(await listLoans(db, true)).toEqual([]);
  });
});
