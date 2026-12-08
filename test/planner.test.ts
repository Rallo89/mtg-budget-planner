import { describe, expect, it } from "vitest";
import { deckToText, normalizeName, parseDeckList } from "../src/shared/decklist";
import { computeGaps, computePlan, shoppingList, type CardInfo, type PlanDeck, type PlanInput, type Printing } from "../src/shared/planner";

describe("liste dei mazzi", () => {
  it("formato Moxfield con set, sideboard esplicito e righe ripetute", () => {
    const { lines, errors } = parseDeckList(`Deck
4 Ragavan, Nimble Pilferer (MH2) 138
2x Fable of the Mirror-Breaker // Reflection of Kiki-Jiki (NEO) 141 *F*
2 Ragavan, Nimble Pilferer

Sideboard
SB: 1 Blood Moon
2 Mystical Dispute (ELD) 58`);
    expect(errors).toEqual([]);
    expect(lines).toEqual([
      { name: "Ragavan, Nimble Pilferer", quantity: 6, board: "main" },
      { name: "Fable of the Mirror-Breaker // Reflection of Kiki-Jiki", quantity: 2, board: "main" },
      { name: "Blood Moon", quantity: 1, board: "side" },
      { name: "Mystical Dispute", quantity: 2, board: "side" },
    ]);
  });

  it("formato MTGGoldfish: la riga vuota separa la sideboard", () => {
    const { lines } = parseDeckList("4 Thoughtseize\n20 Swamp\n\n3 Duress\n");
    expect(lines.map((l) => [l.name, l.board])).toEqual([["Thoughtseize", "main"], ["Swamp", "main"], ["Duress", "side"]]);
  });

  it("ignora maybeboard e segnala righe non valide", () => {
    const { lines, errors } = parseDeckList("4 Opt\nMaybeboard\n1 Brainstorm\nSideboard\nboh\n1 Pyroblast");
    expect(lines.map((l) => l.name)).toEqual(["Opt", "Pyroblast"]);
    expect(errors).toEqual(['Riga 5 non riconosciuta: "boh"']);
  });

  it("nomi: senza accenti, solo il fronte", () => {
    expect(normalizeName("Lim-Dûl's Vault")).toBe("lim-dul's vault");
    expect(normalizeName("Fire // Ice")).toBe("fire");
    expect(parseDeckList(deckToText([{ name: "Opt", quantity: 4, board: "main" }, { name: "Duress", quantity: 2, board: "side" }])).lines)
      .toEqual([{ name: "Opt", quantity: 4, board: "main" }, { name: "Duress", quantity: 2, board: "side" }]);
  });
});

// ---------- Piano ----------

const pr = (id: string, price: number | null, preferred = false): Printing => ({
  scryfallId: id, setCode: "set", collectorNumber: "1", price, preferred,
});
const info = (name: string, any: number | null, pref: number | null = null, over: Partial<CardInfo> = {}): CardInfo => ({
  name, basic: false, reserved: false,
  cheapestAny: any == null && pref == null ? null : pr(`${name}-any`, any),
  cheapestPreferred: pref == null ? null : pr(`${name}-pref`, pref, true),
  ...over,
});
const deck = (id: number, format: PlanDeck["format"], status: PlanDeck["status"], cards: Array<[string, number]>, over: Partial<PlanDeck> = {}): PlanDeck => ({
  id, name: `Mazzo ${id}`, format, status, priority: id, targetDate: null,
  cards: cards.map(([oracleId, quantity]) => ({ oracleId, name: oracleId, quantity, board: "main" })), ...over,
});
const base = (over: Partial<PlanInput>): PlanInput => ({
  decks: [], cards: {}, coverage: {},
  formatRules: { standard: "any", pioneer: "any", modern: "preferred", legacy: "preferred" },
  overrides: {}, balances: { short: 12000, long: 6000, opportunity: 2000 },
  monthly: { short: 12000, long: 6000, opportunity: 2000 }, allowLong: false, ...over,
});
const owned = (n: number, extra = {}) => ({ owned: n, lentOut: 0, incoming: 0, borrowed: 0, ...extra });

describe("carte mancanti", () => {
  it("le copie possedute coprono qualunque stampa; si compra la preferita solo per le mancanti", () => {
    const input = base({
      decks: [deck(1, "modern", "active", [["fetch", 4], ["bolt", 4]])],
      cards: { fetch: info("Fetch", 2000, 3700), bolt: info("Bolt", 100) },
      coverage: { fetch: owned(2), bolt: owned(4) }, // foil, stampe moderne: contano lo stesso
    });
    const { cards, decks } = computeGaps(input);
    const fetch = cards.find((c) => c.oracleId === "fetch")!;
    expect(fetch).toMatchObject({ missing: 2, buyRule: "preferred", unitPrice: 3700 });
    expect(decks[0]).toMatchObject({ totalCards: 8, coveredCards: 6, remainingCost: 7400 });
    // Bolt non ha stampe preferite: ripiego sulla più economica, segnalato.
    expect(computeGaps(base({ ...input, coverage: { fetch: owned(4) } })).cards.find((c) => c.oracleId === "bolt"))
      .toMatchObject({ missing: 4, noPreferredPrinting: true, unitPrice: 100 });
  });

  it("carte condivise contate una volta; mai pagare due volte", () => {
    const input = base({
      decks: [deck(1, "pioneer", "active", [["thoughtseize", 4]]), deck(2, "modern", "future", [["thoughtseize", 3]])],
      cards: { thoughtseize: info("Thoughtseize", 800, 1500) },
    });
    const g = computeGaps(input).cards[0]!;
    expect(g).toMatchObject({ need: 4, missing: 4, buyRule: "preferred", unitPrice: 1500, decks: [1, 2] });
    // L'eccezione sulla carta vince.
    expect(computeGaps({ ...input, overrides: { thoughtseize: "any" } }).cards[0]).toMatchObject({ buyRule: "any", unitPrice: 800 });
  });

  it("in arrivo e in prestito coprono; le terre base sono escluse", () => {
    const input = base({
      decks: [deck(1, "standard", "active", [["a", 4], ["island", 20]])],
      cards: { a: info("A", 500), island: info("Island", 10, null, { basic: true }) },
      coverage: { a: owned(1, { incoming: 2, borrowed: 1 }) },
    });
    const { decks } = computeGaps(input);
    expect(decks[0]).toMatchObject({ totalCards: 4, completion: 1, remainingCost: 0 });
  });
});

