import { useEffect, useState } from "react";
import { isOldFrame, type Finish } from "../shared/editions";
import { formatEur, parsePrice } from "../shared/money";
import { ScryfallClient, type ScryfallCard } from "../shared/scryfall";

export const sf = new ScryfallClient();

export const smallImage = (c: ScryfallCard) => c.image_uris?.small ?? c.card_faces?.[0]?.image_uris?.small;
export const normalImage = (c: ScryfallCard) => c.image_uris?.normal ?? c.card_faces?.[0]?.image_uris?.normal;
export const trendPrice = (c: ScryfallCard, f: Finish) =>
  parsePrice(f === "nonfoil" ? c.prices.eur : (c.prices.eur_foil ?? c.prices.eur));
export const fmt = (c: number | null) => (c == null ? "n.d." : formatEur(c));
export const finishesOf = (c: ScryfallCard): Finish[] =>
  c.finishes.filter((f): f is Finish => f === "nonfoil" || f === "foil" || f === "etched");

/** Ricerca per nome (autocompletamento) e scelta della stampa dalle immagini. */
export function CardPicker({ onPick }: { onPick: (c: ScryfallCard) => void }) {
  const [q, setQ] = useState("");
  const [names, setNames] = useState<string[]>([]);
  const [name, setName] = useState<string | null>(null);
  const [prints, setPrints] = useState<ScryfallCard[] | null>(null);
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
    setError(null);
    try {
      setPrints(await sf.printsByName(n)); // Scryfall: più recenti per prime
    } catch (e) {
      setError((e as Error).message);
    }
  }

  return (
    <div className="stack">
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
          <p className="hint">{prints.length} stampe: scegli quella giusta.</p>
          <div className="print-grid">
            {prints.map((p) => (
              <button key={p.id} className="print" onClick={() => onPick(p)}>
                {smallImage(p) ? <img src={smallImage(p)} alt="" loading="lazy" /> : <div className="noimg" />}
                <span>
                  {p.set.toUpperCase()} #{p.collector_number}
                </span>
                <span className="meta">{fmt(trendPrice(p, "nonfoil"))}</span>
                {(isOldFrame({ frame: p.frame, fullArt: p.full_art }) || p.full_art) && (
                  <span className="badge">{p.full_art ? "Full art" : "Old frame"}</span>
                )}
              </button>
            ))}
          </div>
        </>
      )}
      {error && <p className="error">{error}</p>}
    </div>
  );
}

/** Intestazione della stampa scelta, con pulsante per cambiarla. */
export function PickedCard({ print, finish, onChange }: { print: ScryfallCard; finish: Finish; onChange: () => void }) {
  const img = normalImage(print);
  return (
    <div className="picked">
      {img && <img src={img} alt={print.name} />}
      <div className="stack">
        <strong>{print.name}</strong>
        <span className="meta">
          {print.set_name} · #{print.collector_number}
        </span>
        <span className="meta">Trend: {fmt(trendPrice(print, finish))}</span>
        <button className="link" onClick={onChange}>
          Cambia stampa
        </button>
      </div>
    </div>
  );
}
