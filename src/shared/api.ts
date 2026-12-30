// Contratti tra interfaccia e Worker.

import type { Finish } from "./editions";
import type { CardRow, PriceRow } from "./scryfall";

export type ImportKind = "baseline" | "batch" | "incoming";

export interface CopyInput {
  scryfallId: string;
  finish: Finish;
  condition: string;
  language: string;
  signed: boolean;
  altered: boolean;
  misprint: boolean;
  quantity: number;
  referencePrice: number | null; // centesimi, prezzo di riferimento (Manabox), non pagato
  paidPrice: number | null; // centesimi, prezzo unitario pagato davvero
  acquiredAt: string | null; // ISO
}

export interface ImportChunk {
  cards: CardRow[];
  prices: PriceRow[];
  items: CopyInput[];
}

export interface CollectionSummary {
  entries: number;
  copies: number;
  value: number; // centesimi, ai prezzi più recenti
  unpriced: number; // copie senza prezzo
  incomingCopies: number;
  incomingCost: number;
  lastPriceDay: string | null;
}

export interface CollectionEntry {
  id: number;
  scryfallId: string;
  name: string;
  setCode: string;
  setName: string;
  collectorNumber: string;
  finish: Finish;
  condition: string;
  language: string;
  status: string; // available, reserved, lent_out, incoming (ordinata, non ancora arrivata)
  quantity: number;
  paidPrice: number | null; // media dei prezzi pagati noti
  referencePrice: number | null;
  signed: number;
  altered: number;
  misprint: number;
  price: number | null; // prezzo unitario attuale per la finitura
  imageUri: string | null;
  orderId: number | null; // solo per le copie in arrivo
  orderSource: string | null;
  orderedAt: string | null;
}

/** Dimensione dei blocchi di import: allineata al limite di /cards/collection. */
export const IMPORT_CHUNK_SIZE = 75;
