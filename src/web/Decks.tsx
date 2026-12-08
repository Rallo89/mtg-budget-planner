import { useEffect, useState } from "react";
import { deckToText } from "../shared/decklist";
import type { EditionRule, Format } from "../shared/editions";
import { formatEur } from "../shared/money";
import type { CardGap, Plan, PlanInput } from "../shared/planner";
import { apiDelete, apiGet, apiPatch, apiPost, apiPut } from "./api";
import { resolveDeckText } from "./deckSync";
import { priceLabel } from "./labels";
import { Sheet } from "./Sheet";
import { usePlan } from "./usePlan";

export const FORMAT_LABEL: Record<Format, string> = { standard: "Standard", pioneer: "Pioneer", modern: "Modern", legacy: "Legacy" };
const STATUS_LABEL = { active: "Attivo", future: "Futuro", archived: "Archiviato" } as const;
type DeckStatus = keyof typeof STATUS_LABEL;

interface DeckRow {
  id: number;
  name: string;
  format: Format;
  status: DeckStatus;
  priority: number;
  targetDate: string | null;
  main: number;
  side: number;
}

const pct = (x: number) => `${Math.floor(x * 100)}%`;

export function Decks() {
  const { input, plan, sync, error, reload } = usePlan();
  const [decks, setDecks] = useState<DeckRow[] | null>(null);
  const [creating, setCreating] = useState(false);
  const [selected, setSelected] = useState<number | null>(null);
  const [rules, setRules] = useState(false);

  const loadDecks = async () => setDecks((await apiGet<{ decks: DeckRow[] }>("/api/decks")).decks);
  useEffect(() => void loadDecks(), []);
  const refresh = async () => {
    await loadDecks();
    await reload();
  };

  const outlook = new Map(plan?.decks.map((d) => [d.deckId, d]) ?? []);

  return (
    <div className="stack">
      <button onClick={() => setCreating(true)}>+ Nuovo mazzo</button>
      {sync && <p className="hint">{sync}</p>}
      {error && <p className="error">{error}</p>}
      {decks?.length === 0 && (
        <p className="hint">Nessun mazzo. Incolla la lista esportata da Moxfield, MTGGoldfish o Arena.</p>
      )}
      <ul className="cards">
        {decks?.map((d) => {
          const o = outlook.get(d.id);
          return (
            <li key={d.id} onClick={() => setSelected(d.id)} role="button" tabIndex={0} className="column">
              <div className="row-between">
                <strong>{d.name}</strong>
                <span className="meta">
                  <span className="badge">{FORMAT_LABEL[d.format]}</span>
                  <span className="badge">{STATUS_LABEL[d.status]}</span>
                  P{d.priority}
                </span>
              </div>
              {o ? (
                <>
                  <div className="bar" aria-label={`Completo al ${pct(o.completionNow)}`}>
                    <span style={{ width: pct(o.completionNow) }} />
                  </div>
                  <span className="meta">
                    {o.completionNow === 1
                      ? "Completo"
                      : `${pct(o.completionNow)} · mancano ${formatEur(o.remainingNow)}${o.unpriced ? ` + ${o.unpriced} carte senza prezzo` : ""}`}
                    {d.targetDate && ` · torneo il ${new Date(`${d.targetDate}T12:00`).toLocaleDateString("it-IT")}`}
                  </span>
                </>
              ) : (
                <span className="meta">
                  {d.main} + {d.side} carte{d.status === "archived" ? " · escluso dal piano" : ""}
                </span>
              )}
            </li>
          );
        })}
      </ul>
      <button className="link" onClick={() => setRules(true)}>
        Regole di edizione per formato
      </button>

      {creating && <DeckEditor onClose={() => setCreating(false)} onSaved={refresh} />}
      {selected !== null && input && plan && (
        <DeckDetail id={selected} input={input} plan={plan} onClose={() => setSelected(null)} onChanged={refresh} />
      )}
      {rules && input && <RulesEditor input={input} onClose={() => setRules(false)} onSaved={refresh} />}
    </div>
  );
}

