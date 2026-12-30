import { useCallback, useEffect, useState } from "react";
import type { CollectionEntry, CollectionSummary, ImportKind } from "../shared/api";
import { runImport, type ImportReport } from "../shared/importer";
import { formatEur } from "../shared/money";
import { ScryfallClient } from "../shared/scryfall";
import { AddCard } from "./AddCard";
import { apiGet, apiPost } from "./api";
import { Sheet } from "./Sheet";
import { CardSheet } from "./CardSheet";
import { ExportPanel } from "./ExportPanel";

const KIND_LABEL: Record<ImportKind, string> = {
  baseline: "Collezione completa (solo la prima volta)",
  batch: "Lotto di carte aggiunte in Manabox",
  incoming: "Carte ordinate, in arrivo",
};

const FINISH_BADGE = { nonfoil: "", foil: "Foil", etched: "Etched" } as const;

type Panel = "import" | "export" | null;
type View = "owned" | "incoming" | "all";
const VIEW_LABEL: Record<View, string> = { owned: "In collezione", incoming: "In arrivo", all: "Tutte" };

export function Collection() {
  const [summary, setSummary] = useState<CollectionSummary | null>(null);
  const [entries, setEntries] = useState<CollectionEntry[]>([]);
  const [q, setQ] = useState("");
  const [sort, setSort] = useState("value");
  const [view, setView] = useState<View>("owned");
  const [panel, setPanel] = useState<Panel>(null);
  const [adding, setAdding] = useState(false);
  const [selected, setSelected] = useState<CollectionEntry | null>(null);
  const [arriving, setArriving] = useState<CollectionEntry | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  const notify = (m: string) => {
    setToast(m);
    setTimeout(() => setToast(null), 3000);
    void reload();
  };

  const reload = useCallback(async () => {
    const params = new URLSearchParams({ sort, view, limit: "100" });
    if (q) params.set("q", q);
    const [s, l] = await Promise.all([
      apiGet<CollectionSummary>("/api/collection/summary"),
      apiGet<{ entries: CollectionEntry[] }>(`/api/collection?${params}`),
    ]);
    setSummary(s);
    setEntries(l.entries);
    if (s.entries === 0) setPanel("import");
  }, [q, sort, view]);

  useEffect(() => {
    const t = setTimeout(() => void reload(), 250);
    return () => clearTimeout(t);
  }, [reload]);

  return (
    <div className="stack">
      {summary && (
        <section className="stats">
          <Stat label="Valore" value={formatEur(summary.value)} />
          <Stat label="Copie" value={summary.copies.toLocaleString("it-IT")} />
          <Stat label={`In arrivo (${summary.incomingCopies})`} value={formatEur(summary.incomingCost)} />
          <p className="hint">
            {view !== "owned" && "Le carte in arrivo si segnano come arrivate da Movimenti. "}
            Prezzi trend Cardmarket al {summary.lastPriceDay ?? "—"}
            {summary.unpriced > 0 && ` · ${summary.unpriced} copie senza prezzo`}
          </p>
        </section>
      )}

      <button onClick={() => setAdding(true)}>+ Aggiungi carta</button>
      <div className="toolbar">
        <button className="secondary grow" onClick={() => setPanel(panel === "import" ? null : "import")}>
          Importa da Manabox
        </button>
        <button className="secondary grow" onClick={() => setPanel(panel === "export" ? null : "export")}>
          Esporta per Manabox
        </button>
      </div>
      {panel === "import" && <ImportPanel onDone={reload} canBaseline={summary?.entries === 0} />}
      {panel === "export" && <ExportPanel />}

      <div className="segmented" role="group" aria-label="Quali carte mostrare">
        {(Object.keys(VIEW_LABEL) as View[]).map((v) => (
          <button key={v} className={view === v ? "active" : ""} onClick={() => setView(v)}>
            {v === "incoming" && summary ? `${VIEW_LABEL[v]} (${summary.incomingCopies})` : VIEW_LABEL[v]}
          </button>
        ))}
      </div>
      <div className="toolbar">
        <input type="search" placeholder="Cerca per nome…" value={q} onChange={(e) => setQ(e.target.value)} />
        <select value={sort} onChange={(e) => setSort(e.target.value)} aria-label="Ordina">
          <option value="value">Valore</option>
          <option value="name">Nome</option>
          <option value="recent">Recenti</option>
        </select>
      </div>

      <ul className="cards">
        {entries.length === 0 && view === "incoming" && <p className="hint">Nessuna carta in arrivo.</p>}
        {entries.map((e) => {
          const incoming = e.status === "incoming";
          const open = () => (incoming ? setArriving(e) : setSelected(e));
          return (
            <li key={e.id} onClick={open} role="button" tabIndex={0}
              className={incoming ? "incoming" : undefined}
              onKeyDown={(k) => k.key === "Enter" && open()}>
              <div className="card-main">
                <strong>{e.name}</strong>
                <span className="meta">
                  {e.setCode.toUpperCase()} #{e.collectorNumber}
                  {FINISH_BADGE[e.finish] && <span className="badge">{FINISH_BADGE[e.finish]}</span>}
                  {e.language !== "en" && <span className="badge">{e.language.toUpperCase()}</span>}
                  {e.status === "reserved" && <span className="badge warn">Venduta</span>}
                  {e.status === "lent_out" && <span className="badge warn">Prestata</span>}
                  {incoming && <span className="badge info">In arrivo</span>}
                </span>
                {incoming && (
                  <span className="meta">
                    {e.orderSource} · {e.orderedAt && new Date(`${e.orderedAt}T12:00`).toLocaleDateString("it-IT")}
                    {e.paidPrice != null && ` · pagata ${formatEur(e.paidPrice)}`}
                  </span>
                )}
              </div>
              <div className="card-side">
                <span className="qty">×{e.quantity}</span>
                {incoming ? (
                  <button className="small" onClick={(ev) => { ev.stopPropagation(); setArriving(e); }}>
                    Arrivata
                  </button>
                ) : (
                  <span className="meta">{e.price == null ? "n.d." : formatEur(e.price)}</span>
                )}
              </div>
            </li>
          );
        })}
      </ul>

      {adding && <AddCard onClose={() => setAdding(false)} onAdded={notify} />}
      {arriving && <ArrivalSheet entry={arriving} onClose={() => setArriving(null)} onDone={notify} />}
      {selected && <CardSheet entry={selected} onClose={() => setSelected(null)} onChanged={notify} />}
      {toast && <div className="toast">{toast}</div>}
    </div>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="stat">
      <span className="stat-label">{label}</span>
      <span className="stat-value">{value}</span>
    </div>
  );
}

