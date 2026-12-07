// Budget come registro di movimenti. Il saldo di una busta è la somma di tutti i
// suoi movimenti: ciò che non si spende passa da solo al mese successivo.

import { StockError } from "./stock";

export type Envelope = "short" | "long" | "opportunity";
export const ENVELOPES: Envelope[] = ["short", "long", "opportunity"];

export interface Split {
  short: number;
  long: number;
  opportunity: number;
}

/** Mese corrente (YYYY-MM) nel fuso italiano. */
export function currentMonth(d = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Rome", year: "numeric", month: "2-digit" })
    .format(d)
    .slice(0, 7);
}

/** Data corrente (YYYY-MM-DD) nel fuso italiano. */
export function today(d = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Rome" }).format(d);
}

export function monthsBetween(from: string, to: string): string[] {
  const out: string[] = [];
  let [y, m] = from.split("-").map(Number) as [number, number];
  const [ty, tm] = to.split("-").map(Number) as [number, number];
  while (y < ty || (y === ty && m <= tm)) {
    out.push(`${y}-${String(m).padStart(2, "0")}`);
    m++;
    if (m > 12) {
      m = 1;
      y++;
    }
  }
  return out;
}

/** Divide l'importo tra le buste; gli arrotondamenti vanno al breve termine. */
export function splitAmount(amount: number, split: Split): Record<Envelope, number> {
  const long = Math.floor((amount * split.long) / 100);
  const opportunity = Math.floor((amount * split.opportunity) / 100);
  return { short: amount - long - opportunity, long, opportunity };
}

async function getSetting<T>(db: D1Database, key: string): Promise<T | null> {
  const row = await db.prepare("SELECT value FROM settings WHERE key = ?").bind(key).first<{ value: string }>();
  return row ? (JSON.parse(row.value) as T) : null;
}

function setSetting(db: D1Database, key: string, value: unknown) {
  return db
    .prepare("INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value")
    .bind(key, JSON.stringify(value));
}

function allowanceStatements(db: D1Database, month: string, amount: number, split: Split, ts: string) {
  const parts = splitAmount(amount, split);
  return ENVELOPES.filter((e) => parts[e] !== 0).map((e) =>
    db
      .prepare("INSERT INTO ledger_entries (ts, month, kind, envelope, amount, note) VALUES (?, ?, 'allowance', ?, ?, ?)")
      .bind(ts, month, e, parts[e], `Budget di ${month}`),
  );
}

/** Crea gli stanziamenti mensili mancanti, dal mese di partenza a quello corrente. */
export async function ensureAllowances(db: D1Database, month: string, ts: string): Promise<void> {
  let start = await getSetting<string>(db, "budget_start_month");
  if (!start) {
    start = month;
    await setSetting(db, "budget_start_month", start).run();
  }
  const [done, budgets, def, split] = await Promise.all([
    db
      .prepare("SELECT DISTINCT month FROM ledger_entries WHERE kind = 'allowance' OR ref_type = 'allowance_marker'")
      .all<{ month: string }>(),
    db.prepare("SELECT month, amount FROM monthly_budgets").all<{ month: string; amount: number }>(),
    getSetting<number>(db, "default_monthly_budget"),
    getSetting<Split>(db, "envelope_split"),
  ]);
  const have = new Set(done.results.map((r) => r.month));
  const custom = new Map(budgets.results.map((r) => [r.month, r.amount]));
  const stmts = monthsBetween(start, month)
    .filter((m) => !have.has(m))
    .flatMap((m) => {
      const amount = custom.get(m) ?? def ?? 0;
      // Un mese a 0 € lascia comunque traccia, per non essere ricreato.
      return amount === 0
        ? [
            db
              .prepare(
                "INSERT INTO ledger_entries (ts, month, kind, envelope, amount, ref_type, note) VALUES (?, ?, 'adjust', 'short', 0, 'allowance_marker', 'Nessun budget')",
              )
              .bind(ts, m),
          ]
        : allowanceStatements(db, m, amount, split!, ts);
    });
  if (stmts.length) await db.batch(stmts);
}

