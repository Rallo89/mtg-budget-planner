import { describe, expect, it } from "vitest";
import { effectiveRule, isOldFrame, isPreferredCopy, satisfiesRule } from "../src/shared/editions";
import { parsePrice } from "../src/shared/money";

const retro = { frame: "1997", fullArt: false };
const modern = { frame: "2015", fullArt: false };
const fullArt = { frame: "2015", fullArt: true };

describe("regole di edizione", () => {
  it("riconosce old frame 1993 e 1997", () => {
    expect(isOldFrame({ frame: "1993", fullArt: false })).toBe(true);
    expect(isOldFrame(retro)).toBe(true);
    expect(isOldFrame(modern)).toBe(false);
  });

  it("preferita = old frame o full art, solo non foil", () => {
    expect(isPreferredCopy(retro, "nonfoil")).toBe(true);
    expect(isPreferredCopy(fullArt, "nonfoil")).toBe(true);
    expect(isPreferredCopy(modern, "nonfoil")).toBe(false);
    expect(isPreferredCopy(retro, "foil")).toBe(false);
  });

  it("'any' accetta qualsiasi copia", () => {
    expect(satisfiesRule("any", modern, "foil")).toBe(true);
    expect(satisfiesRule("preferred", modern, "nonfoil")).toBe(false);
  });

  it("l'eccezione sulla carta prevale sul formato", () => {
    expect(effectiveRule("preferred", "any")).toBe("any");
    expect(effectiveRule("preferred", undefined)).toBe("preferred");
  });
});

describe("prezzi", () => {
  it("converte le stringhe Scryfall in centesimi", () => {
    expect(parsePrice("19.01")).toBe(1901);
    expect(parsePrice(null)).toBeNull();
    expect(parsePrice("abc")).toBeNull();
  });
});
