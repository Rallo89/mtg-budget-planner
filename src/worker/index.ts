import { Hono } from "hono";
import type { ImportChunk, ImportKind } from "../shared/api";
import { collectionSummary, listCollection, type CollectionSort } from "./collection";
import { applyChunk, ImportError, startImport } from "./imports";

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

app.onError((err, c) => {
  if (err instanceof ImportError) return c.json({ error: err.message }, err.status);
  console.error(err);
  return c.json({ error: err.message }, 500);
});

export default { fetch: app.fetch } satisfies ExportedHandler<Env>;
