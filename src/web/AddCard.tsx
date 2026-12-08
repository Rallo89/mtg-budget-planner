import { useMemo, useState } from "react";
import type { CopyInput } from "../shared/api";
import type { Finish } from "../shared/editions";
import { toCardRow, toPriceRow, type ScryfallCard } from "../shared/scryfall";
import { apiPost } from "./api";
import { CardPicker, finishesOf, PickedCard } from "./CardPicker";
import { CONDITIONS, EnvelopeSelect, FINISH_LABEL, LANGUAGES, parseEuroInput, todayLocal, type Envelope } from "./labels";
import { formatEur } from "../shared/money";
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
  const [origin, setOrigin] = useState<Origin>("owned");
  const [source, setSource] = useState("Cardmarket");
  const [envelope, setEnvelope] = useState<Envelope>("short");
  const [shipping, setShipping] = useState("");
  const [date, setDate] = useState(todayLocal());
  const bought = origin !== "owned";
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function save() {
    const paidPrice = parseEuroInput(paid);
    if (paid.trim() !== "" && paidPrice == null) return setError("Prezzo non valido");
    const ship = shipping.trim() === "" ? 0 : parseEuroInput(shipping);
    if (bought) {
      if (paidPrice == null) return setError("Indica quanto l'hai pagata: serve al budget");
      if (ship == null) return setError("Spedizione non valida");
      if (!source.trim()) return setError("Indica dove l'hai comprata");
    }
    setSaving(true);
    setError(null);
    const nowIso = new Date().toISOString();
    const card = toCardRow(print, nowIso);
    const price = toPriceRow(print, nowIso.slice(0, 10));
    try {
      if (bought) {
        // Un acquisto passa sempre da un ordine: così scala il budget e, se non è arrivato, risulta in arrivo.
        await apiPost("/api/orders", {
          source, orderedAt: date, envelope, shippingCost: ship, trackingCode: null, notes: null,
          items: [{ card, price, finish, condition, language, quantity, unitPrice: paidPrice }],
          receiveNow: origin === "arrived",
        });
        onSaved(
          origin === "arrived"
            ? `Aggiunte ${quantity} × ${print.name} · ${formatEur(paidPrice! * quantity + (ship ?? 0))} dal budget`
            : `${quantity} × ${print.name} in arrivo (vedi Movimenti)`,
        );
        return;
      }
      const copy: CopyInput = {
        scryfallId: print.id, finish, condition, language,
        signed: false, altered: false, misprint: false,
        quantity, referencePrice: null, paidPrice, acquiredAt: nowIso,
      };
      await apiPost("/api/collection/add", { card, price, copy });
      onSaved(`Aggiunte ${quantity} × ${print.name}`);
    } catch (e) {
      setError((e as Error).message);
      setSaving(false);
    }
  }

  return (
    <div className="stack">
      <PickedCard print={print} finish={finish} onChange={onBack} />
      <div className="segmented" role="group" aria-label="Provenienza">
        {(Object.keys(ORIGIN_LABEL) as Origin[]).map((o) => (
          <button key={o} className={origin === o ? "active" : ""} onClick={() => setOrigin(o)}>
            {ORIGIN_LABEL[o]}
          </button>
        ))}
      </div>
      <p className="hint">{ORIGIN_HINT[origin]}</p>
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
          <span>{bought ? "Prezzo pagato per copia (€)" : "Prezzo pagato per copia (€, facoltativo, non tocca il budget)"}</span>
          <input inputMode="decimal" placeholder="es. 12,50" value={paid} onChange={(e) => setPaid(e.target.value)} />
        </label>
        {bought && (
          <>
            <label className="field">
              <span>Dove</span>
              <input value={source} onChange={(e) => setSource(e.target.value)} placeholder="Cardmarket, negozio…" />
            </label>
            <label className="field">
              <span>Data acquisto</span>
              <input type="date" value={date} onChange={(e) => setDate(e.target.value)} />
            </label>
            <label className="field">
              <span>Busta</span>
              <EnvelopeSelect value={envelope} onChange={setEnvelope} />
            </label>
            <label className="field">
              <span>Spedizione (€)</span>
              <input inputMode="decimal" placeholder="0" value={shipping} onChange={(e) => setShipping(e.target.value)} />
            </label>
          </>
        )}
      </div>
      {error && <p className="error">{error}</p>}
      <button disabled={saving} onClick={() => void save()}>
        {saving ? "Salvo…" : origin === "incoming" ? `Registra ${quantity} in arrivo` : `Aggiungi ${quantity} in collezione`}
      </button>
    </div>
  );
}

type Origin = "owned" | "arrived" | "incoming";
const ORIGIN_LABEL: Record<Origin, string> = { owned: "Già mia", arrived: "Comprata, arrivata", incoming: "Comprata, in arrivo" };
const ORIGIN_HINT: Record<Origin, string> = {
  owned: "Carta che avevi già, regalata o trovata in una busta: entra in collezione senza toccare il budget.",
  arrived: "Acquisto già in mano: entra in collezione e il costo scala dalla busta scelta.",
  incoming: "Acquisto non ancora arrivato: il costo scala subito dalla busta, la carta conta per i mazzi e la segni come arrivata da Movimenti.",
};
