import { useState } from "react";
import { formatEur } from "../shared/money";
import { shoppingList, type Purchase } from "../shared/planner";
import { apiPut } from "./api";
import { ENVELOPE_LABEL, priceLabel } from "./labels";
import { usePlan } from "./usePlan";

const pct = (x: number) => `${Math.floor(x * 100)}%`;

export function PlanView() {
  const { input, plan, sync, error, reload } = usePlan();
  const [copied, setCopied] = useState(false);

  if (!plan || !input) return <p className="hint">{sync ?? error ?? "Calcolo il piano…"}</p>;

  if (plan.decks.length === 0)
    return <p className="hint">Nessun mazzo attivo o futuro: aggiungine uno nella sezione Mazzi.</p>;

  const byDeck = new Map<string, Purchase[]>();
  for (const p of plan.purchases) byDeck.set(`${p.envelope}|${p.deckName}`, [...(byDeck.get(`${p.envelope}|${p.deckName}`) ?? []), p]);
  const basis = input.priceBasis ?? "low";
  const total = plan.purchases.reduce((s, p) => s + p.total, 0);
  const unpricedGaps = plan.gaps.filter((g) => g.missing > 0 && g.unitPrice === null);
  const noPreferred = plan.gaps.filter((g) => g.missing > 0 && g.noPreferredPrinting);

  async function copy() {
    await navigator.clipboard.writeText(shoppingList(plan!.purchases));
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  }

  return (
    <div className="stack">
      {sync && <p className="hint">{sync}</p>}
      {error && <p className="error">{error}</p>}

      <div className="stats">
        {(["short", "long"] as const).map((e) => {
          const env = plan.envelopes[e];
          return (
            <div key={e} className="stat">
              <span className="stat-label">{ENVELOPE_LABEL[e]}</span>
              <span className="stat-value">{formatEur(env.balance)}</span>
              <span className="stat-label">
                spesi {formatEur(env.spent)} · restano {formatEur(env.left)}
              </span>
            </div>
          );
        })}
        <div className="stat">
          <span className="stat-label">Questo mese</span>
          <span className="stat-value">{formatEur(total)}</span>
          <span className="stat-label">{plan.purchases.reduce((s, p) => s + p.quantity, 0)} carte</span>
        </div>
      </div>

      {plan.envelopes.long.blocked && (
        <div className="panel stack">
          <span className="meta">{plan.envelopes.long.blocked}</span>
          <label className="check">
            <input
              type="checkbox"
              checked={input.allowLong}
              onChange={async (e) => {
                await apiPut("/api/plan/settings", { allowLong: e.target.checked });
                await reload();
              }}
            />
            Usa comunque la busta lungo termine per i mazzi futuri
          </label>
        </div>
      )}

      <div className="segmented two" role="group" aria-label="Prezzi usati dal piano">
        {(["low", "trend"] as const).map((b) => (
          <button
            key={b}
            className={basis === b ? "active" : ""}
            onClick={async () => {
              await apiPut("/api/plan/settings", { priceBasis: b });
              await reload();
            }}
          >
            {b === "low" ? "Prezzo minimo" : "Prezzo trend"}
          </button>
        ))}
      </div>
      {basis === "low" && (
        <p className="hint">
          Il minimo di Cardmarket include qualsiasi condizione e lingua, e non conta la spedizione: è il prezzo da cui partire a cercare, non
          quello che pagherai di sicuro.
        </p>
      )}

      <h3 className="section-title">Da comprare questo mese</h3>
      {plan.purchases.length === 0 ? (
        <p className="hint">Niente da comprare: o i mazzi sono completi, o il saldo non basta per la prossima carta.</p>
      ) : (
        <>
          {[...byDeck].map(([key, items]) => (
            <div key={key} className="panel">
              <div className="row-between">
                <strong>{items[0]!.deckName}</strong>
                <span className="meta">
                  {ENVELOPE_LABEL[items[0]!.envelope]} · {formatEur(items.reduce((s, p) => s + p.total, 0))}
                </span>
              </div>
              {items.map((p) => (
                <div key={p.oracleId} className="purchase">
                  <span className="qty">{p.quantity}</span>
                  <span className="grow">
                    {p.name}
                    <span className="meta">
                      {p.printing.setCode.toUpperCase()} #{p.printing.collectorNumber}
                      {p.printing.preferred ? " · old frame/full art" : ""} · {priceLabel(p.printing, basis)}
                    </span>
                    <span className="meta">{p.reason}</span>
                  </span>
                  <strong>{formatEur(p.total)}</strong>
                </div>
              ))}
            </div>
          ))}
          <button className="secondary" onClick={() => void copy()}>
            {copied ? "Copiata" : "Copia lista (per i Wants di Cardmarket)"}
          </button>
          <p className="hint">Il prezzo reale lo registri quando crei l'ordine: il budget usa quello, non questi.</p>
        </>
      )}

      <h3 className="section-title">Mazzi</h3>
      <ul className="cards">
        {plan.decks.map((d) => (
          <li key={d.deckId} className="column static">
            <div className="row-between">
              <strong>{d.name}</strong>
              <span className="meta">
                {pct(d.completionNow)}
                {d.completionAfter > d.completionNow ? ` → ${pct(d.completionAfter)}` : ""}
              </span>
            </div>
            <div className="bar">
              <span style={{ width: pct(d.completionAfter) }} />
            </div>
            <span className="meta">
              {d.remainingAfter === 0 && d.unpriced === 0
                ? "Completo dopo questo mese"
                : `Dopo questo mese mancano ${formatEur(d.remainingAfter)}${d.monthsToComplete ? ` · circa ${d.monthsToComplete} ${d.monthsToComplete === 1 ? "mese" : "mesi"}` : ""}`}
              {d.unpriced ? ` · ${d.unpriced} carte senza prezzo` : ""}
            </span>
            {d.note && <span className="meta">{d.note}</span>}
          </li>
        ))}
      </ul>

      {(unpricedGaps.length > 0 || noPreferred.length > 0) && (
        <div className="panel stack">
          {unpricedGaps.length > 0 && (
            <span className="meta">Senza prezzo (escluse dal piano): {unpricedGaps.map((g) => g.name).join(", ")}</span>
          )}
          {noPreferred.length > 0 && (
            <span className="meta">
              Nessuna stampa old frame/full art in vendita, uso la più economica: {noPreferred.map((g) => g.name).join(", ")}
            </span>
          )}
        </div>
      )}
    </div>
  );
}
