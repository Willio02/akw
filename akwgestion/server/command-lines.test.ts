import { describe, expect, it } from "vitest";
import type { AkwRecord, RecordData, RecordKind } from "../shared/akw";
import {
  commandLinesHT,
  parseCommandLines,
  quoteCommandLines,
  serializeCommandLines,
} from "../shared/commandLines";
import { buildClientPrintDocument } from "./documents";
import { validateRecordData } from "./recordValidation";

const date = new Date("2026-12-15T12:00:00Z");

function record(
  kind: RecordKind,
  id: string,
  data: RecordData,
  affairId: string | null = null
): AkwRecord {
  return {
    id,
    kind,
    reference: `REF-${id}`,
    data,
    affairId,
    version: 1,
    archived: false,
    createdBy: 1,
    updatedBy: 1,
    createdAt: date,
    updatedAt: date,
  };
}

const lines = [
  { description: "  Pompe  ", quantity: 1.5, unit: " pièce ", unitPrice: 101 },
  { description: "Filtre", quantity: 2, unit: "lot", unitPrice: 25 },
];

function affair(stage = "Chiffrage") {
  return record("affaire", "a", {
    client: "Client",
    clientAddress: "Conakry",
    subject: "Projet",
    stage,
  });
}

function command(data: RecordData = {}, affairId = "a") {
  return record(
    "commande",
    "c",
    {
      type: "Client",
      party: "Client",
      date: "2026-12-15",
      subject: "Commande historique",
      amountHT: 999999,
      status: "À confirmer",
      ...data,
    },
    affairId
  );
}

describe("lignes de commande", () => {
  it("valide deux lignes, normalise les textes et additionne les totaux de ligne en GNF", () => {
    const parsed = parseCommandLines(JSON.stringify(lines));
    expect(parsed).toEqual([
      { description: "Pompe", quantity: 1.5, unit: "pièce", unitPrice: 101 },
      { description: "Filtre", quantity: 2, unit: "lot", unitPrice: 25 },
    ]);
    expect(commandLinesHT(parsed)).toBe(202);
    expect(commandLinesHT([parsed[0], parsed[0]])).toBe(304);
    expect(parseCommandLines(serializeCommandLines(parsed))).toEqual(parsed);
  });

  it("traite l’absence comme legacy mais rejette JSON, propriétés, quantités et prix invalides", () => {
    expect(parseCommandLines(undefined)).toEqual([]);
    expect(parseCommandLines(null)).toEqual([]);
    expect(parseCommandLines("")).toEqual([]);
    expect(() => parseCommandLines("[]")).toThrow("1 à 100");
    expect(() => parseCommandLines("not-json")).toThrow("JSON");
    expect(() =>
      parseCommandLines(JSON.stringify([{ ...lines[0], internalCost: 10 }]))
    ).toThrow("propriétés non autorisées");
    expect(() =>
      parseCommandLines(JSON.stringify([{ ...lines[0], quantity: 0 }]))
    ).toThrow("quantité");
    expect(() =>
      parseCommandLines(JSON.stringify([{ ...lines[0], unitPrice: 1.5 }]))
    ).toThrow("prix unitaire");
  });

  it("calcule le montant serveur et ignore le montant client avec lignes présentes", () => {
    const cleaned = validateRecordData("commande", {
      date: "2026-12-15",
      type: "Client",
      party: "Client",
      subject: "Commande",
      status: "À confirmer",
      amountHT: "ce montant ne doit pas être lu",
      commandLines: JSON.stringify(lines),
    });
    expect(cleaned.amountHT).toBe(202);
    expect(cleaned.commandLines).toBe(
      JSON.stringify([
        { description: "Pompe", quantity: 1.5, unit: "pièce", unitPrice: 101 },
        { description: "Filtre", quantity: 2, unit: "lot", unitPrice: 25 },
      ])
    );
    expect(() =>
      validateRecordData("commande", {
        date: "2026-12-15",
        type: "Client",
        party: "Client",
        subject: "Commande",
        status: "À confirmer",
        commandLines: JSON.stringify([
          { ...lines[0], quantity: Number.POSITIVE_INFINITY },
        ]),
      })
    ).toThrow("quantité");
  });

  it("copie seulement les lignes commerciales actives du chiffrage, triées par référence", () => {
    const a = affair();
    const first = record(
      "chiffrage",
      "q1",
      {
        subject: "Premier",
        quantity: 1,
        unit: "u",
        sellPrice: 10,
        buyPrice: 999,
        fees: 888,
        supplier: "SECRET",
      },
      a.id
    );
    first.reference = "REF-001";
    const second = record(
      "chiffrage",
      "q2",
      { subject: "Second", quantity: 2, unit: "lot", sellPrice: 20 },
      a.id
    );
    second.reference = "REF-002";
    const cancelled = record(
      "chiffrage",
      "q3",
      {
        subject: "Annulé",
        quantity: 1,
        unit: "u",
        sellPrice: 1,
        _cancellationReason: "retiré",
      },
      a.id
    );
    const serialized = quoteCommandLines(a.id, [a, second, cancelled, first]);
    expect(serialized).toBe(
      JSON.stringify([
        { description: "Premier", quantity: 1, unit: "u", unitPrice: 10 },
        { description: "Second", quantity: 2, unit: "lot", unitPrice: 20 },
      ])
    );
    expect(JSON.stringify(serialized)).not.toContain("SECRET");
    expect(quoteCommandLines("missing", [a, first])).toBeNull();
  });

  it("imprime un snapshot de commande sans relire les changements du devis", () => {
    const a = affair();
    const c = command({ commandLines: serializeCommandLines(lines) });
    const quote = record(
      "chiffrage",
      "q",
      { subject: "Devis", quantity: 1, unit: "u", sellPrice: 10 },
      a.id
    );
    const all = [a, c, quote];
    const printed = buildClientPrintDocument("commande", c.id, all);
    expect(printed.lines).toEqual([
      {
        description: "Pompe",
        quantity: 1.5,
        unit: "pièce",
        unitPrice: 101,
        totalHT: 152,
      },
      {
        description: "Filtre",
        quantity: 2,
        unit: "lot",
        unitPrice: 25,
        totalHT: 50,
      },
    ]);
    expect(printed.commandDetails?.amountHT).toBe(202);
    quote.data.sellPrice = 999999;
    expect(buildClientPrintDocument("commande", c.id, all).lines).toEqual(
      printed.lines
    );
  });

  it("refuse une commande ou une affaire annulée même si elle n’est pas archivée", () => {
    const a = affair();
    const c = command({ commandLines: serializeCommandLines(lines) });
    c.data.status = "Annulée";
    expect(() => buildClientPrintDocument("commande", c.id, [a, c])).toThrow();

    c.data.status = "À confirmer";
    a.data.stage = "Annulé";
    expect(() => buildClientPrintDocument("commande", c.id, [a, c])).toThrow();
  });
});
