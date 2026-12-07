import { useMemo, useState } from "react";
import type { CopyInput } from "../shared/api";
import type { Finish } from "../shared/editions";
import { toCardRow, toPriceRow, type ScryfallCard } from "../shared/scryfall";
import { apiPost } from "./api";
import { CardPicker, finishesOf, PickedCard } from "./CardPicker";
import { CONDITIONS, FINISH_LABEL, LANGUAGES, parseEuroInput } from "./labels";
import { Sheet } from "./Sheet";

export function AddCard({ onClose, onAdded }: { onClose: () => void; onAdded: (msg: string) => void }) {
  const [print, setPrint] = useState<ScryfallCard | null>(null);
  return (
    <Sheet title="Aggiungi carta" onClose={onClose}>
      {print ? (
        <CopyForm
          print={print}
          onBack={() => setPrint(null)}
          onSaved={(msg) => {
            onAdded(msg);
            onClose();
          }}
        />
      ) : (
        <CardPicker onPick={setPrint} />
      )}
    </Sheet>
  );
}

function CopyForm({ print, onBack, onSaved }: { print: ScryfallCard; onBack: () => void; onSaved: (m: string) => void }) {
  const finishes = useMemo(() => finishesOf(print), [print]);
  const [finish, setFinish] = useState<Finish>(finishes[0] ?? "nonfoil");
  const [condition, setCondition] = useState("near_mint");
  const [language, setLanguage] = useState("it");
  const [quantity, setQuantity] = useState(1);
  const [paid, setPaid] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function save() {
    const paidPrice = parseEuroInput(paid);
    if (paid.trim() !== "" && paidPrice == null) return setError("Prezzo non valido");
    setSaving(true);
    setError(null);
    const nowIso = new Date().toISOString();
    const copy: CopyInput = {
      scryfallId: print.id, finish, condition, language,
      signed: false, altered: false, misprint: false,
      quantity, referencePrice: null, paidPrice, acquiredAt: nowIso,
    };
    try {
      await apiPost("/api/collection/add", {
        card: toCardRow(print, nowIso),
        price: toPriceRow(print, nowIso.slice(0, 10)),
        copy,
      });
      onSaved(`Aggiunte ${quantity} × ${print.name}`);
    } catch (e) {
      setError((e as Error).message);
      setSaving(false);
    }
  }

  return (
    <div className="stack">
      <PickedCard print={print} finish={finish} onChange={onBack} />
      <div className="form-grid">
        <label className="field">
          <span>Finitura</span>
          <select value={finish} onChange={(e) => setFinish(e.target.value as Finish)}>
            {finishes.map((f) => (
              <option key={f} value={f}>
                {FINISH_LABEL[f]}
              </option>
            ))}
          </select>
        </label>
        <label className="field">
          <span>Quantità</span>
          <input
            type="number"
            inputMode="numeric"
            min={1}
            value={quantity}
            onChange={(e) => setQuantity(Math.max(1, Math.floor(Number(e.target.value) || 1)))}
          />
        </label>
        <label className="field">
          <span>Condizione</span>
          <select value={condition} onChange={(e) => setCondition(e.target.value)}>
            {CONDITIONS.map(([k, l]) => (
              <option key={k} value={k}>
                {l}
              </option>
            ))}
          </select>
        </label>
        <label className="field">
          <span>Lingua</span>
          <select value={language} onChange={(e) => setLanguage(e.target.value)}>
            {LANGUAGES.map(([k, l]) => (
              <option key={k} value={k}>
                {l}
              </option>
            ))}
          </select>
        </label>
        <label className="field span2">
          <span>Prezzo pagato per copia (€, facoltativo)</span>
          <input inputMode="decimal" placeholder="es. 12,50" value={paid} onChange={(e) => setPaid(e.target.value)} />
        </label>
      </div>
      {error && <p className="error">{error}</p>}
      <button disabled={saving} onClick={() => void save()}>
        {saving ? "Salvo…" : `Aggiungi ${quantity} in collezione`}
      </button>
    </div>
  );
}
