// Carte mancanti e piano di acquisto. Funzioni pure: girano nel browser
// (il Worker gratuito ha 10 ms di CPU) e si testano senza database.
//
// Regole (SPEC.md):
// - qualsiasi copia posseduta copre il fabbisogno; la regola di edizione decide
//   solo quale stampa suggerire per le copie mancanti;
// - carte condivise contate una sola volta (le copie si spostano tra mazzi);
// - mai pagare due volte: se un mazzo con regola "preferita" ha bisogno della carta,
//   si suggerisce la stampa preferita anche per i mazzi con regola "qualsiasi";
// - finisci prima di iniziare: si compra per un mazzo alla volta, nell'ordine di
//   priorità; se un mazzo non si completa, i soldi restanti si risparmiano;
// - la busta "lungo termine" si usa solo quando i mazzi attivi sono completi,
//   salvo scelta esplicita.

import type { EditionRule, Format } from "./editions";

export type Envelope = "short" | "long" | "opportunity";
export type DeckStatus = "active" | "future";

export interface PlanDeck {
  id: number;
  name: string;
  format: Format;
  status: DeckStatus;
  priority: number; // 1 = massima
  targetDate: string | null;
  cards: Array<{ oracleId: string; name: string; quantity: number; board: "main" | "side" }>;
}

export interface Printing {
  scryfallId: string;
  setCode: string;
  collectorNumber: string;
  price: number | null; // centesimi, non foil: quello usato dal piano (minimo o trend)
  trend?: number | null; // trend Cardmarket (da Scryfall)
  low?: number | null; // minimo Cardmarket, qualsiasi condizione e lingua
  preferred: boolean; // old frame o full art
}

export interface CardInfo {
  name: string;
  basic: boolean;
  reserved: boolean;
  cheapestAny: Printing | null;
  cheapestPreferred: Printing | null;
}

export interface Coverage {
  owned: number; // disponibili + prestate ad altri (tornano)
  lentOut: number;
  incoming: number; // ordinate, non ancora arrivate
  borrowed: number; // ricevute in prestito
}

export interface PlanInput {
  decks: PlanDeck[];
  cards: Record<string, CardInfo>;
  coverage: Record<string, Coverage>;
  formatRules: Record<Format, EditionRule>;
  overrides: Record<string, EditionRule>;
  balances: Record<Envelope, number>;
  monthly: Record<Envelope, number>; // stanziamento mensile per busta
  allowLong: boolean;
  priceBasis?: "low" | "trend";
}

// ---------------- Carte mancanti ----------------

export interface CardGap {
  oracleId: string;
  name: string;
  need: number; // copie necessarie (massimo tra i mazzi)
  covered: number;
  missing: number;
  buyRule: EditionRule;
  printing: Printing | null; // stampa suggerita per l'acquisto
  noPreferredPrinting: boolean; // regola preferita ma nessuna stampa old frame / full art in vendita
  unitPrice: number | null;
  decks: number[]; // mazzi che la usano
  reserved: boolean;
  coverage: Coverage;
}

export interface DeckGap {
  deckId: number;
  name: string;
  status: DeckStatus;
  totalCards: number; // senza terre base
  coveredCards: number;
  completion: number; // 0..1
  missing: Array<{ oracleId: string; name: string; missing: number; unitPrice: number | null }>;
  remainingCost: number; // solo carte con prezzo
  unpriced: number; // copie mancanti senza prezzo
}

const deckQty = (d: PlanDeck, oracleId: string) =>
  d.cards.filter((c) => c.oracleId === oracleId).reduce((s, c) => s + c.quantity, 0);

const coveredOf = (c: Coverage | undefined) => (c ? c.owned + c.incoming + c.borrowed : 0);

const ruleFor = (input: PlanInput, d: PlanDeck, oracleId: string): EditionRule =>
  input.overrides[oracleId] ?? input.formatRules[d.format];

