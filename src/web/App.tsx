import { useEffect, useState } from "react";
import { Budget } from "./Budget";
import { Collection } from "./Collection";
import { Decks } from "./Decks";
import { PlanView } from "./Plan";
import { Trades } from "./Trades";

const SECTIONS = [
  { id: "collection", label: "Collezione" },
  { id: "decks", label: "Mazzi" },
  { id: "orders", label: "Movimenti" },
  { id: "budget", label: "Budget" },
  { id: "plan", label: "Piano" },
] as const;

type SectionId = (typeof SECTIONS)[number]["id"];

export function App() {
  const [section, setSection] = useState<SectionId>("collection");
  const [health, setHealth] = useState<string>("…");

  useEffect(() => {
    fetch("/api/health")
      .then((r) => r.json() as Promise<{ db: string }>)
      .then((h) => setHealth(h.db === "migrated" ? "Database pronto" : "Database da migrare"))
      .catch(() => setHealth("API non raggiungibile"));
  }, []);

  return (
    <div className="app">
      <nav className="tabbar">
        {SECTIONS.map((s) => (
          <button
            key={s.id}
            className={s.id === section ? "active" : ""}
            aria-current={s.id === section ? "page" : undefined}
            onClick={() => setSection(s.id)}
          >
            {s.label}
          </button>
        ))}
      </nav>
      {health !== "Database pronto" && <p className="status-banner">{health}</p>}
      <main className="content">
        {section === "collection" && <Collection />}
        {section === "decks" && <Decks />}
        {section === "orders" && <Trades />}
        {section === "budget" && <Budget />}
        {section === "plan" && <PlanView />}
      </main>
    </div>
  );
}
