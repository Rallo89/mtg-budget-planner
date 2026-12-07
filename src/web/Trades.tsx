import { useCallback, useEffect, useState } from "react";
import type { Finish } from "../shared/editions";
import { formatEur } from "../shared/money";
import { toCardRow, toPriceRow, type ScryfallCard } from "../shared/scryfall";
import { apiGet, apiPatch, apiPost, apiDelete } from "./api";
import { CardPicker, finishesOf, fmt, PickedCard, trendPrice } from "./CardPicker";
import {
  CONDITIONS, conditionLabel, ENVELOPE_LABEL, EnvelopeSelect, FINISH_LABEL, LANGUAGES, parseEuroInput, todayLocal,
  type Envelope,
} from "./labels";
import { Sheet } from "./Sheet";

type Segment = "orders" | "sales" | "loans";

export function Trades() {
  const [segment, setSegment] = useState<Segment>("orders");
  return (
    <div className="stack">
      <div className="segmented" role="tablist">
        {(
          [
            ["orders", "Acquisti"],
            ["sales", "Vendite"],
            ["loans", "Prestiti"],
          ] as const
        ).map(([k, l]) => (
          <button key={k} role="tab" aria-selected={segment === k} className={segment === k ? "active" : ""} onClick={() => setSegment(k)}>
            {l}
          </button>
        ))}
      </div>
      {segment === "orders" && <Orders />}
      {segment === "sales" && <Sales />}
      {segment === "loans" && <Loans />}
    </div>
  );
}

// ---------------- Acquisti ----------------

interface OrderSummary {
  id: number;
  source: string;
  orderedAt: string;
  status: "ordered" | "shipped" | "received" | "problem" | "cancelled";
  envelope: Envelope;
  shippingCost: number;
  trackingCode: string | null;
  notes: string | null;
  imported: boolean;
  cards: number;
  received: number;
  total: number;
}

interface OrderItem {
  id: number;
  name: string;
  setCode: string;
  collectorNumber: string;
  finish: Finish;
  condition: string;
  language: string;
  quantity: number;
  received: number;
  unitPrice: number;
  priceIsEstimate: number;
}

const ORDER_STATUS: Record<OrderSummary["status"], string> = {
  ordered: "Ordinato",
  shipped: "Spedito",
  received: "Ricevuto",
  problem: "Problema",
  cancelled: "Annullato",
};

const dateIt = (d: string) => new Date(`${d}T12:00:00`).toLocaleDateString("it-IT");

function Orders() {
  const [open, setOpen] = useState(true);
  const [orders, setOrders] = useState<OrderSummary[]>([]);
  const [selected, setSelected] = useState<number | null>(null);
  const [creating, setCreating] = useState(false);

  const reload = useCallback(async () => {
    setOrders((await apiGet<{ orders: OrderSummary[] }>(`/api/orders?open=${open ? 1 : 0}`)).orders);
  }, [open]);
  useEffect(() => void reload(), [reload]);

  return (
    <>
      <button onClick={() => setCreating(true)}>+ Nuovo ordine</button>
      <label className="check">
        <input type="checkbox" checked={!open} onChange={(e) => setOpen(!e.target.checked)} /> Mostra anche ordini chiusi
      </label>
      {orders.length === 0 && <p className="hint">Nessun ordine{open ? " in arrivo" : ""}.</p>}
      <ul className="cards">
        {orders.map((o) => (
          <li key={o.id} onClick={() => setSelected(o.id)} role="button" tabIndex={0}>
            <div className="card-main">
              <strong>{o.source}</strong>
              <span className="meta">
                {dateIt(o.orderedAt)} · {o.received}/{o.cards} carte arrivate
                {o.imported && <span className="badge">Da Manabox</span>}
              </span>
            </div>
            <div className="card-side">
              <span className={`status status-${o.status}`}>{ORDER_STATUS[o.status]}</span>
              <span className="meta">
                {o.imported ? "~" : ""}
                {formatEur(o.total)}
              </span>
            </div>
          </li>
        ))}
      </ul>
      {creating && <NewOrder onClose={() => setCreating(false)} onDone={reload} />}
      {selected !== null && <OrderDetail id={selected} onClose={() => setSelected(null)} onChanged={reload} />}
    </>
  );
}

interface DraftItem {
  print: ScryfallCard;
  finish: Finish;
  condition: string;
  language: string;
  quantity: number;
  unitPrice: string;
}