export function computeGaps(input: PlanInput, extra: Record<string, number> = {}): { cards: CardGap[]; decks: DeckGap[] } {
  const ids = new Set(input.decks.flatMap((d) => d.cards.map((c) => c.oracleId)));
  const cards: CardGap[] = [];
  for (const oracleId of ids) {
    const info = input.cards[oracleId];
    if (!info || info.basic) continue;
    const using = input.decks.filter((d) => deckQty(d, oracleId) > 0);
    const needPref = Math.max(0, ...using.filter((d) => ruleFor(input, d, oracleId) === "preferred").map((d) => deckQty(d, oracleId)));
    const need = Math.max(...using.map((d) => deckQty(d, oracleId)));
    const coverage = input.coverage[oracleId] ?? { owned: 0, lentOut: 0, incoming: 0, borrowed: 0 };
    const covered = coveredOf(coverage) + (extra[oracleId] ?? 0);
    const missing = Math.max(0, need - covered);
    // Mai pagare due volte: se servono copie "preferite", si comprano preferite.
    const buyRule: EditionRule = needPref > covered ? "preferred" : "any";
    const printing = buyRule === "preferred" ? (info.cheapestPreferred ?? info.cheapestAny) : info.cheapestAny;
    cards.push({
      oracleId,
      name: info.name,
      need,
      covered,
      missing,
      buyRule,
      printing,
      noPreferredPrinting: buyRule === "preferred" && !info.cheapestPreferred,
      unitPrice: printing?.price ?? null,
      decks: using.map((d) => d.id),
      reserved: info.reserved,
      coverage,
    });
  }
  cards.sort((a, b) => b.missing - a.missing || a.name.localeCompare(b.name));
  const byId = new Map(cards.map((c) => [c.oracleId, c]));

  const decks: DeckGap[] = input.decks.map((d) => {
    const lines = aggregate(d).filter((l) => byId.has(l.oracleId));
    let total = 0;
    let coveredCards = 0;
    let cost = 0;
    let unpriced = 0;
    const missing: DeckGap["missing"] = [];
    for (const l of lines) {
      const g = byId.get(l.oracleId)!;
      const have = Math.min(l.quantity, g.covered);
      total += l.quantity;
      coveredCards += have;
      const lack = l.quantity - have;
      if (lack > 0) {
        missing.push({ oracleId: l.oracleId, name: g.name, missing: lack, unitPrice: g.unitPrice });
        if (g.unitPrice == null) unpriced += lack;
        else cost += lack * g.unitPrice;
      }
    }
    return {
      deckId: d.id,
      name: d.name,
      status: d.status,
      totalCards: total,
      coveredCards,
      completion: total === 0 ? 1 : coveredCards / total,
      missing: missing.sort((a, b) => (b.unitPrice ?? 0) * b.missing - (a.unitPrice ?? 0) * a.missing),
      remainingCost: cost,
      unpriced,
    };
  });
  return { cards, decks };
}

/** Somma main e side della stessa carta. */
function aggregate(d: PlanDeck) {
  const m = new Map<string, number>();
  for (const c of d.cards) m.set(c.oracleId, (m.get(c.oracleId) ?? 0) + c.quantity);
  return [...m].map(([oracleId, quantity]) => ({ oracleId, quantity }));
}

// ---------------- Piano di acquisto ----------------

export interface Purchase {
  oracleId: string;
  name: string;
  printing: Printing;
  quantity: number;
  unitPrice: number;
  total: number;
  envelope: Envelope;
  deckId: number;
  deckName: string;
  sharedWith: string[]; // altri mazzi che la usano
  reason: string;
}

export interface EnvelopePlan {
  balance: number;
  spent: number;
  left: number;
  blocked: string | null;
}

export interface DeckOutlook {
  deckId: number;
  name: string;
  status: DeckStatus;
  envelope: Envelope;
  completionNow: number;
  completionAfter: number;
  remainingNow: number;
  remainingAfter: number;
  unpriced: number;
  monthsToComplete: number | null; // con lo stanziamento mensile della busta; null se impossibile stimare
  note: string | null;
}

export interface Plan {
  purchases: Purchase[];
  envelopes: Record<"short" | "long", EnvelopePlan>;
  decks: DeckOutlook[];
  gaps: CardGap[];
}

/** Ordine dei mazzi: data del torneo più vicina, poi priorità, poi nome. */
export function deckOrder(a: PlanDeck, b: PlanDeck) {
  const da = a.targetDate ?? "9999-12-31";
  const db = b.targetDate ?? "9999-12-31";
  return da.localeCompare(db) || a.priority - b.priority || a.name.localeCompare(b.name);
}

