// Regole di edizione: quali stampe sono ammesse per una carta.

export type EditionRule = "any" | "preferred";
export type Format = "standard" | "pioneer" | "modern" | "legacy";
export type Finish = "nonfoil" | "foil" | "etched";

export interface PrintingTraits {
  frame: string; // 1993, 1997, 2003, 2015, future
  fullArt: boolean;
}

/** Old frame = cornice 1993 o 1997 (comprese le ristampe "retro frame"). */
export function isOldFrame(p: PrintingTraits): boolean {
  return p.frame === "1993" || p.frame === "1997";
}

/**
 * Stampa preferita per Modern/Legacy: old frame oppure full art, non foil.
 * La finitura riguarda la copia posseduta, non la stampa.
 */
export function isPreferredCopy(p: PrintingTraits, finish: Finish): boolean {
  return finish === "nonfoil" && (isOldFrame(p) || p.fullArt);
}

/** Una copia soddisfa la regola? "any" accetta tutto. */
export function satisfiesRule(rule: EditionRule, p: PrintingTraits, finish: Finish): boolean {
  return rule === "any" || isPreferredCopy(p, finish);
}

/** Regola effettiva: l'eccezione sulla carta prevale su quella di formato. */
export function effectiveRule(
  formatRule: EditionRule,
  override: EditionRule | undefined,
): EditionRule {
  return override ?? formatRule;
}
