import { Hono } from "hono";
import type { CopyInput, ImportChunk, ImportKind } from "../shared/api";
import type { CardRow, PriceRow } from "../shared/scryfall";
import { collectionSummary, listCollection, type CollectionSort, type CollectionView } from "./collection";
import { confirmDelta, deltaPreview, fullExport } from "./exports";
import { applyChunk, startImport } from "./imports";
import { addCopyStatements, cardStatement, priceStatement, removeCopies, StockError } from "./stock";
import {
  addLedgerEntry, budgetView, currentMonth, deleteLedgerEntry, saveBudgetSettings, setMonthBudget, today, transfer,
  type BudgetSettings, type Envelope, type LedgerInput,
} from "./budget";
import { borrowIn, lendOut, listLoans, returnLoan } from "./loans";
import {
  addOrderItems, createOrder, getOrder, listOrders, receiveOrder, removeOrderItem, updateOrder,
  type OrderInput, type OrderItemInput, type OrderPatch,
} from "./orders";
import { cancelSale, createSale, listSales, shipSale, type SaleInput } from "./sales";
import {
  createDeck, deleteDeck, getDeck, listDecks, replaceDeckCards, saveCardsBulk, syncNeeded, updateDeck,
  type DeckCardInput, type DeckMeta,
} from "./decks";
import { PRICE_GUIDE_URL } from "../shared/cardmarket";
import { lowNeeded, planData, saveLowPrices, setAllowLong, setCardRule, setFormatRule, setPriceBasis } from "./plan";

export interface Env {
  DB: D1Database;
  ASSETS: Fetcher;
}

const app = new Hono<{ Bindings: Env }>().basePath("/api");
const now = () => new Date().toISOString();

app.get("/health", async (c) => {
  const row = await c.env.DB.prepare("SELECT COUNT(*) AS n FROM edition_rules").first<{ n: number }>();
  return c.json({ ok: true, db: row?.n === 4 ? "migrated" : "not-migrated" });
});

// --- Import da Manabox ---

app.post("/imports", async (c) => {
  const body = await c.req.json<{ kind: ImportKind; filename?: string }>();
  if (!["baseline", "batch", "incoming"].includes(body.kind)) return c.json({ error: "Tipo non valido" }, 400);
  const id = await startImport(c.env.DB, body.kind, body.filename ?? null, now());
  return c.json({ id });
});

app.post("/imports/:id/chunks/:index", async (c) => {
  const chunk = await c.req.json<ImportChunk>();
  const result = await applyChunk(c.env.DB, Number(c.req.param("id")), Number(c.req.param("index")), chunk, now());
  return c.json(result);
});

// --- Collezione ---

app.get("/collection/summary", async (c) => c.json(await collectionSummary(c.env.DB)));

app.get("/collection", async (c) => {
  const entries = await listCollection(c.env.DB, {
    q: c.req.query("q") || undefined,
    sort: (c.req.query("sort") as CollectionSort) || "value",
    view: (c.req.query("view") as CollectionView) || "owned",
    limit: Number(c.req.query("limit") ?? 50),
    offset: Number(c.req.query("offset") ?? 0),
  });
  return c.json({ entries });
});

app.post("/collection/add", async (c) => {
  const { card, price, copy } = await c.req.json<{ card: CardRow; price: PriceRow | null; copy: CopyInput }>();
  if (card.scryfall_id !== copy.scryfallId) throw new StockError("Carta e copia non corrispondono", 400);
  if (!Number.isInteger(copy.quantity) || copy.quantity <= 0) throw new StockError("Quantità non valida", 400);
  const meta = { kind: "manual_add", refType: "manual", refId: null, exportId: null, now: now() } as const;
  await c.env.DB.batch([
    cardStatement(c.env.DB, card),
    ...(price ? [priceStatement(c.env.DB, price)] : []),
    ...addCopyStatements(c.env.DB, copy, meta),
  ]);
  return c.json({ ok: true });
});

app.post("/collection/items/:id/remove", async (c) => {
  const { quantity } = await c.req.json<{ quantity: number }>();
  const meta = { kind: "manual_remove", refType: "manual", refId: null, exportId: null, now: now() } as const;
  return c.json(await removeCopies(c.env.DB, Number(c.req.param("id")), quantity, meta));
});