describe("piano di acquisto", () => {
  it("completa il mazzo attivo se il budget basta, poi passa al successivo", () => {
    const input = base({
      decks: [
        deck(1, "standard", "active", [["a", 4]], { targetDate: "2026-12-20" }),
        deck(2, "pioneer", "active", [["b", 2]]),
      ],
      cards: { a: info("A", 1000), b: info("B", 3000) },
    });
    const plan = computePlan(input);
    expect(plan.purchases.map((p) => [p.name, p.quantity, p.envelope])).toEqual([["A", 4, "short"], ["B", 2, "short"]]);
    expect(plan.envelopes.short).toMatchObject({ spent: 10000, left: 2000 });
    expect(plan.decks.map((d) => d.completionAfter)).toEqual([1, 1]);
  });

  it("finisci prima di iniziare: se il mazzo non si chiude, il resto si risparmia", () => {
    const input = base({
      decks: [deck(1, "modern", "active", [["big", 4], ["small", 4]]), deck(2, "standard", "active", [["c", 1]])],
      cards: { big: info("Big", null, 5000), small: info("Small", 200), c: info("C", 100) },
    });
    const plan = computePlan(input);
    // Prima le più care: 2 Big (10000), poi 4 Small (800); 1200 restano, C non si compra.
    expect(plan.purchases.map((p) => [p.name, p.quantity])).toEqual([["Big", 2], ["Small", 4]]);
    expect(plan.envelopes.short.left).toBe(1200);
    expect(plan.decks[0]).toMatchObject({ remainingAfter: 10000, monthsToComplete: 1 });
    expect(plan.decks[0]!.note).toContain("si risparmia");
    expect(plan.decks[1]!.completionAfter).toBe(0);
  });

  it("le carte condivise hanno la precedenza e servono a entrambi i mazzi", () => {
    const input = base({
      decks: [deck(1, "modern", "active", [["solo", 1], ["shared", 4]]), deck(2, "modern", "future", [["shared", 4]])],
      cards: { solo: info("Solo", null, 9000), shared: info("Shared", null, 1000) },
      balances: { short: 4000, long: 0, opportunity: 0 },
    });
    const plan = computePlan(input);
    expect(plan.purchases[0]).toMatchObject({ name: "Shared", quantity: 4, sharedWith: ["Mazzo 2"] });
    expect(plan.decks[1]!.completionAfter).toBe(1); // coperto dall'acquisto per il mazzo attivo
  });

  it("lungo termine bloccato finché i mazzi attivi non sono completi, salvo scelta", () => {
    const input = base({
      decks: [deck(1, "modern", "active", [["x", 4]]), deck(2, "legacy", "future", [["dual", 1]])],
      cards: { x: info("X", null, 10000), dual: info("Dual", null, 5000, { reserved: true }) },
    });
    const plan = computePlan(input);
    expect(plan.envelopes.long.blocked).toContain("Bloccata");
    expect(plan.purchases.some((p) => p.envelope === "long")).toBe(false);
    const unlocked = computePlan({ ...input, allowLong: true });
    expect(unlocked.purchases.find((p) => p.envelope === "long")).toMatchObject({ name: "Dual", quantity: 1 });
    expect(unlocked.purchases.find((p) => p.envelope === "long")!.reason).toContain("Reserved List");
  });

  it("stima dei mesi per completare un mazzo futuro", () => {
    const input = base({
      decks: [deck(2, "legacy", "future", [["dual", 4]])],
      cards: { dual: info("Dual", null, 60000, { reserved: true }) },
      balances: { short: 0, long: 6000, opportunity: 0 },
    });
    const plan = computePlan(input);
    expect(plan.purchases).toEqual([]); // 60 € non bastano per una copia da 600 €
    expect(plan.decks[0]).toMatchObject({ remainingAfter: 240000, monthsToComplete: 40 });
  });

  it("carte senza prezzo: segnalate, il mazzo non risulta completabile", () => {
    const input = base({
      decks: [deck(1, "standard", "active", [["np", 2], ["ok", 1]])],
      cards: { np: info("NP", null), ok: info("OK", 100) },
    });
    const plan = computePlan(input);
    expect(plan.purchases.map((p) => p.name)).toEqual(["OK"]);
    expect(plan.decks[0]).toMatchObject({ unpriced: 2 });
    expect(plan.decks[0]!.note).toContain("senza prezzo");
  });

  it("lista per Cardmarket", () => {
    const plan = computePlan(base({ decks: [deck(1, "standard", "active", [["a", 3]])], cards: { a: info("A", 100) } }));
    expect(shoppingList(plan.purchases)).toBe("3 A");
  });
});