function DeckEditor({
  onClose,
  onSaved,
  existing,
}: {
  onClose: () => void;
  onSaved: () => Promise<void>;
  existing?: { id: number; text: string };
}) {
  const [name, setName] = useState("");
  const [format, setFormat] = useState<Format>("modern");
  const [status, setStatus] = useState<"active" | "future">("active");
  const [priority, setPriority] = useState(1);
  const [targetDate, setTargetDate] = useState("");
  const [text, setText] = useState(existing?.text ?? "");
  const [busy, setBusy] = useState(false);
  const [errors, setErrors] = useState<string[]>([]);

  async function save() {
    setBusy(true);
    setErrors([]);
    try {
      const r = await resolveDeckText(text);
      if (r.errors.length) {
        setErrors(r.errors);
        setBusy(false);
        return;
      }
      if (existing) await apiPut(`/api/decks/${existing.id}/cards`, { cards: r.cards, cardRows: r.cardRows });
      else
        await apiPost("/api/decks", {
          meta: { name, format, status, priority, targetDate: targetDate || null },
          cards: r.cards,
          cardRows: r.cardRows,
        });
      await onSaved();
      onClose();
    } catch (e) {
      setErrors([(e as Error).message]);
      setBusy(false);
    }
  }

  return (
    <Sheet title={existing ? "Sostituisci la lista" : "Nuovo mazzo"} onClose={onClose}>
      {!existing && (
        <div className="form-grid">
          <label className="field span2">
            <span>Nome</span>
            <input value={name} onChange={(e) => setName(e.target.value)} placeholder="es. Murktide" />
          </label>
          <label className="field">
            <span>Formato</span>
            <select value={format} onChange={(e) => setFormat(e.target.value as Format)}>
              {(Object.keys(FORMAT_LABEL) as Format[]).map((f) => (
                <option key={f} value={f}>
                  {FORMAT_LABEL[f]}
                </option>
              ))}
            </select>
          </label>
          <label className="field">
            <span>Stato</span>
            <select value={status} onChange={(e) => setStatus(e.target.value as "active" | "future")}>
              <option value="active">Attivo (lo giochi a breve)</option>
              <option value="future">Futuro (da costruire)</option>
            </select>
          </label>
          <label className="field">
            <span>Priorità (1 = massima)</span>
            <select value={priority} onChange={(e) => setPriority(Number(e.target.value))}>
              {[1, 2, 3, 4, 5].map((p) => (
                <option key={p} value={p}>
                  {p}
                </option>
              ))}
            </select>
          </label>
          <label className="field">
            <span>Torneo il (facoltativo)</span>
            <input type="date" value={targetDate} onChange={(e) => setTargetDate(e.target.value)} />
          </label>
        </div>
      )}
      <label className="field">
        <span>Lista (Moxfield, MTGGoldfish, Arena: “4 Nome carta”, sezione Sideboard)</span>
        <textarea rows={12} value={text} onChange={(e) => setText(e.target.value)} placeholder={"4 Ragavan, Nimble Pilferer\n4 Polluted Delta\n...\n\nSideboard\n2 Blood Moon"} />
      </label>
      {errors.length > 0 && (
        <ul className="error small-list">
          {errors.map((e) => (
            <li key={e}>{e}</li>
          ))}
        </ul>
      )}
      <button disabled={busy || !text.trim() || (!existing && !name.trim())} onClick={() => void save()}>
        {busy ? "Riconosco le carte…" : existing ? "Sostituisci" : "Crea mazzo"}
      </button>
    </Sheet>
  );
}

interface DeckFull {
  id: number;
  name: string;
  format: Format;
  status: DeckStatus;
  priority: number;
  targetDate: string | null;
  cards: Array<{ oracleId: string; name: string; board: "main" | "side"; quantity: number }>;
}