// --- Export verso Manabox ---

app.get("/export/manabox/full", async (c) => c.json({ items: await fullExport(c.env.DB) }));
app.get("/export/manabox/delta", async (c) => c.json(await deltaPreview(c.env.DB)));
app.post("/export/manabox/delta/confirm", async (c) => {
  const { upToEventId } = await c.req.json<{ upToEventId: number }>();
  return c.json({ exportId: await confirmDelta(c.env.DB, upToEventId, now()) });
});

// --- Budget ---

app.get("/budget", async (c) => {
  const ts = now();
  return c.json(await budgetView(c.env.DB, c.req.query("month") || currentMonth(new Date(ts)), ts));
});
app.put("/budget/months/:month", async (c) => {
  const { amount } = await c.req.json<{ amount: number }>();
  await setMonthBudget(c.env.DB, c.req.param("month"), amount, now());
  return c.json({ ok: true });
});
app.put("/budget/settings", async (c) => {
  await saveBudgetSettings(c.env.DB, await c.req.json<Partial<BudgetSettings>>());
  return c.json({ ok: true });
});
app.post("/budget/entries", async (c) => {
  await addLedgerEntry(c.env.DB, await c.req.json<LedgerInput>(), now());
  return c.json({ ok: true });
});
app.delete("/budget/entries/:id", async (c) => {
  await deleteLedgerEntry(c.env.DB, Number(c.req.param("id")));
  return c.json({ ok: true });
});
app.post("/budget/transfer", async (c) => {
  const { from, to, amount } = await c.req.json<{ from: Envelope; to: Envelope; amount: number }>();
  await transfer(c.env.DB, from, to, amount, now());
  return c.json({ ok: true });
});

// --- Ordini ---

app.get("/orders", async (c) => c.json({ orders: await listOrders(c.env.DB, c.req.query("open") === "1") }));
app.post("/orders", async (c) => {
  // receiveNow: acquisto già arrivato (es. in negozio): ordine creato e ricevuto subito.
  const { receiveNow, ...order } = await c.req.json<OrderInput & { receiveNow?: boolean }>();
  const ts = now();
  const id = await createOrder(c.env.DB, order, ts);
  if (receiveNow) await receiveOrder(c.env.DB, id, null, ts);
  return c.json({ id });
});
app.get("/orders/:id", async (c) => c.json(await getOrder(c.env.DB, Number(c.req.param("id")))));
app.patch("/orders/:id", async (c) => {
  await updateOrder(c.env.DB, Number(c.req.param("id")), await c.req.json<OrderPatch>(), now());
  return c.json({ ok: true });
});
app.post("/orders/:id/items", async (c) => {
  const { items } = await c.req.json<{ items: OrderItemInput[] }>();
  await addOrderItems(c.env.DB, Number(c.req.param("id")), items, now());
  return c.json({ ok: true });
});
app.delete("/orders/:id/items/:itemId", async (c) => {
  await removeOrderItem(c.env.DB, Number(c.req.param("id")), Number(c.req.param("itemId")), now());
  return c.json({ ok: true });
});
app.post("/orders/:id/receive", async (c) => {
  const { items } = await c.req.json<{ items: Array<{ itemId: number; quantity: number }> | null }>();
  await receiveOrder(c.env.DB, Number(c.req.param("id")), items ?? null, now());
  return c.json({ ok: true });
});

// --- Vendite ---

app.get("/sales", async (c) => c.json({ sales: await listSales(c.env.DB, c.req.query("open") === "1") }));
app.post("/sales", async (c) => c.json({ id: await createSale(c.env.DB, await c.req.json<SaleInput>(), now()) }));
app.post("/sales/:id/ship", async (c) => {
  await shipSale(c.env.DB, Number(c.req.param("id")), now());
  return c.json({ ok: true });
});
app.post("/sales/:id/cancel", async (c) => {
  await cancelSale(c.env.DB, Number(c.req.param("id")), now());
  return c.json({ ok: true });
});

// --- Prestiti ---

