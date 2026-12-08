import { formatEur } from "../shared/money";

export const CONDITIONS = [
  ["mint", "Mint"],
  ["near_mint", "Near Mint"],
  ["excellent", "Excellent"],
  ["good", "Good"],
  ["light_played", "Light Played"],
  ["played", "Played"],
  ["poor", "Poor"],
] as const;

export const LANGUAGES = [
  ["it", "Italiano"],
  ["en", "Inglese"],
  ["fr", "Francese"],
  ["de", "Tedesco"],
  ["es", "Spagnolo"],
  ["pt", "Portoghese"],
  ["ja", "Giapponese"],
  ["zhs", "Cinese semplificato"],
  ["ko", "Coreano"],
  ["ru", "Russo"],
] as const;

export const FINISH_LABEL = { nonfoil: "Normale", foil: "Foil", etched: "Etched" } as const;

export const conditionLabel = (c: string) => CONDITIONS.find(([k]) => k === c)?.[1] ?? c;

/** "12,50" o "12.50" -> 1250; vuoto -> null. */
export function parseEuroInput(v: string): number | null {
  const t = v.trim().replace(",", ".");
  if (t === "") return null;
  const n = Number(t);
  return Number.isFinite(n) && n >= 0 ? Math.round(n * 100) : null;
}

export function downloadText(filename: string, text: string) {
  const url = URL.createObjectURL(new Blob([text], { type: "text/csv;charset=utf-8" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export type Envelope = "short" | "long" | "opportunity";
export const ENVELOPE_LABEL: Record<Envelope, string> = {
  short: "Breve termine",
  long: "Lungo termine",
  opportunity: "Occasioni",
};
export const ENVELOPE_HINT: Record<Envelope, string> = {
  short: "Mazzi attivi",
  long: "Mazzi futuri (es. Legacy)",
  opportunity: "Carte sotto la media",
};

/** Data di oggi (YYYY-MM-DD) nel fuso del dispositivo. */
export const todayLocal = () => new Date().toLocaleDateString("en-CA");

export function EnvelopeSelect({ value, onChange }: { value: Envelope; onChange: (e: Envelope) => void }) {
  return (
    <select value={value} onChange={(e) => onChange(e.target.value as Envelope)}>
      {(Object.keys(ENVELOPE_LABEL) as Envelope[]).map((k) => (
        <option key={k} value={k}>
          {ENVELOPE_LABEL[k]}
        </option>
      ))}
    </select>
  );
}

/** "min 0,20 € · trend 1,81 €", segnalando quale usa il piano. */
export function priceLabel(p: { price: number | null; low?: number | null; trend?: number | null }, basis: "low" | "trend" = "low") {
  const eur = (v: number | null | undefined) => (v == null ? "n.d." : formatEur(v));
  if (basis === "low" && p.low == null) return `trend ${eur(p.trend ?? p.price)} (minimo n.d.)`;
  return basis === "low" ? `min ${eur(p.low)} · trend ${eur(p.trend)}` : `trend ${eur(p.trend ?? p.price)} · min ${eur(p.low)}`;
}