function ImportPanel({ onDone, canBaseline }: { onDone: () => Promise<void>; canBaseline: boolean }) {
  const [kind, setKind] = useState<ImportKind>(canBaseline ? "baseline" : "batch");
  const [file, setFile] = useState<File | null>(null);
  const [progress, setProgress] = useState<[number, number] | null>(null);
  const [report, setReport] = useState<ImportReport | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function start() {
    if (!file) return;
    setError(null);
    setReport(null);
    setProgress([0, 1]);
    try {
      const r = await runImport(
        await file.text(),
        kind,
        file.name,
        { scryfall: new ScryfallClient(), api: apiPost },
        (d, t) => setProgress([d, t]),
      );
      setReport(r);
      await onDone();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setProgress(null);
    }
  }

  return (
    <section className="panel stack">
      <label className="field">
        <span>Cosa stai importando</span>
        <select value={kind} onChange={(e) => setKind(e.target.value as ImportKind)}>
          {(Object.keys(KIND_LABEL) as ImportKind[])
            .filter((k) => k !== "baseline" || canBaseline)
            .map((k) => (
              <option key={k} value={k}>
                {KIND_LABEL[k]}
              </option>
            ))}
        </select>
      </label>
      <label className="field">
        <span>File CSV esportato da Manabox</span>
        <input type="file" accept=".csv,text/csv" onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
      </label>
      <button disabled={!file || progress !== null} onClick={() => void start()}>
        {progress ? `Import… ${progress[0]}/${progress[1]}` : "Importa"}
      </button>
      {error && <p className="error">{error}</p>}
      {report && (
        <div className="report">
          <p>
            Importate {report.imported} righe ({report.copies} copie).
          </p>
          {report.skipped.length > 0 && (
            <details>
              <summary>{report.skipped.length} righe scartate</summary>
              <ul>
                {report.skipped.map((s) => (
                  <li key={s}>{s}</li>
                ))}
              </ul>
            </details>
          )}
        </div>
      )}
    </section>
  );
}

interface OrderDetail {
  id: number;
  source: string;
  items: Array<{ id: number; name: string; quantity: number; received: number }>;
}

/** Segna come arrivate (in tutto o in parte) le copie in arrivo di una carta, o l'intero ordine. */
function ArrivalSheet({ entry, onClose, onDone }: { entry: CollectionEntry; onClose: () => void; onDone: (m: string) => void }) {
  const itemId = -entry.id;
  const [qty, setQty] = useState(entry.quantity);
  const [order, setOrder] = useState<OrderDetail | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => void apiGet<OrderDetail>(`/api/orders/${entry.orderId}`).then(setOrder, () => {}), [entry.orderId]);
  const orderLeft = order?.items.reduce((s, i) => s + i.quantity - i.received, 0) ?? 0;

  async function receive(items: Array<{ itemId: number; quantity: number }> | null, msg: string) {
    setBusy(true);
    setError(null);
    try {
      await apiPost(`/api/orders/${entry.orderId}/receive`, { items });
      onDone(msg);
      onClose();
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  }

  return (
    <Sheet title={entry.name} onClose={onClose}>
      <div className="stack">
        <p className="meta">
          {entry.setCode.toUpperCase()} #{entry.collectorNumber} · {entry.orderSource} del{" "}
          {entry.orderedAt && new Date(`${entry.orderedAt}T12:00`).toLocaleDateString("it-IT")} · in arrivo ×{entry.quantity}
        </p>
        {entry.quantity > 1 && (
          <label className="field">
            <span>Quante ne sono arrivate</span>
            <input type="number" inputMode="numeric" min={1} max={entry.quantity} value={qty}
              onChange={(e) => setQty(Math.min(entry.quantity, Math.max(1, Math.floor(Number(e.target.value) || 1))))} />
          </label>
        )}
        <button disabled={busy} onClick={() => void receive([{ itemId, quantity: qty }], `${qty} × ${entry.name} in collezione`)}>
          {qty === 1 ? "Arrivata: sposta in collezione" : `Arrivate ${qty}: sposta in collezione`}
        </button>
        {order && orderLeft > entry.quantity && (
          <button className="secondary" disabled={busy}
            onClick={() => void receive(null, `Ordine ${order.source}: ${orderLeft} carte in collezione`)}>
            È arrivato tutto l'ordine ({orderLeft} carte)
          </button>
        )}
        {entry.referencePrice != null && entry.paidPrice == null && (
          <p className="hint">Ordine importato da Manabox: il prezzo pagato non è noto, la copia entra con il prezzo di riferimento.</p>
        )}
        {error && <p className="error">{error}</p>}
      </div>
    </Sheet>
  );
}
