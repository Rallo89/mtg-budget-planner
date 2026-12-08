// Dati per carte mancanti e piano di acquisto. Il calcolo vero gira nel browser
// (src/shared/planner.ts): qui solo query, già ridotte al minimo indispensabile.

import type { EditionRule, Format } from "../shared/editions";
import type { CardInfo, Coverage, PlanDeck, PlanInput, Printing } from "../shared/planner";
import { budgetView, splitAmount } from "./budget";
import { StockError } from "./stock";

const NEEDED = `SELECT DISTINCT dc.oracle_id FROM deck_cards dc JOIN decks d ON d.id = dc.deck_id
  WHERE d.status IN ('active','future')`;

export async function planData(db: D1Database, ts: string): Promise<PlanInput> {
  const budget = await budgetView(db, new Date(ts).toISOString().slice(0, 7), ts);
  const basisRow = await db.prepare("SELECT value FROM settings WHERE key = 'price_basis'").first<{ value: string }>();
  const priceBasis: PriceBasis = basisRow && JSON.parse(basisRow.value) === "trend" ? "trend" : "low";
  // Con il minimo: se la stampa non ce l'ha ancora, si ripiega sul trend.
  const priceExpr = priceBasis === "low" ? "COALESCE(lp.eur_low, lp.eur)" : "lp.eur";
  const [decks, deckCards, meta, prints, coll, incoming, borrowed, rules, overrides, allow] = await db.batch<
    Record<string, unknown>
  >([
    db.prepare(
      `SELECT id, name, format, status, priority, target_date AS targetDate FROM decks
       WHERE status IN ('active','future')`,
    ),
    db.prepare(
      `SELECT dc.deck_id AS deckId, dc.oracle_id AS oracleId, dc.card_name AS name, dc.quantity, dc.board
       FROM deck_cards dc JOIN decks d ON d.id = dc.deck_id WHERE d.status IN ('active','future')`,
    ),
    db.prepare(
      `SELECT oracle_id AS oracleId, MAX(reserved) AS reserved, MAX(type_line LIKE 'Basic %') AS basic
       FROM cards WHERE oracle_id IN (${NEEDED}) GROUP BY oracle_id`,
    ),
    // Stampa non foil più economica, in assoluto e tra le preferite (old frame / full art).
    db.prepare(
      `WITH p AS (
         SELECT c.oracle_id, c.scryfall_id, c.set_code, c.collector_number, ${priceExpr} AS price,
           lp.eur AS trend, lp.eur_low AS low,
           (c.frame IN ('1993','1997') OR c.full_art = 1) AS preferred
         FROM cards c JOIN latest_prices lp ON lp.scryfall_id = c.scryfall_id
         WHERE c.oracle_id IN (${NEEDED}) AND ${priceExpr} IS NOT NULL AND c.finishes LIKE '%"nonfoil"%'
       ), r AS (
         SELECT p.*,
           ROW_NUMBER() OVER (PARTITION BY oracle_id ORDER BY price, scryfall_id) AS r_any,
           ROW_NUMBER() OVER (PARTITION BY oracle_id, preferred ORDER BY price, scryfall_id) AS r_pref
         FROM p)
       SELECT oracle_id AS oracleId, scryfall_id AS scryfallId, set_code AS setCode,
         collector_number AS collectorNumber, price, trend, low, preferred, r_any AS rAny, r_pref AS rPref
       FROM r WHERE r_any = 1 OR (preferred = 1 AND r_pref = 1)`,
    ),
    db.prepare(
      `SELECT c.oracle_id AS oracleId,
         SUM(CASE WHEN ci.status IN ('available','lent_out') THEN ci.quantity ELSE 0 END) AS owned,
         SUM(CASE WHEN ci.status = 'lent_out' THEN ci.quantity ELSE 0 END) AS lentOut
       FROM collection_items ci JOIN cards c ON c.scryfall_id = ci.scryfall_id
       WHERE c.oracle_id IN (${NEEDED}) GROUP BY c.oracle_id`,
    ),
    db.prepare(
      `SELECT c.oracle_id AS oracleId, SUM(oi.quantity - oi.received_qty) AS n
       FROM order_items oi JOIN orders o ON o.id = oi.order_id JOIN cards c ON c.scryfall_id = oi.scryfall_id
       WHERE o.status IN ('ordered','shipped','problem') AND c.oracle_id IN (${NEEDED})
       GROUP BY c.oracle_id`,
    ),
    db.prepare(
      `SELECT c.oracle_id AS oracleId, SUM(l.quantity) AS n
       FROM loans l JOIN cards c ON c.scryfall_id = l.scryfall_id
       WHERE l.direction = 'in' AND l.returned_at IS NULL AND c.oracle_id IN (${NEEDED})
       GROUP BY c.oracle_id`,
    ),
    db.prepare("SELECT format, rule FROM edition_rules"),
    db.prepare("SELECT oracle_id AS oracleId, rule FROM card_rule_overrides"),
    db.prepare("SELECT value FROM settings WHERE key = 'plan_allow_long'"),
  ]);

  type R<T> = { results: T[] };
  const rows = <T>(r: unknown) => (r as R<T>).results;

  const planDecks: PlanDeck[] = rows<Omit<PlanDeck, "cards">>(decks).map((d) => ({ ...d, cards: [] }));
  const byDeck = new Map(planDecks.map((d) => [d.id, d]));
  for (const c of rows<{ deckId: number; oracleId: string; name: string; quantity: number; board: "main" | "side" }>(deckCards))
    byDeck.get(c.deckId)?.cards.push({ oracleId: c.oracleId, name: c.name, quantity: c.quantity, board: c.board });

  const names = new Map<string, string>();
  for (const d of planDecks) for (const c of d.cards) names.set(c.oracleId, c.name);

  const cards: Record<string, CardInfo> = {};
  for (const m of rows<{ oracleId: string; reserved: number; basic: number }>(meta))
    cards[m.oracleId] = {
      name: names.get(m.oracleId) ?? m.oracleId,
      basic: m.basic === 1,
      reserved: m.reserved === 1,
      cheapestAny: null,
      cheapestPreferred: null,
    };
  for (const p of rows<{ oracleId: string; scryfallId: string; setCode: string; collectorNumber: string; price: number; trend: number | null; low: number | null; preferred: number; rAny: number; rPref: number }>(prints)) {
    const info = cards[p.oracleId];
    if (!info) continue;
    const printing: Printing = {
      scryfallId: p.scryfallId,
      setCode: p.setCode,
      collectorNumber: p.collectorNumber,
      price: p.price,
      trend: p.trend,
      low: p.low,
      preferred: p.preferred === 1,
    };
    if (p.rAny === 1) info.cheapestAny = printing;
    if (p.preferred === 1 && p.rPref === 1) info.cheapestPreferred = printing;
  }

  const coverage: Record<string, Coverage> = {};
  const cov = (id: string) => (coverage[id] ??= { owned: 0, lentOut: 0, incoming: 0, borrowed: 0 });
  for (const r of rows<{ oracleId: string; owned: number; lentOut: number }>(coll)) Object.assign(cov(r.oracleId), { owned: r.owned, lentOut: r.lentOut });
  for (const r of rows<{ oracleId: string; n: number }>(incoming)) cov(r.oracleId).incoming = r.n;
  for (const r of rows<{ oracleId: string; n: number }>(borrowed)) cov(r.oracleId).borrowed = r.n;

  const formatRules = Object.fromEntries(rows<{ format: Format; rule: EditionRule }>(rules).map((r) => [r.format, r.rule])) as Record<Format, EditionRule>;
  const ov = Object.fromEntries(rows<{ oracleId: string; rule: EditionRule }>(overrides).map((r) => [r.oracleId, r.rule]));
  const allowRow = rows<{ value: string }>(allow)[0];

  return {
    decks: planDecks,
    cards,
    coverage,
    formatRules,
    overrides: ov,
    balances: budget.balances,
    monthly: splitAmount(budget.settings.defaultMonthly, budget.settings.split),
    allowLong: allowRow ? JSON.parse(allowRow.value) === true : false,
    priceBasis,
  };
}

