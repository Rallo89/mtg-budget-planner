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
