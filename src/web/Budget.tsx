import { useCallback, useEffect, useState } from "react";
import { formatEur } from "../shared/money";
import { apiDelete, apiGet, apiPost, apiPut } from "./api";
import { ENVELOPE_HINT, ENVELOPE_LABEL, EnvelopeSelect, parseEuroInput, type Envelope } from "./labels";
import { Sheet } from "./Sheet";

interface Entry {
  id: number;
  ts: string;
  kind: string;
  envelope: Envelope;
  amount: number;
  note: string | null;
  refType: string | null;
}

interface View {
  month: string;
  monthBudget: number;
  balances: Record<Envelope, number>;
  monthTotals: { allowance: number; spent: number; income: number };
  entries: Entry[];
  settings: {
    defaultMonthly: number;
    split: Record<Envelope, number>;
    extraIncomeEnvelope: Envelope;
    startMonth: string | null;
  };
}

const KIND_LABEL: Record<string, string> = {
  allowance: "Budget mensile",
  extra: "Entrata extra",
  purchase: "Acquisto",
  sale: "Vendita",
  transfer: "Spostamento",
  adjust: "Rettifica",
};

const ENVELOPES = Object.keys(ENVELOPE_LABEL) as Envelope[];

function shiftMonth(m: string, delta: number) {
  const [y, mo] = m.split("-").map(Number) as [number, number];
  const d = new Date(Date.UTC(y, mo - 1 + delta, 1));
  return d.toISOString().slice(0, 7);
}

const monthName = (m: string) =>
  new Date(`${m}-15`).toLocaleDateString("it-IT", { month: "long", year: "numeric" });

type Dialog = "extra" | "adjust" | "transfer" | "month" | "settings" | null;

