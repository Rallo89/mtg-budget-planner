import { useState } from "react";
import { toManaboxCsv, type ExportItem } from "../shared/manabox";
import { apiGet, apiPost } from "./api";
import { downloadText } from "./labels";

interface Delta {
  upToEventId: number | null;
  added: ExportItem[];
  removed: ExportItem[];
}

const copies = (items: ExportItem[]) => items.reduce((s, i) => s + i.quantity, 0);
const plural = (n: number) => `${n} ${n === 1 ? "copia" : "copie"}`;
const stamp = () => new Date().toISOString().slice(0, 10);

export function ExportPanel() {
  const [delta, setDelta] = useState<Delta | null>(null);
  const [downloaded, setDownloaded] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function preview() {
    setError(null);
    setMsg(null);
    setDownloaded(false);
    try {
      setDelta(await apiGet<Delta>("/api/export/manabox/delta"));
    } catch (e) {
      setError((e as Error).message);
    }
  }

  function download(d: Delta) {
    if (d.added.length) downloadText(`manabox-aggiunte-${stamp()}.csv`, toManaboxCsv(d.added));
    if (d.removed.length) downloadText(`manabox-rimozioni-${stamp()}.csv`, toManaboxCsv(d.removed));
    setDownloaded(true);
  }

  async function confirmDone(d: Delta) {
    await apiPost("/api/export/manabox/delta/confirm", { upToEventId: d.upToEventId });
    setDelta(null);
    setMsg("Modifiche segnate come riportate in Manabox.");
  }

  async function full() {
    setError(null);
    try {
      const { items } = await apiGet<{ items: ExportItem[] }>("/api/export/manabox/full");
      downloadText(`collezione-completa-${stamp()}.csv`, toManaboxCsv(items));
    } catch (e) {
      setError((e as Error).message);
    }
  }

  return (
    <section className="panel stack">
      <p className="hint">
        Le carte importate da Manabox non vengono riesportate: escono solo le modifiche fatte nell'app.
      </p>
      <div className="toolbar">
        <button onClick={() => void preview()}>Solo modifiche</button>
        <button className="secondary" onClick={() => void full()}>
          Collezione completa
        </button>
      </div>
      {delta &&
        (delta.added.length + delta.removed.length === 0 ? (
          <p>Nessuna modifica da riportare in Manabox.</p>
        ) : (
          <div className="stack">
            <p>
              Da aggiungere in Manabox: <strong>{plural(copies(delta.added))}</strong> · da togliere:{" "}
              <strong>{plural(copies(delta.removed))}</strong>.
            </p>
            {delta.removed.length > 0 && (
              <ul className="small-list">
                {delta.removed.map((i) => (
                  <li key={`${i.scryfallId}-${i.finish}-${i.condition}-${i.language}`}>
                    −{i.quantity} {i.name} ({i.setCode.toUpperCase()})
                  </li>
                ))}
              </ul>
            )}
            <button onClick={() => download(delta)}>Scarica i file CSV</button>
            {downloaded && (
              <button className="secondary" onClick={() => void confirmDone(delta)}>
                Fatto: le ho riportate in Manabox
              </button>
            )}
          </div>
        ))}
      {msg && <p>{msg}</p>}
      {error && <p className="error">{error}</p>}
    </section>
  );
}