function DeckDetail({
  id,
  input,
  plan,
  onClose,
  onChanged,
}: {
  id: number;
  input: PlanInput;
  plan: Plan;
  onClose: () => void;
  onChanged: () => Promise<void>;
}) {
  const [deck, setDeck] = useState<DeckFull | null>(null);
  const [editing, setEditing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => void apiGet<DeckFull>(`/api/decks/${id}`).then(setDeck, (e: Error) => setError(e.message)), [id]);
  if (!deck) return null;

  const gaps = new Map(plan.gaps.map((g) => [g.oracleId, g]));
  const o = plan.decks.find((d) => d.deckId === id);

  async function patch(p: Partial<DeckFull>) {
    try {
      await apiPatch(`/api/decks/${id}`, p);
      setDeck({ ...deck!, ...p });
      await onChanged();
    } catch (e) {
      setError((e as Error).message);
    }
  }

  async function toggleRule(g: CardGap) {
    const current = input.overrides[g.oracleId];
    const formatRule = input.formatRules[deck!.format];
    // Alterna: regola del formato -> eccezione opposta -> di nuovo regola del formato.
    const next: EditionRule | null = current ? null : formatRule === "preferred" ? "any" : "preferred";
    await apiPut(`/api/rules/cards/${g.oracleId}`, { rule: next, name: g.name });
    await onChanged();
  }

  const sections = (["main", "side"] as const).map((b) => [b, deck.cards.filter((c) => c.board === b)] as const);

  return (
    <Sheet title={deck.name} onClose={onClose}>
      <div className="form-grid">
        <label className="field">
          <span>Stato</span>
          <select value={deck.status} onChange={(e) => void patch({ status: e.target.value as DeckStatus })}>
            <option value="active">Attivo</option>
            <option value="future">Futuro</option>
            <option value="archived">Archiviato (fuori dal piano)</option>
          </select>
        </label>
        <label className="field">
          <span>Priorità</span>
          <select value={deck.priority} onChange={(e) => void patch({ priority: Number(e.target.value) })}>
            {[1, 2, 3, 4, 5].map((p) => (
              <option key={p} value={p}>
                {p}
              </option>
            ))}
          </select>
        </label>
        <label className="field span2">
          <span>Torneo il</span>
          <input type="date" value={deck.targetDate ?? ""} onChange={(e) => void patch({ targetDate: e.target.value || null })} />
        </label>
      </div>

      {o && (
        <div className="panel stack">
          <div className="row-between">
            <span>Completo al {pct(o.completionNow)}</span>
            <strong>{o.remainingNow ? `mancano ${formatEur(o.remainingNow)}` : "nessuna spesa"}</strong>
          </div>
          {o.remainingNow > 0 && (
            <span className="meta">
              Con il piano di questo mese: {pct(o.completionAfter)}
              {o.monthsToComplete ? ` · circa ${o.monthsToComplete} ${o.monthsToComplete === 1 ? "mese" : "mesi"} di budget per finirlo` : ""}
            </span>
          )}
        </div>
      )}

      <p className="hint">
        Regola di edizione: {input.formatRules[deck.format] === "preferred" ? "old frame / full art, non foil" : "qualsiasi stampa"} (solo per
        le copie da comprare). Tocca “stampa” su una carta per un'eccezione.
      </p>

      {sections.map(([board, cards]) =>
        cards.length === 0 ? null : (
          <div key={board} className="stack">
            <h3 className="section-title">
              {board === "main" ? "Main" : "Sideboard"} ({cards.reduce((s, c) => s + c.quantity, 0)})
            </h3>
            <ul className="deck-list">
              {cards.map((c) => {
                const g = gaps.get(c.oracleId);
                const have = g ? Math.min(c.quantity, g.covered) : c.quantity;
                const lack = c.quantity - have;
                return (
                  <li key={`${board}-${c.oracleId}`} className={lack > 0 ? "lacking" : ""}>
                    <span className="qty">{c.quantity}</span>
                    <span className="grow">
                      {c.name}
                      {g && lack > 0 && (
                        <span className="meta">
                          ne hai {have} · manca{lack > 1 ? "no" : ""} {lack} ·{" "}
                          {g.printing
                            ? `${g.printing.setCode.toUpperCase()} #${g.printing.collectorNumber}${g.printing.preferred ? " old frame/full art" : ""} · ${priceLabel(g.printing, input.priceBasis)}`
                            : "prezzo n.d."}
                          {g.noPreferredPrinting && " (nessuna old frame/full art in vendita)"}
                          <button className="link small" onClick={() => void toggleRule(g)}>
                            {input.overrides[c.oracleId]
                              ? `eccezione: ${input.overrides[c.oracleId] === "any" ? "qualsiasi stampa" : "solo old frame/full art"}`
                              : g.buyRule === "preferred"
                                ? "accetta qualsiasi stampa"
                                : "solo old frame/full art"}
                          </button>
                        </span>
                      )}
                      {g && g.coverage.incoming + g.coverage.borrowed > 0 && lack === 0 && (
                        <span className="meta">
                          {g.coverage.incoming ? `${g.coverage.incoming} in arrivo ` : ""}
                          {g.coverage.borrowed ? `${g.coverage.borrowed} in prestito` : ""}
                        </span>
                      )}
                    </span>
                    {g && <span className={lack > 0 ? "negative" : "positive"}>{lack > 0 ? `−${lack}` : "✓"}</span>}
                  </li>
                );
              })}
            </ul>
          </div>
        ),
      )}

      <div className="toolbar">
        <button className="secondary grow" onClick={() => setEditing(true)}>
          Sostituisci lista
        </button>
        <button
          className="danger grow"
          onClick={async () => {
            if (!confirm(`Eliminare il mazzo ${deck.name}? Le carte in collezione non cambiano.`)) return;
            await apiDelete(`/api/decks/${id}`);
            await onChanged();
            onClose();
          }}
        >
          Elimina
        </button>
      </div>
      {error && <p className="error">{error}</p>}
      {editing && (
        <DeckEditor
          existing={{ id, text: deckToText(deck.cards) }}
          onClose={() => setEditing(false)}
          onSaved={async () => {
            setDeck(await apiGet<DeckFull>(`/api/decks/${id}`));
            await onChanged();
          }}
        />
      )}
    </Sheet>
  );
}