export async function setFormatRule(db: D1Database, format: string, rule: string) {
  if (!["standard", "pioneer", "modern", "legacy"].includes(format)) throw new StockError("Formato non valido", 400);
  if (!["any", "preferred"].includes(rule)) throw new StockError("Regola non valida", 400);
  await db.prepare("UPDATE edition_rules SET rule = ? WHERE format = ?").bind(rule, format).run();
}

/** Eccezione per una carta; `rule` null la toglie. */
export async function setCardRule(db: D1Database, oracleId: string, name: string, rule: string | null) {
  if (rule === null) return void (await db.prepare("DELETE FROM card_rule_overrides WHERE oracle_id = ?").bind(oracleId).run());
  if (!["any", "preferred"].includes(rule)) throw new StockError("Regola non valida", 400);
  await db
    .prepare(
      `INSERT INTO card_rule_overrides (oracle_id, card_name, rule) VALUES (?,?,?)
       ON CONFLICT (oracle_id) DO UPDATE SET rule = excluded.rule, card_name = excluded.card_name`,
    )
    .bind(oracleId, name, rule)
    .run();
}

export async function setAllowLong(db: D1Database, allow: boolean) {
  await db
    .prepare("INSERT INTO settings (key, value) VALUES ('plan_allow_long', ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value")
    .bind(JSON.stringify(allow === true))
    .run();
}

export type PriceBasis = "low" | "trend";

export async function setPriceBasis(db: D1Database, basis: string) {
  if (basis !== "low" && basis !== "trend") throw new StockError("Base prezzi non valida", 400);
  await db
    .prepare("INSERT INTO settings (key, value) VALUES ('price_basis', ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value")
    .bind(JSON.stringify(basis))
    .run();
}

/** Stampe dei mazzi il cui prezzo più recente non è ancora stato confrontato col listino Cardmarket. */
export async function lowNeeded(db: D1Database) {
  const res = await db
    .prepare(
      `SELECT c.scryfall_id AS scryfallId, c.cardmarket_id AS cardmarketId
       FROM cards c JOIN latest_prices lp ON lp.scryfall_id = c.scryfall_id
       WHERE c.cardmarket_id IS NOT NULL AND lp.low_checked = 0 AND c.oracle_id IN (${NEEDED})`,
    )
    .all<{ scryfallId: string; cardmarketId: number }>();
  return res.results;
}

/** Salva i minimi sulla riga di prezzo più recente di ogni stampa. */
export async function saveLowPrices(db: D1Database, rows: Array<{ scryfallId: string; eurLow: number | null; eurFoilLow: number | null }>) {
  if (rows.length > 300) throw new StockError("Al massimo 300 righe per richiesta", 400);
  const st = db.prepare(
    `UPDATE card_prices SET eur_low = ?, eur_foil_low = ?, low_checked = 1
     WHERE scryfall_id = ? AND day = (SELECT MAX(day) FROM card_prices WHERE scryfall_id = ?)`,
  );
  if (rows.length) await db.batch(rows.map((r) => st.bind(r.eurLow, r.eurFoilLow, r.scryfallId, r.scryfallId)));
}
