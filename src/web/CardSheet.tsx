import { useState } from "react";
import type { CollectionEntry } from "../shared/api";
import { formatEur } from "../shared/money";
import { apiPost } from "./api";
import {
  conditionLabel, ENVELOPE_LABEL, EnvelopeSelect, FINISH_LABEL, LANGUAGES, parseEuroInput, todayLocal, type Envelope,
} from "./labels";
import { Sheet } from "./Sheet";

const STATUS_LABEL: Record<string, string> = {
  available: "Disponibile",
  reserved: "Riservata (venduta, da spedire)",
  lent_out: "Prestata",
};

export function CardSheet({
  entry,
  onClose,
  onChanged,
}: {
  entry: CollectionEntry;
  onClose: () => void;
  onChanged: (msg: string) => void;
}) {
  const [qty, setQty] = useState(1);
  const [mode, setMode] = useState<"view" | "sell" | "lend">("view");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const lang = LANGUAGES.find(([k]) => k === entry.language)?.[1] ?? entry.language;
  const canRemove = entry.status === "available";

  async function remove(n: number) {
    if (n === entry.quantity && !confirm(`Togliere tutte le ${n} copie di ${entry.name} dalla collezione?`)) return;
    setBusy(true);
    setError(null);
    try {
      await apiPost(`/api/collection/items/${entry.id}/remove`, { quantity: n });
      onChanged(`Tolte ${n} × ${entry.name}`);
      onClose();
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  }

  return (
    <Sheet title={entry.name} onClose={onClose}>
      <div className="picked">
        {entry.imageUri && <img src={entry.imageUri} alt={entry.name} />}
        <dl className="facts">
          <dt>Stampa</dt>
          <dd>
            {entry.setName} · #{entry.collectorNumber}
          </dd>
          <dt>Copia</dt>
          <dd>
            {FINISH_LABEL[entry.finish]} · {conditionLabel(entry.condition)} · {lang}
            {entry.signed ? " · Firmata" : ""}
            {entry.altered ? " · Alterata" : ""}
          </dd>
          <dt>Quantità</dt>
          <dd>
            {entry.quantity} · {STATUS_LABEL[entry.status] ?? entry.status}
          </dd>
          <dt>Trend oggi</dt>
          <dd>
            {entry.price == null ? "n.d." : `${formatEur(entry.price)} · totale ${formatEur(entry.price * entry.quantity)}`}
          </dd>
          <dt>Pagato</dt>
          <dd>{entry.paidPrice == null ? "non registrato" : `${formatEur(entry.paidPrice)} a copia`}</dd>
        </dl>
      </div>
      {!canRemove && <p className="hint">Copie non disponibili: si gestiscono da Movimenti (vendite o prestiti).</p>}
      {canRemove && mode === "view" && (
        <>
          <div className="toolbar">
            <button className="grow" onClick={() => setMode("sell")}>
              Vendi
            </button>
            <button className="secondary grow" onClick={() => setMode("lend")}>
              Presta
            </button>
          </div>
          <div className="remove-row">
            <input
              type="number"
              inputMode="numeric"
              min={1}
              max={entry.quantity}
              value={qty}
              aria-label="Copie da togliere"
              onChange={(e) => setQty(Math.min(entry.quantity, Math.max(1, Math.floor(Number(e.target.value) || 1))))}
            />
            <button className="danger" disabled={busy} onClick={() => void remove(qty)}>
              Togli {qty} {qty === 1 ? "copia" : "copie"}
            </button>
          </div>
          <p className="hint">“Togli” è per errori o carte perse: per le vendite usa “Vendi”, così l'incasso entra nel budget.</p>
        </>
      )}
      {mode === "sell" && <SellForm entry={entry} onCancel={() => setMode("view")} onDone={(m) => { onChanged(m); onClose(); }} />}
      {mode === "lend" && <LendForm entry={entry} onCancel={() => setMode("view")} onDone={(m) => { onChanged(m); onClose(); }} />}
      {error && <p className="error">{error}</p>}
    </Sheet>
  );
}

function QtyInput({ max, value, onChange }: { max: number; value: number; onChange: (n: number) => void }) {
  return (
    <input
      type="number"
      inputMode="numeric"
      min={1}
      max={max}
      value={value}
      onChange={(e) => onChange(Math.min(max, Math.max(1, Math.floor(Number(e.target.value) || 1))))}
    />
  );
}

const toInput = (c: number | null) => (c == null ? "" : (c / 100).toFixed(2).replace(".", ","));

function SellForm({ entry, onCancel, onDone }: { entry: CollectionEntry; onCancel: () => void; onDone: (m: string) => void }) {
  const [channel, setChannel] = useState("Cardmarket");
  const [soldAt, setSoldAt] = useState(todayLocal());
  const [quantity, setQuantity] = useState(entry.quantity);
  const [price, setPrice] = useState(toInput(entry.price));
  const [fees, setFees] = useState("");
  const [shipping, setShipping] = useState("");
  const [envelope, setEnvelope] = useState<Envelope>("long");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const unit = parseEuroInput(price);
  const net = (unit ?? 0) * quantity - (parseEuroInput(fees) ?? 0) - (parseEuroInput(shipping) ?? 0);

  async function save() {
    const f = fees.trim() === "" ? 0 : parseEuroInput(fees);
    const sh = shipping.trim() === "" ? 0 : parseEuroInput(shipping);
    if (unit == null || f == null || sh == null) return setError("Controlla gli importi");
    setBusy(true);
    setError(null);
    try {
      await apiPost("/api/sales", {
        channel, soldAt, envelope, fees: f, shippingCost: sh,
        items: [{ itemId: entry.id, quantity, unitPrice: unit }],
      });
      onDone(`Vendute ${quantity} × ${entry.name}: da spedire`);
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  }

  return (
    <div className="panel stack">
      <div className="form-grid">
        <label className="field">
          <span>Dove</span>
          <input value={channel} onChange={(e) => setChannel(e.target.value)} />
        </label>
        <label className="field">
          <span>Data</span>
          <input type="date" value={soldAt} onChange={(e) => setSoldAt(e.target.value)} />
        </label>
        <label className="field">
          <span>Copie (di {entry.quantity})</span>
          <QtyInput max={entry.quantity} value={quantity} onChange={setQuantity} />
        </label>
        <label className="field">
          <span>Prezzo a copia (€)</span>
          <input inputMode="decimal" value={price} onChange={(e) => setPrice(e.target.value)} />
        </label>
        <label className="field">
          <span>Commissioni (€)</span>
          <input inputMode="decimal" value={fees} onChange={(e) => setFees(e.target.value)} placeholder="0" />
        </label>
        <label className="field">
          <span>Spedizione a tuo carico (€)</span>
          <input inputMode="decimal" value={shipping} onChange={(e) => setShipping(e.target.value)} placeholder="0" />
        </label>
        <label className="field span2">
          <span>L'incasso va in</span>
          <EnvelopeSelect value={envelope} onChange={setEnvelope} />
        </label>
      </div>
      <div className="row-between">
        <span>Incasso netto</span>
        <strong>{formatEur(net)}</strong>
      </div>
      <p className="hint">Le copie restano “riservate” finché non segni la vendita come spedita, in Movimenti.</p>
      {error && <p className="error">{error}</p>}
      <div className="toolbar">
        <button className="secondary grow" onClick={onCancel}>
          Indietro
        </button>
        <button className="grow" disabled={busy} onClick={() => void save()}>
          Registra vendita · {ENVELOPE_LABEL[envelope]}
        </button>
      </div>
    </div>
  );
}

function LendForm({ entry, onCancel, onDone }: { entry: CollectionEntry; onCancel: () => void; onDone: (m: string) => void }) {
  const [person, setPerson] = useState("");
  const [quantity, setQuantity] = useState(1);
  const [dueAt, setDueAt] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return (
    <div className="panel stack">
      <div className="form-grid">
        <label className="field">
          <span>A chi</span>
          <input value={person} onChange={(e) => setPerson(e.target.value)} />
        </label>
        <label className="field">
          <span>Copie (di {entry.quantity})</span>
          <QtyInput max={entry.quantity} value={quantity} onChange={setQuantity} />
        </label>
        <label className="field span2">
          <span>Da restituire entro (facoltativo)</span>
          <input type="date" value={dueAt} onChange={(e) => setDueAt(e.target.value)} />
        </label>
      </div>
      {error && <p className="error">{error}</p>}
      <div className="toolbar">
        <button className="secondary grow" onClick={onCancel}>
          Indietro
        </button>
        <button
          className="grow"
          disabled={busy}
          onClick={async () => {
            setBusy(true);
            setError(null);
            try {
              await apiPost("/api/loans/out", { itemId: entry.id, quantity, person, startedAt: todayLocal(), dueAt: dueAt || null });
              onDone(`Prestate ${quantity} × ${entry.name} a ${person}`);
            } catch (e) {
              setError((e as Error).message);
              setBusy(false);
            }
          }}
        >
          Registra prestito
        </button>
      </div>
    </div>
  );
}
