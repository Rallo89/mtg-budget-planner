import { useState } from "react";
import type { CollectionEntry } from "../shared/api";
import { formatEur } from "../shared/money";
import { apiPost } from "./api";
import { conditionLabel, FINISH_LABEL, LANGUAGES } from "./labels";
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
      {canRemove ? (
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
      ) : (
        <p className="hint">Copie non disponibili: si gestiscono da vendite o prestiti.</p>
      )}
      <p className="hint">
        Per le carte vendute usa la sezione vendite (in arrivo): toglierle qui non registra l'incasso nel budget.
      </p>
      {error && <p className="error">{error}</p>}
    </Sheet>
  );
}
