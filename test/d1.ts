// D1 minimale sopra node:sqlite, per testare le query vere senza Cloudflare.

import { readdirSync, readFileSync } from "node:fs";
import { DatabaseSync, type SQLInputValue } from "node:sqlite";

class Stmt {
  params: SQLInputValue[] = [];
  constructor(
    private readonly db: DatabaseSync,
    readonly sql: string,
  ) {}
  bind(...p: unknown[]) {
    const s = new Stmt(this.db, this.sql);
    s.params = p.map((v) => (typeof v === "boolean" ? Number(v) : (v as SQLInputValue)));
    return s;
  }
  async first<T>() {
    return (this.db.prepare(this.sql).get(...this.params) as T) ?? null;
  }
  async all<T>() {
    return { results: this.db.prepare(this.sql).all(...this.params) as T[], success: true };
  }
  async run() {
    this.db.prepare(this.sql).run(...this.params);
    return { success: true, results: [] };
  }
  exec() {
    const st = this.db.prepare(this.sql);
    return /^\s*(SELECT|WITH)/i.test(this.sql) || /RETURNING/i.test(this.sql)
      ? { results: st.all(...this.params), success: true }
      : (st.run(...this.params), { results: [], success: true });
  }
}

export function testDb(): D1Database {
  const db = new DatabaseSync(":memory:");
  const dir = new URL("../migrations/", import.meta.url);
  for (const f of readdirSync(dir).filter((f) => f.endsWith(".sql")).sort()) db.exec(readFileSync(new URL(f, dir), "utf8"));
  const d1 = {
    prepare: (sql: string) => new Stmt(db, sql),
    async batch(stmts: Stmt[]) {
      db.exec("BEGIN");
      try {
        const out = stmts.map((s) => s.exec());
        db.exec("COMMIT");
        return out;
      } catch (e) {
        db.exec("ROLLBACK");
        throw e;
      }
    },
  };
  return d1 as unknown as D1Database;
}
