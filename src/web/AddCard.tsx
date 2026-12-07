import { useEffect, useMemo, useState } from "react";
import type { CopyInput } from "../shared/api";
import type { Finish } from "../shared/editions";
import { isOldFrame } from "../shared/editions";
import { formatEur, parsePrice } from "../shared/money";
import { ScryfallClient, toCardRow, toPriceRow, type ScryfallCard } from "../shared/scryfall";
import { apiPost } from "./api";
import { CONDITIONS, FINISH_LABEL, LANGUAGES, parseEuroInput } from "./labels";
import { Sheet } from "./Sheet";

const sf = new ScryfallClient();

const imageOf = (c: ScryfallCard) => c.image_uris?.small ?? c.card_faces?.[0]?.image_uris?.small;
const priceOf = (c: ScryfallCard, f: Finish) =>
  parsePrice(f === "nonfoil" ? c.prices.eur : (c.prices.eur_foil ?? c.prices.eur));

export function AddCard({ onClose, onAdded }: { onClose: () => void; onAdded: (msg: string) => void }) {
  const [q, setQ] = useState("");
  const [names, setNames] = useState<string[]>([]);
  const [name, setName] = useState<string | null>(null);
  const [prints, setPrints] = useState<ScryfallCard[] | null>(null);
  const [print, setPrint] = useState<ScryfallCard | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (name || q.trim().length < 2) return setNames([]);
    const t = setTimeout(() => {
      sf.autocomplete(q.trim()).then(setNames, (e: Error) => setError(e.message));
    }, 250);
    return () => clearTimeout(t);
  }, [q, name]);

  async function pickName(n: string) {
    setName(n);
    setNames([]);
    setPrints(null);
    try {
      setPrints(await sf.printsByName(n)); // Scryfall: più recenti per prime
    } catch (e) {
      setError((e as Error).message);
    }
  }

  return (
    <Sheet title="Aggiungi carta" onClose={onClose}>
      {!print && (
        <>
          <input
            type="search"
            autoFocus
            placeholder="Nome della carta (in inglese)…"
            value={name ?? q}
            onChange={(e) => {
              setName(null);
              setPrints(null);
              setQ(e.target.value);
            }}
          />
          {names.length > 0 && (
            <ul className="suggestions">
              {names.map((n) => (
                <li key={n}>
                  <button className="link" onClick={() => void pickName(n)}>
                    {n}
                  </button>
                </li>
              ))}
            </ul>
          )}
          {name && !prints && !error && <p className="hint">Carico le stampe…</p>}
          {prints && (
            <>
              <p className="hint">{prints.length} stampe: scegli quella che hai.</p>
              <div className="print-grid">
                {prints.map((p) => (
                  <button key={p.id} className="print" onClick={() => setPrint(p)}>
                    {imageOf(p) ? <img src={imageOf(p)} alt="" loading="lazy" /> : <div className="noimg" />}
                    <span>
                      {p.set.toUpperCase()} #{p.collector_number}
                    </span>
                    <span className="meta">{fmt(priceOf(p, "nonfoil"))}</span>
                    {(isOldFrame({ frame: p.frame, fullArt: p.full_art }) || p.full_art) && (
                      <span className="badge">{p.full_art ? "Full art" : "Old frame"}</span>
                    )}
                  </button>
                ))}
              </div>
            </>
          )}
        </>
      )}
      {print && (
        <CopyForm
          print={print}
          onBack={() => setPrint(null)}
          onSaved={(msg) => {
            onAdded(msg);
            onClose();
          }}
        />
      )}
      {error && <p className="error">{error}</p>}
    </Sheet>
  );
}

const fmt = (c: number | null) => (c == null ? "n.d." : formatEur(c));

function CopyForm({ print, onBack, onSaved }: { print: ScryfallCard; onBack: () => void; onSaved: (m: string) => void }) {
  const finishes = useMemo(
    () => print.finishes.filter((f): f is Finish => f === "nonfoil" || f === "foil" || f === "etched"),
    [print],
  );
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

  const img = print.image_uris?.normal ?? print.card_faces?.[0]?.image_uris?.normal;
  return (
    <div className="stack">
      <div className="picked">
        {img && <img src={img} alt={print.name} />}
        <div className="stack">
          <strong>{print.name}</strong>
          <span className="meta">
            {print.set_name} · #{print.collector_number}
          </span>
          <span className="meta">Trend: {fmt(priceOf(print, finish))}</span>
          <button className="link" onClick={onBack}>
            Cambia stampa
          </button>
        </div>
      </div>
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
