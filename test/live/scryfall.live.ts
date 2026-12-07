import { expect, it } from "vitest";
import { ScryfallClient, toCardRow, toPriceRow } from "../../src/shared/scryfall";
import { isPreferredCopy } from "../../src/shared/editions";

it("Scryfall reale: autocomplete, stampe, collection", async () => {
  const sf = new ScryfallClient("mtg-budget-planner/0.1");
  const names = await sf.autocomplete("polluted");
  expect(names).toContain("Polluted Delta");
  const prints = await sf.printsByName("Polluted Delta");
  const rows = prints.map((p) => ({ ...toCardRow(p, "x"), price: toPriceRow(p, "d").eur }));
  console.table(rows.map((r) => ({ set: r.set_code, frame: r.frame, full_art: r.full_art, eur: r.price,
    preferred: isPreferredCopy({ frame: r.frame, fullArt: r.full_art === 1 }, "nonfoil") })));
  const { found } = await sf.cardsById([prints[0]!.id]);
  expect(found[0]!.name).toBe("Polluted Delta");
}, 30000);
