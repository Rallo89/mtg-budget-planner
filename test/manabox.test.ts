import { describe, expect, it } from "vitest";
import { parseCsv, toCsv } from "../src/shared/csv";
import { parseManabox, toManaboxCsv } from "../src/shared/manabox";

const HEADER =
  "Name,Set code,Set name,Collector number,Foil,Rarity,Quantity,ManaBox ID,Scryfall ID,Purchase price,Misprint,Altered,Signed,Condition,Language,Proxy,Purchase price currency,Added";

describe("CSV", () => {
  it("gestisce virgolette, virgole e BOM", () => {
    const rows = parseCsv('﻿a,b\n"King T\'Challa // Black Panther, Hope Enduring","x ""y"""\r\n');
    expect(rows).toEqual([["a", "b"], ["King T'Challa // Black Panther, Hope Enduring", 'x "y"']]);
  });
  it("andata e ritorno", () => {
    const data = [["a,b", 'c"d', "e"]];
    expect(parseCsv(toCsv(data))).toEqual(data);
  });
});

describe("Manabox", () => {
  const csv = `${HEADER}
"Thor, God of Thunder",MSH,Marvel Super Heroes,156,normal,mythic,1,113261,cddd314c-c271-475a-b076-01a8599c8015,9.5,false,false,false,near_mint,it,false,EUR,2026-12-06T16:27:52.512Z
Polluted Delta,MH3,Modern Horizons 3,438,foil,rare,4,1,e66d79c3-93fa-4232-959f-2bbc62954dfd,139.04,false,false,true,near_mint,it,false,EUR,2026-10-14T18:55:17.184Z
Rotta,MH3,x,1,glitter,rare,1,1,abc,1,false,false,false,near_mint,it,false,EUR,
Senza id,MH3,x,1,normal,rare,1,1,,1,false,false,false,near_mint,it,false,EUR,
`;

  it("legge le righe valide e segnala quelle scartate", () => {
    const { rows, errors } = parseManabox(csv);
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({ name: "Thor, God of Thunder", finish: "nonfoil", purchasePrice: 950, language: "it" });
    expect(rows[1]).toMatchObject({ finish: "foil", quantity: 4, purchasePrice: 13904, signed: true });
    expect(errors).toHaveLength(2);
    expect(errors[0]).toContain("glitter");
  });

  it("l'export si rilegge identico", () => {
    const { rows } = parseManabox(csv);
    const back = parseManabox(toManaboxCsv(rows)).rows;
    expect(back.map(({ manaboxId: _m, ...r }) => r)).toEqual(rows.map(({ manaboxId: _m, ...r }) => r));
  });

  it("rifiuta file senza le colonne essenziali", () => {
    expect(parseManabox("Nome,Quantità\nx,1").errors[0]).toContain("Colonne mancanti");
  });
});
