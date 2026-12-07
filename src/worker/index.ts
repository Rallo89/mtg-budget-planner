import { Hono } from "hono";
import type { CopyInput, ImportChunk, ImportKind } from "../shared/api";
import type { CardRow, PriceRow } from "../shared/scryfall";
import { collectionSummary, listCollection, type CollectionSort } from "./collection";
import { confirmDelta, deltaPreview, fullExport } from "./exports";
import { applyChunk, startImport } from "./imports";
import { addCopyStatements, cardStatement, priceStatement, removeCopies, StockError } from "./stock";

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

app.onError((err, c) => {
  if (err instanceof StockError) return c.json({ error: err.message }, err.status);
  console.error(err);
  return c.json({ error: err.message }, 500);
});

export default { fetch: app.fetch } satisfies ExportedHandler<Env>;