export function computePlan(input: PlanInput): Plan {
  const before = computeGaps(input);
  const bought: Record<string, number> = {};
  const purchases: Purchase[] = [];
  const deckById = new Map(input.decks.map((d) => [d.id, d]));
  const notes = new Map<number, string>();

  const runEnvelope = (envelope: "short" | "long", decks: PlanDeck[]): EnvelopePlan => {
    let money = Math.max(0, input.balances[envelope]);
    const balance = input.balances[envelope];
    for (const d of [...decks].sort(deckOrder)) {
      const gaps = new Map(computeGaps(input, bought).cards.map((g) => [g.oracleId, g]));
      const lines = aggregate(d)
        .map((l) => {
          const g = gaps.get(l.oracleId);
          if (!g) return null;
          const lack = Math.max(0, l.quantity - g.covered);
          return lack > 0 ? { g, lack } : null;
        })
        .filter((x): x is { g: CardGap; lack: number } => x !== null);
      if (lines.length === 0) continue;

      const priced = lines.filter((l) => l.g.unitPrice != null && l.g.printing);
      const unpriced = lines.length - priced.length;
      // Prima le carte condivise, poi (lungo termine) la Reserved List, poi le più care:
      // le economiche si chiudono facilmente alla fine.
      priced.sort(
        (a, b) =>
          b.g.decks.length - a.g.decks.length ||
          (envelope === "long" ? Number(b.g.reserved) - Number(a.g.reserved) : 0) ||
          b.g.unitPrice! - a.g.unitPrice!,
      );
      let completed = unpriced === 0;
      for (const { g, lack } of priced) {
        const unit = g.unitPrice!;
        const qty = Math.min(lack, Math.floor(money / unit));
        if (qty < lack) completed = false;
        if (qty === 0) continue;
        money -= qty * unit;
        bought[g.oracleId] = (bought[g.oracleId] ?? 0) + qty;
        const others = g.decks.filter((id) => id !== d.id).map((id) => deckById.get(id)!.name);
        purchases.push({
          oracleId: g.oracleId,
          name: g.name,
          printing: g.printing!,
          quantity: qty,
          unitPrice: unit,
          total: qty * unit,
          envelope,
          deckId: d.id,
          deckName: d.name,
          sharedWith: others,
          reason: reasonFor(g, others, envelope),
        });
      }
      if (!completed) {
        // Finisci prima di iniziare: il resto della busta si risparmia per questo mazzo.
        notes.set(
          d.id,
          unpriced > 0
            ? `${unpriced} carte senza prezzo: completale a mano`
            : "Budget non sufficiente: il resto della busta si risparmia per questo mazzo",
        );
        break;
      }
    }
    return { balance, spent: Math.max(0, balance) - money, left: money, blocked: null };
  };

  const active = input.decks.filter((d) => d.status === "active");
  const future = input.decks.filter((d) => d.status === "future");
  const short = runEnvelope("short", active);
  const activeDone = computeGaps(input, bought).decks.filter((g) => g.status === "active").every((g) => g.completion === 1);
  let long: EnvelopePlan;
  if (input.allowLong || activeDone) long = runEnvelope("long", future);
  else
    long = {
      balance: input.balances.long,
      spent: 0,
      left: Math.max(0, input.balances.long),
      blocked: "Bloccata finché i mazzi attivi non sono completi (finisci prima di iniziare)",
    };

  const after = computeGaps(input, bought);
  const afterById = new Map(after.decks.map((g) => [g.deckId, g]));
  const decks: DeckOutlook[] = before.decks.map((b) => {
    const a = afterById.get(b.deckId)!;
    const envelope: Envelope = b.status === "active" ? "short" : "long";
    const monthly = input.monthly[envelope];
    return {
      deckId: b.deckId,
      name: b.name,
      status: b.status,
      envelope,
      completionNow: b.completion,
      completionAfter: a.completion,
      remainingNow: b.remainingCost,
      remainingAfter: a.remainingCost,
      unpriced: a.unpriced,
      monthsToComplete: a.remainingCost === 0 ? 0 : monthly > 0 ? Math.ceil(a.remainingCost / monthly) : null,
      note: notes.get(b.deckId) ?? null,
    };
  });

  return { purchases, envelopes: { short, long }, decks, gaps: before.cards };
}

function reasonFor(g: CardGap, others: string[], envelope: Envelope): string {
  const parts: string[] = [];
  if (others.length) parts.push(`serve anche a ${others.join(", ")}`);
  if (envelope === "long" && g.reserved) parts.push("Reserved List: non verrà ristampata");
  if (g.buyRule === "preferred")
    parts.push(g.noPreferredPrinting ? "nessuna stampa old frame/full art: la più economica" : "stampa old frame/full art più economica");
  else parts.push("stampa più economica");
  return parts.join(" · ");
}

/** Lista per i "Wants" di Cardmarket o per un negozio: "4 Nome Carta". */
export function shoppingList(purchases: Purchase[]): string {
  const m = new Map<string, number>();
  for (const p of purchases) m.set(p.name, (m.get(p.name) ?? 0) + p.quantity);
  return [...m].map(([n, q]) => `${q} ${n}`).join("\n");
}