/** Cambia il budget di un mese (anche passato) e ricalcola il suo stanziamento. */
export async function setMonthBudget(db: D1Database, month: string, amount: number, ts: string) {
  if (!/^\d{4}-\d{2}$/.test(month)) throw new StockError("Mese non valido", 400);
  if (!Number.isInteger(amount) || amount < 0) throw new StockError("Importo non valido", 400);
  const split = (await getSetting<Split>(db, "envelope_split"))!;
  const start = await getSetting<string>(db, "budget_start_month");
  const active = start !== null && month >= start && month <= currentMonth();
  await db.batch([
    db
      .prepare("INSERT INTO monthly_budgets (month, amount) VALUES (?, ?) ON CONFLICT (month) DO UPDATE SET amount = excluded.amount")
      .bind(month, amount),
    ...(active
      ? [
          db
            .prepare("DELETE FROM ledger_entries WHERE month = ? AND (kind = 'allowance' OR ref_type = 'allowance_marker')")
            .bind(month),
          ...(amount === 0
            ? [
                db
                  .prepare(
                    "INSERT INTO ledger_entries (ts, month, kind, envelope, amount, ref_type, note) VALUES (?, ?, 'adjust', 'short', 0, 'allowance_marker', 'Nessun budget')",
                  )
                  .bind(ts, month),
              ]
            : allowanceStatements(db, month, amount, split, ts)),
        ]
      : []),
  ]);
}

export interface BudgetSettings {
  defaultMonthly: number;
  split: Split;
  extraIncomeEnvelope: Envelope;
  startMonth: string | null;
}

export async function getBudgetSettings(db: D1Database): Promise<BudgetSettings> {
  const [defaultMonthly, split, extraIncomeEnvelope, startMonth] = await Promise.all([
    getSetting<number>(db, "default_monthly_budget"),
    getSetting<Split>(db, "envelope_split"),
    getSetting<Envelope>(db, "extra_income_envelope"),
    getSetting<string>(db, "budget_start_month"),
  ]);
  return { defaultMonthly: defaultMonthly ?? 0, split: split!, extraIncomeEnvelope: extraIncomeEnvelope ?? "long", startMonth };
}

/** Impostazioni: valgono per i mesi non ancora stanziati (i mesi passati restano com'erano). */
export async function saveBudgetSettings(db: D1Database, s: Partial<BudgetSettings>) {
  const stmts: D1PreparedStatement[] = [];
  if (s.defaultMonthly !== undefined) {
    if (!Number.isInteger(s.defaultMonthly) || s.defaultMonthly < 0) throw new StockError("Budget non valido", 400);
    stmts.push(setSetting(db, "default_monthly_budget", s.defaultMonthly));
  }
  if (s.split) {
    const vals = ENVELOPES.map((e) => s.split![e]);
    if (vals.some((v) => !Number.isInteger(v) || v < 0) || vals.reduce((a, b) => a + b, 0) !== 100)
      throw new StockError("Le percentuali delle buste devono sommare a 100", 400);
    stmts.push(setSetting(db, "envelope_split", s.split));
  }
  if (s.extraIncomeEnvelope) {
    if (!ENVELOPES.includes(s.extraIncomeEnvelope)) throw new StockError("Busta non valida", 400);
    stmts.push(setSetting(db, "extra_income_envelope", s.extraIncomeEnvelope));
  }
  if (s.startMonth) {
    if (!/^\d{4}-\d{2}$/.test(s.startMonth)) throw new StockError("Mese non valido", 400);
    // Spostare la partenza in avanti toglie gli stanziamenti dei mesi precedenti.
    stmts.push(
      setSetting(db, "budget_start_month", s.startMonth),
      db
        .prepare("DELETE FROM ledger_entries WHERE month < ? AND (kind = 'allowance' OR ref_type = 'allowance_marker')")
        .bind(s.startMonth),
    );
  }
  if (stmts.length) await db.batch(stmts);
}

export interface LedgerInput {
  kind: "extra" | "adjust";
  envelope: Envelope;
  amount: number; // con segno
  note?: string;
}