function NewOrder({ onClose, onDone }: { onClose: () => void; onDone: () => Promise<void> }) {
  const [source, setSource] = useState("Cardmarket");
  const [orderedAt, setOrderedAt] = useState(todayLocal());
  const [envelope, setEnvelope] = useState<Envelope>("short");
  const [shipping, setShipping] = useState("");
  const [tracking, setTracking] = useState("");
  const [items, setItems] = useState<DraftItem[]>([]);
  const [picking, setPicking] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const update = (i: number, patch: Partial<DraftItem>) =>
    setItems(items.map((it, n) => (n === i ? { ...it, ...patch } : it)));

  const cardsTotal = items.reduce((s, it) => s + it.quantity * (parseEuroInput(it.unitPrice) ?? 0), 0);
  const total = cardsTotal + (parseEuroInput(shipping) ?? 0);

  async function save() {
    setError(null);
    const priced = items.map((it) => ({ ...it, cents: parseEuroInput(it.unitPrice) }));
    if (priced.some((it) => it.cents == null)) return setError("Indica il prezzo pagato di ogni carta");
    const ship = shipping.trim() === "" ? 0 : parseEuroInput(shipping);
    if (ship == null) return setError("Spedizione non valida");
    setBusy(true);
    const nowIso = new Date().toISOString();
    try {
      await apiPost("/api/orders", {
        source, orderedAt, envelope, shippingCost: ship, trackingCode: tracking.trim() || null,
        items: priced.map((it) => ({
          card: toCardRow(it.print, nowIso),
          price: toPriceRow(it.print, nowIso.slice(0, 10)),
          finish: it.finish, condition: it.condition, language: it.language,
          quantity: it.quantity, unitPrice: it.cents,
        })),
      });
      await onDone();
      onClose();
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  }

  return (
    <Sheet title="Nuovo ordine" onClose={onClose}>
      <div className="form-grid">
        <label className="field">
          <span>Dove</span>
          <input value={source} onChange={(e) => setSource(e.target.value)} placeholder="Cardmarket, negozio…" />
        </label>
        <label className="field">
          <span>Data</span>
          <input type="date" value={orderedAt} onChange={(e) => setOrderedAt(e.target.value)} />
        </label>
        <label className="field">
          <span>Busta</span>
          <EnvelopeSelect value={envelope} onChange={setEnvelope} />
        </label>
        <label className="field">
          <span>Spedizione (€)</span>
          <input inputMode="decimal" value={shipping} onChange={(e) => setShipping(e.target.value)} placeholder="0" />
        </label>
        <label className="field span2">
          <span>Codice di tracciamento (facoltativo)</span>
          <input value={tracking} onChange={(e) => setTracking(e.target.value)} />
        </label>
      </div>

      <h3 className="section-title">Carte ({items.reduce((s, i) => s + i.quantity, 0)})</h3>
      {items.map((it, i) => (
        <div key={`${it.print.id}-${i}`} className="panel stack">
          <div className="row-between">
            <strong>
              {it.print.name} <span className="meta">{it.print.set.toUpperCase()} #{it.print.collector_number}</span>
            </strong>
            <button className="icon" aria-label="Togli" onClick={() => setItems(items.filter((_, n) => n !== i))}>
              ✕
            </button>
          </div>
          <div className="form-grid">
            <label className="field">
              <span>Prezzo a copia (€)</span>
              <input inputMode="decimal" value={it.unitPrice} onChange={(e) => update(i, { unitPrice: e.target.value })} />
            </label>
            <label className="field">
              <span>Quantità</span>
              <input
                type="number"
                inputMode="numeric"
                min={1}
                value={it.quantity}
                onChange={(e) => update(i, { quantity: Math.max(1, Math.floor(Number(e.target.value) || 1)) })}
              />
            </label>
            <label className="field">
              <span>Finitura</span>
              <select value={it.finish} onChange={(e) => update(i, { finish: e.target.value as Finish })}>
                {finishesOf(it.print).map((f) => (
                  <option key={f} value={f}>
                    {FINISH_LABEL[f]}
                  </option>
                ))}
              </select>
            </label>
            <label className="field">
              <span>Lingua</span>
              <select value={it.language} onChange={(e) => update(i, { language: e.target.value })}>
                {LANGUAGES.map(([k, l]) => (
                  <option key={k} value={k}>
                    {l}
                  </option>
                ))}
              </select>
            </label>
            <label className="field span2">
              <span>Condizione</span>
              <select value={it.condition} onChange={(e) => update(i, { condition: e.target.value })}>
                {CONDITIONS.map(([k, l]) => (
                  <option key={k} value={k}>
                    {l}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <span className="hint">Trend: {fmt(trendPrice(it.print, it.finish))}</span>
        </div>
      ))}

      {picking ? (
        <div className="panel">
          <CardPicker
            onPick={(p) => {
              const finish = finishesOf(p)[0] ?? "nonfoil";
              const trend = trendPrice(p, finish);
              setItems([
                ...items,
                {
                  print: p, finish, condition: "near_mint", language: "it", quantity: 1,
                  unitPrice: trend == null ? "" : (trend / 100).toFixed(2).replace(".", ","),
                },
              ]);
              setPicking(false);
            }}
          />
        </div>
      ) : (
        <button className="secondary" onClick={() => setPicking(true)}>
          + Aggiungi un'altra carta
        </button>
      )}

      <div className="row-between">
        <span>Totale (carte + spedizione)</span>
        <strong>{formatEur(total)}</strong>
      </div>
      <p className="hint">Il prezzo proposto è il trend di oggi: correggilo con quello che hai pagato davvero.</p>
      {error && <p className="error">{error}</p>}
      <button disabled={busy || items.length === 0} onClick={() => void save()}>
        {busy ? "Salvo…" : `Registra ordine · ${formatEur(total)} da ${ENVELOPE_LABEL[envelope]}`}
      </button>
    </Sheet>
  );
}

function OrderDetail({ id, onClose, onChanged }: { id: number; onClose: () => void; onChanged: () => Promise<void> }) {
  const [order, setOrder] = useState<(OrderSummary & { items: OrderItem[] }) | null>(null);
  const [tracking, setTracking] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const o = await apiGet<OrderSummary & { items: OrderItem[] }>(`/api/orders/${id}`);
    setOrder(o);
    setTracking(o.trackingCode ?? "");
  }, [id]);
  useEffect(() => void load(), [load]);

  async function act(fn: () => Promise<unknown>) {
    setBusy(true);
    setError(null);
    try {
      await fn();
      await Promise.all([load(), onChanged()]);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  if (!order) return null;
  const closed = order.status === "received" || order.status === "cancelled";
  const pending = order.items.filter((i) => i.received < i.quantity);

  return (
    <Sheet title={`${order.source} · ${dateIt(order.orderedAt)}`} onClose={onClose}>
      <div className="row-between">
        <span className={`status status-${order.status}`}>{ORDER_STATUS[order.status]}</span>
        <span>
          {order.imported ? "~" : ""}
          {formatEur(order.total)}
          {order.imported ? " (stimato, fuori budget)" : ` · ${ENVELOPE_LABEL[order.envelope]}`}
        </span>
      </div>
      {order.notes && <p className="hint">{order.notes}</p>}

      <ul className="cards">
        {order.items.map((it) => (
          <li key={it.id} className="static">
            <div className="card-main">
              <strong>{it.name}</strong>
              <span className="meta">
                {it.setCode.toUpperCase()} #{it.collectorNumber} · {FINISH_LABEL[it.finish]} · {conditionLabel(it.condition)} ·{" "}
                {it.language.toUpperCase()}
              </span>
              <span className="meta">
                Arrivate {it.received}/{it.quantity} · {it.priceIsEstimate ? "~" : ""}
                {formatEur(it.unitPrice)} a copia
              </span>
            </div>
            {!closed && it.received < it.quantity && (
              <div className="card-side">
                <button
                  className="small"
                  disabled={busy}
                  onClick={() =>
                    void act(() =>
                      apiPost(`/api/orders/${id}/receive`, { items: [{ itemId: it.id, quantity: it.quantity - it.received }] }),
                    )
                  }
                >
                  Arrivata
                </button>
                <button
                  className="link small"
                  disabled={busy}
                  onClick={() => {
                    if (confirm(`Togliere ${it.name} dall'ordine (non arrivata / rimborsata)?`))
                      void act(() => apiDelete(`/api/orders/${id}/items/${it.id}`));
                  }}
                >
                  Togli
                </button>
              </div>
            )}
          </li>
        ))}
      </ul>

      {!closed && (
        <>
          {pending.length > 1 && (
            <button disabled={busy} onClick={() => void act(() => apiPost(`/api/orders/${id}/receive`, { items: null }))}>
              Arrivato tutto ({pending.reduce((s, i) => s + i.quantity - i.received, 0)} carte)
            </button>
          )}
          <label className="field">
            <span>Codice di tracciamento</span>
            <div className="toolbar">
              <input value={tracking} onChange={(e) => setTracking(e.target.value)} />
              <button
                className="secondary"
                disabled={busy}
                onClick={() => void act(() => apiPatch(`/api/orders/${id}`, { trackingCode: tracking.trim() || null, status: "shipped" }))}
              >
                Spedito
              </button>
            </div>
          </label>
          <div className="toolbar">
            <button
              className="secondary grow"
              disabled={busy}
              onClick={() => {
                const note = prompt("Cosa non va? (carta sbagliata, mancante, danneggiata…)", order.notes ?? "");
                if (note !== null) void act(() => apiPatch(`/api/orders/${id}`, { status: "problem", notes: note }));
              }}
            >
              Segnala problema
            </button>
            {order.received === 0 && (
              <button
                className="danger grow"
                disabled={busy}
                onClick={() => {
                  if (confirm("Annullare l'ordine? La spesa esce dal budget.")) void act(() => apiPatch(`/api/orders/${id}`, { status: "cancelled" }));
                }}
              >
                Annulla ordine
              </button>
            )}
          </div>
        </>
      )}
      {error && <p className="error">{error}</p>}
    </Sheet>
  );
}

// ---------------- Vendite ----------------

interface SaleRow {
  id: number;
  channel: string;
  soldAt: string;
  status: "reserved" | "shipped" | "cancelled";
  envelope: Envelope;
  fees: number;
  shippingCost: number;
  cards: number;
  gross: number;
  net: number;
  summary: string | null;
}

const SALE_STATUS = { reserved: "Da spedire", shipped: "Spedita", cancelled: "Annullata" } as const;

function Sales() {
  const [open, setOpen] = useState(true);
  const [sales, setSales] = useState<SaleRow[]>([]);
  const [error, setError] = useState<string | null>(null);
  const reload = useCallback(async () => {
    setSales((await apiGet<{ sales: SaleRow[] }>(`/api/sales?open=${open ? 1 : 0}`)).sales);
  }, [open]);
  useEffect(() => void reload(), [reload]);

  async function act(path: string, question: string) {
    if (!confirm(question)) return;
    setError(null);
    try {
      await apiPost(path, {});
      await reload();
    } catch (e) {
      setError((e as Error).message);
    }
  }

  return (
    <>
      <p className="hint">Per vendere una carta aprila dalla Collezione e tocca “Vendi”.</p>
      <label className="check">
        <input type="checkbox" checked={!open} onChange={(e) => setOpen(!e.target.checked)} /> Mostra anche vendite chiuse
      </label>
      {sales.length === 0 && <p className="hint">Nessuna vendita{open ? " da spedire" : ""}.</p>}
      <ul className="cards">
        {sales.map((s) => (
          <li key={s.id} className="static column">
            <div className="row-between">
              <strong>
                {s.channel} <span className="meta">· {dateIt(s.soldAt)}</span>
              </strong>
              <span className={`status status-${s.status}`}>{SALE_STATUS[s.status]}</span>
            </div>
            <span className="meta">{s.summary}</span>
            <span className="meta">
              Lordo {formatEur(s.gross)} − commissioni {formatEur(s.fees)} − spedizione {formatEur(s.shippingCost)} ={" "}
              <strong>{formatEur(s.net)}</strong> in {ENVELOPE_LABEL[s.envelope]}
            </span>
            {s.status === "reserved" && (
              <div className="toolbar">
                <button className="grow" onClick={() => void act(`/api/sales/${s.id}/ship`, "Spedita? Le carte escono dalla collezione.")}>
                  Spedita
                </button>
                <button
                  className="secondary grow"
                  onClick={() => void act(`/api/sales/${s.id}/cancel`, "Annullare? Le carte tornano disponibili e l'incasso esce dal budget.")}
                >
                  Annulla
                </button>
              </div>
            )}
          </li>
        ))}
      </ul>
      {error && <p className="error">{error}</p>}
    </>
  );
}

// ---------------- Prestiti ----------------

interface LoanRow {
  id: number;
  direction: "in" | "out";
  person: string;
  quantity: number;
  startedAt: string;
  dueAt: string | null;
  returnedAt: string | null;
  name: string;
  setCode: string;
}

function Loans() {
  const [open, setOpen] = useState(true);
  const [loans, setLoans] = useState<LoanRow[]>([]);
  const [borrowing, setBorrowing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const reload = useCallback(async () => {
    setLoans((await apiGet<{ loans: LoanRow[] }>(`/api/loans?open=${open ? 1 : 0}`)).loans);
  }, [open]);
  useEffect(() => void reload(), [reload]);
  const today = todayLocal();

  return (
    <>
      <button onClick={() => setBorrowing(true)}>+ Carta ricevuta in prestito</button>
      <p className="hint">Per prestare una tua carta aprila dalla Collezione e tocca “Presta”.</p>
      <label className="check">
        <input type="checkbox" checked={!open} onChange={(e) => setOpen(!e.target.checked)} /> Mostra anche prestiti chiusi
      </label>
      {loans.length === 0 && <p className="hint">Nessun prestito{open ? " aperto" : ""}.</p>}
      <ul className="cards">
        {loans.map((l) => {
          const late = !l.returnedAt && l.dueAt && l.dueAt < today;
          return (
            <li key={l.id} className="static">
              <div className="card-main">
                <strong>
                  {l.quantity}× {l.name}
                </strong>
                <span className="meta">
                  {l.direction === "in" ? `Prestata da ${l.person}` : `Prestata a ${l.person}`} · dal {dateIt(l.startedAt)}
                </span>
                <span className={`meta ${late ? "negative" : ""}`}>
                  {l.returnedAt ? `Restituita il ${dateIt(l.returnedAt)}` : l.dueAt ? `Da restituire entro il ${dateIt(l.dueAt)}` : "Senza scadenza"}
                </span>
              </div>
              {!l.returnedAt && (
                <div className="card-side">
                  <button
                    className="small"
                    onClick={async () => {
                      if (!confirm(l.direction === "in" ? `Hai restituito ${l.name} a ${l.person}?` : `${l.person} ti ha restituito ${l.name}?`)) return;
                      try {
                        await apiPost(`/api/loans/${l.id}/return`, {});
                        await reload();
                      } catch (e) {
                        setError((e as Error).message);
                      }
                    }}
                  >
                    Restituita
                  </button>
                </div>
              )}
            </li>
          );
        })}
      </ul>
      {error && <p className="error">{error}</p>}
      {borrowing && <BorrowIn onClose={() => setBorrowing(false)} onDone={reload} />}
    </>
  );
}

function BorrowIn({ onClose, onDone }: { onClose: () => void; onDone: () => Promise<void> }) {
  const [print, setPrint] = useState<ScryfallCard | null>(null);
  const [person, setPerson] = useState("");
  const [quantity, setQuantity] = useState(1);
  const [dueAt, setDueAt] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  return (
    <Sheet title="Carta ricevuta in prestito" onClose={onClose}>
      {!print ? (
        <CardPicker onPick={setPrint} />
      ) : (
        <>
          <PickedCard print={print} finish="nonfoil" onChange={() => setPrint(null)} />
          <div className="form-grid">
            <label className="field">
              <span>Da chi</span>
              <input value={person} onChange={(e) => setPerson(e.target.value)} />
            </label>
            <label className="field">
              <span>Quantità</span>
              <input type="number" min={1} value={quantity} onChange={(e) => setQuantity(Math.max(1, Math.floor(Number(e.target.value) || 1)))} />
            </label>
            <label className="field span2">
              <span>Da restituire entro (facoltativo)</span>
              <input type="date" value={dueAt} onChange={(e) => setDueAt(e.target.value)} />
            </label>
          </div>
          {error && <p className="error">{error}</p>}
          <button
            disabled={busy}
            onClick={async () => {
              setBusy(true);
              setError(null);
              try {
                await apiPost("/api/loans/in", {
                  card: toCardRow(print, new Date().toISOString()),
                  quantity, person, startedAt: todayLocal(), dueAt: dueAt || null,
                });
                await onDone();
                onClose();
              } catch (e) {
                setError((e as Error).message);
                setBusy(false);
              }
            }}
          >
            Registra prestito
          </button>
        </>
      )}
    </Sheet>
  );
}
