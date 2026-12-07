// Formato CSV di Manabox: lettura (import) e scrittura (export).

import { parseCsv, toCsv } from "./csv";
import type { Finish } from "./editions";
import { parsePrice } from "./money";

export const MANABOX_HEADER = [
  "Name",
  "Set code",
  "Set name",
  "Collector number",
  "Foil",
  "Rarity",
  "Quantity",
  "ManaBox ID",
  "Scryfall ID",
  "Purchase price",
  "Misprint",
  "Altered",
  "Signed",
  "Condition",
  "Language",
  "Proxy",
  "Purchase price currency",
  "Added",
] as const;

export interface ManaboxRow {
  name: string;
  setCode: string;
  setName: string;
  collectorNumber: string;
  finish: Finish;
  rarity: string;
  quantity: number;
  manaboxId: string;
  scryfallId: string;
  purchasePrice: number | null; // centesimi
  misprint: boolean;
  altered: boolean;
  signed: boolean;
  condition: string;
  language: string;
  proxy: boolean;
  added: string | null; // ISO
}

export interface ParseResult {
  rows: ManaboxRow[];
  errors: string[]; // righe scartate, con motivo
}

const FINISH_FROM_MANABOX: Record<string, Finish> = { normal: "nonfoil", foil: "foil", etched: "etched" };
const FINISH_TO_MANABOX: Record<Finish, string> = { nonfoil: "normal", foil: "foil", etched: "etched" };

const REQUIRED = ["Name", "Quantity", "Scryfall ID"] as const;

export function parseManabox(text: string): ParseResult {
  const table = parseCsv(text);
  const header = table[0];
  if (!header) return { rows: [], errors: ["File vuoto"] };
  const idx = new Map(header.map((h, i) => [h.trim().toLowerCase(), i]));
  const missing = REQUIRED.filter((h) => !idx.has(h.toLowerCase()));
  if (missing.length) return { rows: [], errors: [`Colonne mancanti: ${missing.join(", ")}`] };

  const get = (r: string[], col: string) => {
    const i = idx.get(col.toLowerCase());
    return i === undefined ? "" : (r[i] ?? "").trim();
  };
  const bool = (v: string) => v.toLowerCase() === "true";

  const rows: ManaboxRow[] = [];
  const errors: string[] = [];
  table.slice(1).forEach((r, n) => {
    const line = n + 2;
    const name = get(r, "Name");
    const scryfallId = get(r, "Scryfall ID");
    const quantity = Number(get(r, "Quantity"));
    const finish = FINISH_FROM_MANABOX[get(r, "Foil").toLowerCase() || "normal"];
    if (!scryfallId) return errors.push(`Riga ${line} (${name}): Scryfall ID mancante`);
    if (!Number.isInteger(quantity) || quantity <= 0)
      return errors.push(`Riga ${line} (${name}): quantità non valida`);
    if (!finish) return errors.push(`Riga ${line} (${name}): finitura "${get(r, "Foil")}" sconosciuta`);
    const currency = get(r, "Purchase price currency");
    rows.push({
      name,
      setCode: get(r, "Set code"),
      setName: get(r, "Set name"),
      collectorNumber: get(r, "Collector number"),
      finish,
      rarity: get(r, "Rarity"),
      quantity,
      manaboxId: get(r, "ManaBox ID"),
      scryfallId,
      // Solo prezzi in euro; altre valute non convertite.
      purchasePrice: currency === "" || currency === "EUR" ? parsePrice(get(r, "Purchase price")) : null,
      misprint: bool(get(r, "Misprint")),
      altered: bool(get(r, "Altered")),
      signed: bool(get(r, "Signed")),
      condition: get(r, "Condition") || "near_mint",
      language: get(r, "Language") || "en",
      proxy: bool(get(r, "Proxy")),
      added: get(r, "Added") || null,
    });
  });
  return { rows, errors };
}

export interface ExportItem {
  name: string;
  setCode: string;
  setName: string;
  collectorNumber: string;
  finish: Finish;
  rarity: string;
  quantity: number;
  scryfallId: string;
  purchasePrice: number | null;
  misprint: boolean;
  altered: boolean;
  signed: boolean;
  condition: string;
  language: string;
  added?: string | null;
}

export function toManaboxCsv(items: ExportItem[]): string {
  return toCsv([
    [...MANABOX_HEADER],
    ...items.map((i) => [
      i.name,
      i.setCode.toUpperCase(),
      i.setName,
      i.collectorNumber,
      FINISH_TO_MANABOX[i.finish],
      i.rarity,
      String(i.quantity),
      "",
      i.scryfallId,
      i.purchasePrice == null ? "" : (i.purchasePrice / 100).toFixed(2),
      String(i.misprint),
      String(i.altered),
      String(i.signed),
      i.condition,
      i.language,
      "false",
      "EUR",
      i.added ?? "",
    ]),
  ]);
}