export async function addLedgerEntry(db: D1Database, e: LedgerInput, ts: string) {
  if (!["extra", "adjust"].includes(e.kind)) throw new StockError("Tipo non valido", 400);
  if (!ENVELOPES.includes(e.envelope)) throw new StockError("Busta non valida", 400);
  if (!Number.isInteger(e.amount) || e.amount === 0) throw new StockError("Importo non valido", 400);
  if (e.kind === "extra" && e.amount < 0) throw new StockError("Un'entrata extra deve essere positiva", 400);
  await db
    .prepare("INSERT INTO ledger_entries (ts, month, kind, envelope, amount, note) VALUES (?, ?, ?, ?, ?, ?)")
    .bind(ts, currentMonth(new Date(ts)), e.kind, e.envelope, e.amount, e.note ?? null)
    .run();
}

export async function transfer(db: D1Database, from: Envelope, to: Envelope, amount: number, ts: string) {
  if (!ENVELOPES.includes(from) || !ENVELOPES.includes(to) || from === to) throw new StockError("Buste non valide", 400);
  if (!Number.isInteger(amount) || amount <= 0) throw new StockError("Importo non valido", 400);
  const month = currentMonth(new Date(ts));
  const ins = "INSERT INTO ledger_entries (ts, month, kind, envelope, amount, note) VALUES (?, ?, 'transfer', ?, ?, ?)";
  await db.batch([
    db.prepare(ins).bind(ts, month, from, -amount, `Verso ${to}`),
    db.prepare(ins).bind(ts, month, to, amount, `Da ${from}`),
  ]);
}

export async function deleteLedgerEntry(db: D1Database, id: number) {
  const row = await db
    .prepare("SELECT kind FROM ledger_entries WHERE id = ?")
    .bind(id)
    .first<{ kind: string }>();
  if (!row) throw new StockError("Movimento inesistente", 404);
  if (!["extra", "adjust"].includes(row.kind))
    throw new StockError("Si cancellano solo entrate extra e rettifiche: gli altri movimenti seguono ordini, vendite e budget", 409);
  await db.prepare("DELETE FROM ledger_entries WHERE id = ?").bind(id).run();
}

export interface BudgetView {
  month: string;
  monthBudget: number;
  balances: Record<Envelope, number>;
  monthTotals: { allowance: number; spent: number; income: number };
  entries: Array<{ id: number; ts: string; kind: string; envelope: Envelope; amount: number; note: string | null; refType: string | null; refId: number | null }>;
  settings: BudgetSettings;
}

export async function budgetView(db: D1Database, month: string, ts: string): Promise<BudgetView> {
  await ensureAllowances(db, currentMonth(new Date(ts)), ts);
  const [bal, totals, entries, settings] = await Promise.all([
    db
      .prepare("SELECT envelope, SUM(amount) AS total FROM ledger_entries WHERE month <= ? GROUP BY envelope")
      .bind(month)
      .all<{ envelope: Envelope; total: number }>(),
    db
      .prepare(
        `SELECT
           COALESCE(SUM(CASE WHEN kind = 'allowance' THEN amount END), 0) AS allowance,
           COALESCE(-SUM(CASE WHEN kind = 'purchase' THEN amount END), 0) AS spent,
           COALESCE(SUM(CASE WHEN kind IN ('sale','extra') THEN amount END), 0) AS income
         FROM ledger_entries WHERE month = ?`,
      )
      .bind(month)
      .first<{ allowance: number; spent: number; income: number }>(),
    db
      .prepare(
        `SELECT id, ts, kind, envelope, amount, note, ref_type AS refType, ref_id AS refId
         FROM ledger_entries WHERE month = ? AND amount <> 0 ORDER BY ts DESC, id DESC`,
      )
      .bind(month)
      .all<BudgetView["entries"][number]>(),
    getBudgetSettings(db),
  ]);
  const balances = { short: 0, long: 0, opportunity: 0 };
  for (const r of bal.results) balances[r.envelope] = r.total;
  return {
    month,
    monthBudget: totals!.allowance,
    balances,
    monthTotals: totals!,
    entries: entries.results,
    settings,
  };
}