export function Budget() {
  const [month, setMonth] = useState<string | null>(null);
  const [view, setView] = useState<View | null>(null);
  const [dialog, setDialog] = useState<Dialog>(null);
  const [error, setError] = useState<string | null>(null);

  const reload = useCallback(async () => {
    try {
      const v = await apiGet<View>(`/api/budget${month ? `?month=${month}` : ""}`);
      setView(v);
      if (!month) setMonth(v.month);
    } catch (e) {
      setError((e as Error).message);
    }
  }, [month]);

  useEffect(() => void reload(), [reload]);

  if (!view) return <p className="hint">{error ?? "Carico…"}</p>;
  const total = ENVELOPES.reduce((s, e) => s + view.balances[e], 0);
  const current = new Date().toISOString().slice(0, 7);

  async function remove(id: number) {
    if (!confirm("Cancellare questo movimento?")) return;
    try {
      await apiDelete(`/api/budget/entries/${id}`);
      await reload();
    } catch (e) {
      setError((e as Error).message);
    }
  }

  return (
    <div className="stack">
      <div className="month-nav">
        <button className="icon" aria-label="Mese precedente" onClick={() => setMonth(shiftMonth(view.month, -1))}>
          ‹
        </button>
        <strong>{monthName(view.month)}</strong>
        <button
          className="icon"
          aria-label="Mese successivo"
          disabled={view.month >= current}
          onClick={() => setMonth(shiftMonth(view.month, 1))}
        >
          ›
        </button>
      </div>

      <section className="panel stack">
        <div className="row-between">
          <span className="stat-label">Disponibile in totale</span>
          <span className="big">{formatEur(total)}</span>
        </div>
        {ENVELOPES.map((e) => (
          <div key={e} className="row-between">
            <span>
              {ENVELOPE_LABEL[e]} <span className="meta">· {ENVELOPE_HINT[e]}</span>
            </span>
            <strong className={view.balances[e] < 0 ? "negative" : ""}>{formatEur(view.balances[e])}</strong>
          </div>
        ))}
        <p className="hint">Il saldo include gli avanzi dei mesi precedenti.</p>
      </section>

      <section className="stats">
        <div className="stat">
          <span className="stat-label">Budget del mese</span>
          <span className="stat-value">{formatEur(view.monthTotals.allowance)}</span>
        </div>
        <div className="stat">
          <span className="stat-label">Speso</span>
          <span className="stat-value">{formatEur(view.monthTotals.spent)}</span>
        </div>
        <div className="stat">
          <span className="stat-label">Entrate</span>
          <span className="stat-value">{formatEur(view.monthTotals.income)}</span>
        </div>
      </section>

      <div className="button-grid">
        <button onClick={() => setDialog("extra")}>+ Entrata extra</button>
        <button className="secondary" onClick={() => setDialog("transfer")}>
          Sposta tra buste
        </button>
        <button className="secondary" onClick={() => setDialog("month")}>
          Budget di {monthName(view.month).split(" ")[0]}
        </button>
        <button className="secondary" onClick={() => setDialog("adjust")}>
          Rettifica
        </button>
      </div>
      <button className="link" onClick={() => setDialog("settings")}>
        Impostazioni del budget
      </button>

      <h3 className="section-title">Movimenti del mese</h3>
      {view.entries.length === 0 && <p className="hint">Nessun movimento.</p>}
      <ul className="cards">
        {view.entries.map((e) => (
          <li key={e.id} className="static">
            <div className="card-main">
              <strong>{e.note ?? KIND_LABEL[e.kind]}</strong>
              <span className="meta">
                {KIND_LABEL[e.kind]} · {ENVELOPE_LABEL[e.envelope]} · {new Date(e.ts).toLocaleDateString("it-IT")}
              </span>
            </div>
            <div className="card-side">
              <span className={e.amount < 0 ? "negative" : "positive"}>
                {e.amount > 0 ? "+" : ""}
                {formatEur(e.amount)}
              </span>
              {(e.kind === "extra" || e.kind === "adjust") && e.refType !== "allowance_marker" && (
                <button className="link small" onClick={() => void remove(e.id)}>
                  Cancella
                </button>
              )}
            </div>
          </li>
        ))}
      </ul>
      {error && <p className="error">{error}</p>}

      {dialog === "extra" && (
        <AmountDialog
          title="Entrata extra"
          hint="Vendite fuori dall'app, regali, premi di torneo. Il default va nel lungo termine: il mensile copre già il breve."
          defaultEnvelope={view.settings.extraIncomeEnvelope}
          onClose={() => setDialog(null)}
          onSave={async (amount, envelope, note) => {
            await apiPost("/api/budget/entries", { kind: "extra", envelope, amount, note });
            await reload();
          }}
        />
      )}
      {dialog === "adjust" && (
        <AmountDialog
          title="Rettifica"
          hint="Per spese o entrate non registrate altrove. Usa un importo negativo per una spesa (es. -30)."
          defaultEnvelope="short"
          allowNegative
          onClose={() => setDialog(null)}
          onSave={async (amount, envelope, note) => {
            await apiPost("/api/budget/entries", { kind: "adjust", envelope, amount, note });
            await reload();
          }}
        />
      )}
      {dialog === "transfer" && <TransferDialog onClose={() => setDialog(null)} onDone={reload} />}
      {dialog === "month" && (
        <MonthDialog month={view.month} current={view.monthBudget} onClose={() => setDialog(null)} onDone={reload} />
      )}
      {dialog === "settings" && (
        <SettingsDialog settings={view.settings} onClose={() => setDialog(null)} onDone={reload} />
      )}
    </div>
  );
}

function useSubmit(onClose: () => void) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const run = async (fn: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try {
      await fn();
      onClose();
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  };
  return { busy, error, run, setError };
}

function AmountDialog(props: {
  title: string;
  hint: string;
  defaultEnvelope: Envelope;
  allowNegative?: boolean;
  onClose: () => void;
  onSave: (amount: number, envelope: Envelope, note: string) => Promise<void>;
}) {
  const [amount, setAmount] = useState("");
  const [envelope, setEnvelope] = useState(props.defaultEnvelope);
  const [note, setNote] = useState("");
  const { busy, error, run, setError } = useSubmit(props.onClose);
  function save() {
    const neg = props.allowNegative && amount.trim().startsWith("-");
    const cents = parseEuroInput(amount.replace("-", ""));
    if (!cents) return setError("Importo non valido");
    void run(() => props.onSave(neg ? -cents : cents, envelope, note.trim()));
  }
  return (
    <Sheet title={props.title} onClose={props.onClose}>
      <p className="hint">{props.hint}</p>
      <label className="field">
        <span>Importo (€)</span>
        <input autoFocus inputMode={props.allowNegative ? "text" : "decimal"} value={amount} onChange={(e) => setAmount(e.target.value)} />
      </label>
      <label className="field">
        <span>Busta</span>
        <EnvelopeSelect value={envelope} onChange={setEnvelope} />
      </label>
      <label className="field">
        <span>Nota</span>
        <input value={note} onChange={(e) => setNote(e.target.value)} placeholder="es. Premio torneo" />
      </label>
      {error && <p className="error">{error}</p>}
      <button disabled={busy} onClick={save}>
        Salva
      </button>
    </Sheet>
  );
}