app.get("/loans", async (c) => c.json({ loans: await listLoans(c.env.DB, c.req.query("open") === "1") }));
app.post("/loans/out", async (c) => {
  await lendOut(c.env.DB, await c.req.json<Parameters<typeof lendOut>[1]>());
  return c.json({ ok: true });
});
app.post("/loans/in", async (c) => {
  await borrowIn(c.env.DB, await c.req.json<Parameters<typeof borrowIn>[1]>());
  return c.json({ ok: true });
});
app.post("/loans/:id/return", async (c) => {
  await returnLoan(c.env.DB, Number(c.req.param("id")), today());
  return c.json({ ok: true });
});

// --- Mazzi e piano ---

type DeckBody = { cards: DeckCardInput[]; cardRows: CardRow[] };

app.get("/decks", async (c) => c.json({ decks: await listDecks(c.env.DB) }));
app.post("/decks", async (c) => {
  const b = await c.req.json<{ meta: DeckMeta } & DeckBody>();
  return c.json({ id: await createDeck(c.env.DB, b.meta, b.cards, b.cardRows, now()) });
});
app.get("/decks/sync-needed", async (c) => c.json({ cards: await syncNeeded(c.env.DB, now()) }));
app.get("/decks/:id", async (c) => c.json(await getDeck(c.env.DB, Number(c.req.param("id")))));
app.patch("/decks/:id", async (c) => {
  await updateDeck(c.env.DB, Number(c.req.param("id")), await c.req.json<Partial<DeckMeta>>());
  return c.json({ ok: true });
});
app.put("/decks/:id/cards", async (c) => {
  const b = await c.req.json<DeckBody>();
  await replaceDeckCards(c.env.DB, Number(c.req.param("id")), b.cards, b.cardRows);
  return c.json({ ok: true });
});
app.delete("/decks/:id", async (c) => {
  await deleteDeck(c.env.DB, Number(c.req.param("id")));
  return c.json({ ok: true });
});
app.post("/cards/bulk", async (c) => {
  const b = await c.req.json<{ cards: CardRow[]; prices: PriceRow[]; oracleIds: string[] }>();
  await saveCardsBulk(c.env.DB, b.cards, b.prices, b.oracleIds, now());
  return c.json({ ok: true });
});
app.get("/plan/data", async (c) => c.json(await planData(c.env.DB, now())));
app.put("/plan/settings", async (c) => {
  const b = await c.req.json<{ allowLong?: boolean; priceBasis?: string }>();
  if (b.allowLong !== undefined) await setAllowLong(c.env.DB, b.allowLong);
  if (b.priceBasis !== undefined) await setPriceBasis(c.env.DB, b.priceBasis);
  return c.json({ ok: true });
});
// Il listino Cardmarket non ha CORS: il Worker lo inoltra al browser senza leggerlo (niente CPU).
app.get("/cardmarket/price-guide", async () => {
  const r = await fetch(PRICE_GUIDE_URL, { cf: { cacheTtl: 3600, cacheEverything: true } });
  if (!r.ok) throw new StockError(`Cardmarket ha risposto ${r.status}`, 502);
  return new Response(r.body, { headers: { "Content-Type": "application/json", "Cache-Control": "private, max-age=3600" } });
});
app.get("/prices/low-needed", async (c) => c.json({ cards: await lowNeeded(c.env.DB) }));
app.post("/prices/low", async (c) => {
  const { rows } = await c.req.json<{ rows: Array<{ scryfallId: string; eurLow: number | null; eurFoilLow: number | null }> }>();
  await saveLowPrices(c.env.DB, rows);
  return c.json({ ok: true });
});
app.put("/rules/formats/:format", async (c) => {
  const { rule } = await c.req.json<{ rule: string }>();
  await setFormatRule(c.env.DB, c.req.param("format"), rule);
  return c.json({ ok: true });
});
app.put("/rules/cards/:oracleId", async (c) => {
  const { rule, name } = await c.req.json<{ rule: string | null; name: string }>();
  await setCardRule(c.env.DB, c.req.param("oracleId"), name, rule);
  return c.json({ ok: true });
});

app.onError((err, c) => {
  if (err instanceof StockError) return c.json({ error: err.message }, err.status);
  console.error(err);
  return c.json({ error: err.message }, 500);
});

export default { fetch: app.fetch } satisfies ExportedHandler<Env>;
