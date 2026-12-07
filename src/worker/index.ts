import { Hono } from "hono";
import { ScryfallClient } from "./scryfall";

export interface Env {
  DB: D1Database;
  ASSETS: Fetcher;
  SCRYFALL_USER_AGENT: string;
}

const app = new Hono<{ Bindings: Env }>().basePath("/api");

app.get("/health", async (c) => {
  const row = await c.env.DB.prepare("SELECT COUNT(*) AS n FROM edition_rules").first<{ n: number }>();
  return c.json({ ok: true, db: row?.n === 4 ? "migrated" : "not-migrated" });
});

app.get("/cards/autocomplete", async (c) => {
  const q = (c.req.query("q") ?? "").trim();
  if (q.length < 2) return c.json({ names: [] });
  const sf = new ScryfallClient(c.env.SCRYFALL_USER_AGENT);
  return c.json({ names: await sf.autocomplete(q) });
});

app.onError((err, c) => {
  console.error(err);
  return c.json({ error: err.message }, 500);
});

export default {
  fetch: app.fetch,
  // Aggiornamento prezzi giornaliero: implementato nel passo 2.
  async scheduled(_event: ScheduledController, _env: Env, _ctx: ExecutionContext) {},
} satisfies ExportedHandler<Env>;