function TransferDialog({ onClose, onDone }: { onClose: () => void; onDone: () => Promise<void> }) {
  const [from, setFrom] = useState<Envelope>("opportunity");
  const [to, setTo] = useState<Envelope>("short");
  const [amount, setAmount] = useState("");
  const { busy, error, run, setError } = useSubmit(onClose);
  return (
    <Sheet title="Sposta tra buste" onClose={onClose}>
      <div className="form-grid">
        <label className="field">
          <span>Da</span>
          <EnvelopeSelect value={from} onChange={setFrom} />
        </label>
        <label className="field">
          <span>A</span>
          <EnvelopeSelect value={to} onChange={setTo} />
        </label>
        <label className="field span2">
          <span>Importo (€)</span>
          <input inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} />
        </label>
      </div>
      {error && <p className="error">{error}</p>}
      <button
        disabled={busy}
        onClick={() => {
          const cents = parseEuroInput(amount);
          if (!cents) return setError("Importo non valido");
          void run(async () => {
            await apiPost("/api/budget/transfer", { from, to, amount: cents });
            await onDone();
          });
        }}
      >
        Sposta
      </button>
    </Sheet>
  );
}

function MonthDialog(p: { month: string; current: number; onClose: () => void; onDone: () => Promise<void> }) {
  const [amount, setAmount] = useState((p.current / 100).toFixed(2).replace(".", ","));
  const { busy, error, run, setError } = useSubmit(p.onClose);
  return (
    <Sheet title={`Budget di ${monthName(p.month)}`} onClose={p.onClose}>
      <p className="hint">Cambia solo questo mese. Il valore di default si imposta nelle impostazioni.</p>
      <label className="field">
        <span>Importo (€)</span>
        <input autoFocus inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} />
      </label>
      {error && <p className="error">{error}</p>}
      <button
        disabled={busy}
        onClick={() => {
          const cents = parseEuroInput(amount);
          if (cents == null) return setError("Importo non valido");
          void run(async () => {
            await apiPut(`/api/budget/months/${p.month}`, { amount: cents });
            await p.onDone();
          });
        }}
      >
        Salva
      </button>
    </Sheet>
  );
}

function SettingsDialog(p: { settings: View["settings"]; onClose: () => void; onDone: () => Promise<void> }) {
  const [monthly, setMonthly] = useState((p.settings.defaultMonthly / 100).toFixed(2).replace(".", ","));
  const [split, setSplit] = useState(p.settings.split);
  const [extra, setExtra] = useState(p.settings.extraIncomeEnvelope);
  const [start, setStart] = useState(p.settings.startMonth ?? "");
  const { busy, error, run, setError } = useSubmit(p.onClose);
  const sum = ENVELOPES.reduce((s, e) => s + split[e], 0);
  return (
    <Sheet title="Impostazioni del budget" onClose={p.onClose}>
      <label className="field">
        <span>Budget mensile di default (€)</span>
        <input inputMode="decimal" value={monthly} onChange={(e) => setMonthly(e.target.value)} />
      </label>
      <p className="hint">Divisione tra le buste (%): vale dai prossimi mesi. Totale: {sum}%</p>
      <div className="form-grid three">
        {ENVELOPES.map((e) => (
          <label key={e} className="field">
            <span>{ENVELOPE_LABEL[e]}</span>
            <input
              type="number"
              inputMode="numeric"
              value={split[e]}
              onChange={(ev) => setSplit({ ...split, [e]: Math.max(0, Math.floor(Number(ev.target.value) || 0)) })}
            />
          </label>
        ))}
      </div>
      <label className="field">
        <span>Le entrate extra vanno di default in</span>
        <EnvelopeSelect value={extra} onChange={setExtra} />
      </label>
      <label className="field">
        <span>Mese di partenza del budget</span>
        <input type="month" value={start} onChange={(e) => setStart(e.target.value)} />
      </label>
      {error && <p className="error">{error}</p>}
      <button
        disabled={busy}
        onClick={() => {
          const cents = parseEuroInput(monthly);
          if (cents == null) return setError("Importo non valido");
          if (sum !== 100) return setError("Le percentuali devono sommare a 100");
          void run(async () => {
            await apiPut("/api/budget/settings", {
              defaultMonthly: cents,
              split,
              extraIncomeEnvelope: extra,
              ...(start && start !== p.settings.startMonth ? { startMonth: start } : {}),
            });
            await p.onDone();
          });
        }}
      >
        Salva
      </button>
    </Sheet>
  );
}
