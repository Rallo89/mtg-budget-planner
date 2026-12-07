// Flusso di import eseguito dal browser (o da uno script Node):
// CSV Manabox -> dati Scryfall -> blocchi verso il Worker.

import { IMPORT_CHUNK_SIZE, type CopyInput, type ImportChunk, type ImportKind } from "./api";
import { parseManabox, type ManaboxRow } from "./manabox";
import { ScryfallClient, toCardRow, toPriceRow } from "./scryfall";

export interface ImportReport {
  imported: number; // righe importate
  copies: number;
  skipped: string[]; // motivi
}

export interface ImportDeps {
  scryfall: ScryfallClient;
  /** Chiamata al Worker; base vuota nel browser. */
  api: (path: string, body: unknown) => Promise<unknown>;
  now?: () => Date;
}

export function toCopy(r: ManaboxRow): CopyInput {
  return {
    scryfallId: r.scryfallId,
    finish: r.finish,
    condition: r.condition,
    language: r.language,
    signed: r.signed,
    altered: r.altered,
    misprint: r.misprint,
    quantity: r.quantity,
    referencePrice: r.purchasePrice, // Manabox: prezzo di mercato all'inserimento, non pagato
    paidPrice: null,
    acquiredAt: r.added,
  };
}

export async function runImport(
  csvText: string,
  kind: ImportKind,
  filename: string,
  deps: ImportDeps,
  onProgress: (done: number, total: number) => void = () => {},
): Promise<ImportReport> {
  const { rows, errors } = parseManabox(csvText);
  const skipped = [...errors];
  const valid = rows.filter((r) => {
    if (r.proxy) skipped.push(`${r.name}: proxy, non importata`);
    return !r.proxy;
  });
  if (valid.length === 0) return { imported: 0, copies: 0, skipped };

  const { id } = (await deps.api("/api/imports", { kind, filename })) as { id: number };
  const now = (deps.now ?? (() => new Date()))();
  const day = now.toISOString().slice(0, 10);

  let imported = 0;
  let copies = 0;
  for (let i = 0; i < valid.length; i += IMPORT_CHUNK_SIZE) {
    const part = valid.slice(i, i + IMPORT_CHUNK_SIZE);
    const ids = [...new Set(part.map((r) => r.scryfallId))];
    const { found, notFound } = await deps.scryfall.cardsById(ids);
    const missing = new Set(notFound);
    for (const r of part.filter((r) => missing.has(r.scryfallId)))
      skipped.push(`${r.name} (${r.setCode} #${r.collectorNumber}): non trovata su Scryfall`);
    const items = part.filter((r) => !missing.has(r.scryfallId)).map(toCopy);
    const chunk: ImportChunk = {
      cards: found.map((c) => toCardRow(c, now.toISOString())),
      prices: found.map((c) => toPriceRow(c, day)),
      items,
    };
    // Il Worker ignora un blocco già applicato: ritentare è sicuro.
    await withRetry(() => deps.api(`/api/imports/${id}/chunks/${i / IMPORT_CHUNK_SIZE}`, chunk));
    imported += items.length;
    copies += items.reduce((s, r) => s + r.quantity, 0);
    onProgress(Math.min(i + IMPORT_CHUNK_SIZE, valid.length), valid.length);
  }
  return { imported, copies, skipped };
}

async function withRetry<T>(fn: () => Promise<T>, attempts = 3): Promise<T> {
  for (let n = 1; ; n++) {
    try {
      return await fn();
    } catch (e) {
      if (n >= attempts) throw e;
      await new Promise((r) => setTimeout(r, 500 * 2 ** n));
    }
  }
}
