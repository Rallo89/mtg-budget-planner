// Lettura delle liste in formato testo (Moxfield, MTGGoldfish, Arena, Manabox).
//   4 Ragavan, Nimble Pilferer
//   4x Ragavan, Nimble Pilferer (MH2) 138
//   SB: 2 Mystical Dispute
// Sezioni: "Deck"/"Mainboard" e "Sideboard"; senza intestazioni, ciò che segue la
// prima riga vuota è sideboard. "Maybeboard" e simili vengono ignorate.

export type Board = "main" | "side";

export interface DeckLine {
  name: string;
  quantity: number;
  board: Board;
}

export interface DeckParse {
  lines: DeckLine[];
  errors: string[];
}

const MAIN_HEADERS = /^(deck|main|mainboard|main deck|commander|companion)\s*:?$/i;
const SIDE_HEADERS = /^(sideboard|side|sb)\s*:?$/i;
const SKIP_HEADERS = /^(maybeboard|maybe|considering|tokens?|about|name .*)\s*:?$/i;
const LINE = /^(?:(sb:)\s*)?(\d+)\s*x?\s+(.+?)(?:\s+\([A-Za-z0-9]{2,6}\)(?:\s+[\w★-]+)?)?(?:\s+\*[A-Z]\*)?\s*$/i;

export function parseDeckList(text: string): DeckParse {
  const lines: DeckLine[] = [];
  const errors: string[] = [];
  let board: Board = "main";
  let skipping = false;
  let explicitSections = false;
  let seenCards = false;

  text.split(/\r?\n/).forEach((raw, i) => {
    const line = raw.trim();
    if (line === "") {
      // Senza intestazioni esplicite, la riga vuota separa main e sideboard.
      if (!explicitSections && seenCards) board = "side";
      return;
    }
    if (line.startsWith("//") || line.startsWith("#")) return;
    if (MAIN_HEADERS.test(line)) return void ((board = "main"), (skipping = false), (explicitSections = true));
    if (SIDE_HEADERS.test(line)) return void ((board = "side"), (skipping = false), (explicitSections = true));
    if (SKIP_HEADERS.test(line)) return void ((skipping = true), (explicitSections = true));
    if (skipping) return;
    const m = LINE.exec(line);
    if (!m) return void errors.push(`Riga ${i + 1} non riconosciuta: "${line}"`);
    const quantity = Number(m[2]);
    if (quantity <= 0) return void errors.push(`Riga ${i + 1}: quantità non valida`);
    seenCards = true;
    lines.push({ name: m[3]!.trim(), quantity, board: m[1] ? "side" : board });
  });

  // Stessa carta su più righe della stessa sezione: si sommano.
  const merged = new Map<string, DeckLine>();
  for (const l of lines) {
    const key = `${l.board}|${normalizeName(l.name)}`;
    const prev = merged.get(key);
    if (prev) prev.quantity += l.quantity;
    else merged.set(key, { ...l });
  }
  return { lines: [...merged.values()], errors };
}

/** Chiave di confronto: minuscole, senza accenti, solo il fronte delle carte bifronte. */
export function normalizeName(name: string): string {
  return (name.split(" // ")[0] ?? name)
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .trim();
}

/** Nome da cercare su Scryfall: il solo fronte (il nome completo "A // B" non viene trovato). */
export const lookupName = (name: string) => (name.split(" // ")[0] ?? name).trim();

export function deckToText(lines: DeckLine[]): string {
  const main = lines.filter((l) => l.board === "main").map((l) => `${l.quantity} ${l.name}`);
  const side = lines.filter((l) => l.board === "side").map((l) => `${l.quantity} ${l.name}`);
  return [...main, ...(side.length ? ["", "Sideboard", ...side] : [])].join("\n");
}