function RulesEditor({ input, onClose, onSaved }: { input: PlanInput; onClose: () => void; onSaved: () => Promise<void> }) {
  const [rules, setRules] = useState(input.formatRules);
  const overrides = Object.entries(input.overrides);
  return (
    <Sheet title="Regole di edizione" onClose={onClose}>
      <p className="hint">Valgono solo per le copie da comprare: le carte che hai coprono sempre i mazzi, in qualsiasi stampa.</p>
      {(Object.keys(FORMAT_LABEL) as Format[]).map((f) => (
        <label key={f} className="field">
          <span>{FORMAT_LABEL[f]}</span>
          <select
            value={rules[f]}
            onChange={async (e) => {
              const rule = e.target.value as EditionRule;
              setRules({ ...rules, [f]: rule });
              await apiPut(`/api/rules/formats/${f}`, { rule });
              await onSaved();
            }}
          >
            <option value="any">Qualsiasi stampa (la più economica)</option>
            <option value="preferred">Old frame o full art, non foil</option>
          </select>
        </label>
      ))}
      {overrides.length > 0 && (
        <>
          <h3 className="section-title">Eccezioni per carta</h3>
          <ul className="small-list">
            {overrides.map(([id, rule]) => (
              <li key={id}>
                {input.cards[id]?.name ?? id}: {rule === "any" ? "qualsiasi stampa" : "stampa preferita"}{" "}
                <button
                  className="link small"
                  onClick={async () => {
                    await apiPut(`/api/rules/cards/${id}`, { rule: null, name: input.cards[id]?.name ?? id });
                    await onSaved();
                    onClose();
                  }}
                >
                  togli
                </button>
              </li>
            ))}
          </ul>
        </>
      )}
    </Sheet>
  );
}
