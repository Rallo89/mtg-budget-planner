// Aggiornamento prezzi giornaliero verso D1: trend da Scryfall, minimo dal listino Cardmarket.
// Gira su GitHub Actions (gratuito) perché il piano gratuito dei Worker
// concede solo 10 ms di CPU per esecuzione.
//
//   npx tsx scripts/refresh-prices.ts --local    # database di sviluppo
//   npx tsx scripts/refresh-prices.ts --remote   # database su Cloudflare

import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { indexGuide, PRICE_GUIDE_URL, type GuideEntry } from "../src/shared/cardmarket";
import { ScryfallClient, toPriceRow } from "../src/shared/scryfall";

const target = process.argv.includes("--remote") ? "--remote" : "--local";
const DB = "mtg";

function d1<T>(args: string[]): T[] {
  const out = execFileSync("npx", ["wrangler", "d1", "execute", DB, target, "--json", ...args], {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "inherit"],
    maxBuffer: 64 * 1024 * 1024,
  });
  const parsed = JSON.parse(out) as Array<{ results: T[] }>;
  return parsed.flatMap((p) => p.results);
}

const sqlValue = (v: number | string | null) =>
  v === null ? "NULL" : typeof v === "number" ? String(v) : `'${v.replaceAll("'", "''")}'`;

// Stampe da seguire: possedute, ordinate, in prestito, e tutte le stampe delle carte nei mazzi.
const TRACKED = `
  SELECT scryfall_id FROM collection_items
  UNION SELECT oi.scryfall_id FROM order_items oi JOIN orders o ON o.id = oi.order_id
        WHERE o.status IN ('ordered','shipped','problem')
  UNION SELECT scryfall_id FROM loans WHERE returned_at IS NULL
  UNION SELECT c.scryfall_id FROM cards c JOIN deck_cards dc ON dc.oracle_id = c.oracle_id
        JOIN decks d ON d.id = dc.deck_id WHERE d.status IN ('active','future')`;

async function main() {
  const day = new Date().toISOString().slice(0, 10);
  const ids = d1<{ scryfall_id: string }>([
    "--command",
    `SELECT scryfall_id FROM (${TRACKED})
     WHERE scryfall_id NOT IN (SELECT scryfall_id FROM card_prices WHERE day = '${day}')`,
  ]).map((r) => r.scryfall_id);
  console.log(`${ids.length} stampe da aggiornare per il ${day} (${target})`);
  if (ids.length === 0) return;

  const sf = new ScryfallClient("mtg-budget-planner/0.1");
  const { found, notFound } = await sf.cardsById(ids);
  if (notFound.length) console.warn(`Non trovate su Scryfall: ${notFound.join(", ")}`);

  const res = await fetch(PRICE_GUIDE_URL);
  if (!res.ok) throw new Error(`Listino Cardmarket: ${res.status}`);
  const guide = indexGuide((await res.json()) as { priceGuides: GuideEntry[] });

  const values = found.map((c) => {
    const p = toPriceRow(c, day);
    const low = c.cardmarket_id ? guide.get(c.cardmarket_id) : undefined;
    return `(${[p.scryfall_id, p.day, p.eur, p.eur_foil, p.usd, low?.eurLow ?? null, low?.eurFoilLow ?? null, 1].map(sqlValue).join(",")})`;
  });
  const cmIds = found
    .filter((c) => c.cardmarket_id)
    .map((c) => `UPDATE cards SET cardmarket_id = ${c.cardmarket_id} WHERE scryfall_id = ${sqlValue(c.id)} AND cardmarket_id IS NULL;`);

  const dir = mkdtempSync(join(tmpdir(), "prices-"));
  try {
    const file = join(dir, "prices.sql");
    const statements: string[] = [];
    for (let i = 0; i < values.length; i += 500)
      statements.push(
        `INSERT OR REPLACE INTO card_prices (scryfall_id, day, eur, eur_foil, usd, eur_low, eur_foil_low, low_checked) VALUES\n${values.slice(i, i + 500).join(",\n")};`,
      );
    statements.push(...cmIds);
    writeFileSync(file, statements.join("\n"));
    d1(["--file", file]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
  console.log(`Prezzi salvati: ${values.length}`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
