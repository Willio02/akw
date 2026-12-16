import { describe, it, expect } from "vitest";
import { buildClientPrintDocument, documentsRouter } from "./documents";
import { reviewDigest } from "./reviews";
import type { AkwRecord, RecordData, RecordKind } from "../shared/akw";
import type { TrpcContext } from "./_core/context";
const date = new Date("2026-12-14T12:00:00Z");
function record(
  kind: RecordKind,
  id: string,
  data: RecordData,
  affairId: string | null = null
): AkwRecord {
  return {
    id,
    kind,
    reference: "REF-" + id,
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
function approved(r: AkwRecord, all: AkwRecord[]) {
  r.data = {
    ...r.data,
    _reviewState: "approved",
    _reviewDigest: reviewDigest(r, all),
    _reviewBy: "Principal",
    _reviewDate: date.toISOString(),
  };
  return r;
}
const affair = () =>
  record("affaire", "a", {
    client: "Client autorisé",
    clientAddress: "Conakry",
    subject: "Équipements",
    quoteReference: "DEV-001",
    quoteDate: "2026-12-14",
    quoteVatRate: 20,
    quoteTerms: "Validité contractuelle",
    notes: "SECRET-NOTE",
  });
const line = () =>
  record(
    "chiffrage",
    "line",
    {
      subject: "Équipement",
      quantity: 1.5,
      unit: "lot",
      buyPrice: 123456,
      sellPrice: 200001,
      fees: 777,
      supplier: "SECRET-FOURNISSEUR",
      supplierQuote: "SECRET-OFFRE",
    },
    "a"
  );
const command = (data: RecordData = {}, affairId: string | null = "a") =>
  record(
    "commande",
    "c",
    {
      type: "Client",
      party: "Client autorisé",
      date: "2026-12-14",
      source: "DEV-001",
      subject: "Marché client",
      amountHT: 2000,
      status: "À confirmer",
      ...data,
    },
    affairId
  );

describe("Impression privée limitée aux données client", () => {
  it("regroupe les lignes de devis et calcule HT, TVA et TTC sans coûts internes", () => {
    const a = affair(),
      l = line(),
      commission = record(
        "commission",
        "com",
        { party: "SECRET-APPORTEUR", mode: "Fixe", fixed: 666 },
        a.id
      );
    const all = [a, l, commission];
    approved(a, all);
    const out = buildClientPrintDocument("devis", a.id, all);
    expect(out.reference).toBe("DEV-001");
    expect(out.lines).toEqual([
      {
        description: "Équipement",
        quantity: 1.5,
        unit: "lot",
        unitPrice: 200001,
        totalHT: 300002,
      },
    ]);
    expect(out.totals).toEqual({
      ht: 300002,
      vatRate: 20,
      vat: 60000,
      ttc: 360002,
    });
    const text = JSON.stringify(out);
    for (const secret of [
      "SECRET",
      "123456",
      "supplier",
      "fees",
      "commission",
      "margin",
      "buyPrice",
      "_reviewDigest",
    ])
      expect(text).not.toContain(secret);
  });
  it("refuse un devis brouillon, une ligne modifiée et une référence de devis modifiée", () => {
    const a = affair(),
      l = line(),
      all = [a, l];
    expect(() => buildClientPrintDocument("devis", a.id, all)).toThrow();
    approved(a, all);
    l.data.sellPrice = 400000;
    expect(() => buildClientPrintDocument("devis", a.id, all)).toThrow();
    approved(a, all);
    a.data.quoteReference = "DEV-002";
    expect(() => buildClientPrintDocument("devis", a.id, all)).toThrow();
  });
  it("traite une facture client et un avoir avec montants signés cohérents", () => {
    const a = affair(),
      invoice = record(
        "factureClient",
        "f",
        {
          party: "Client",
          subject: "Désignation client",
          date: "2026-12-14",
          deadline: "2026-12-30",
          type: "Facture",
          amountHT: 100001,
          vatRate: 20,
          notes: "SECRET",
        },
        a.id
      );
    const all = [a, invoice];
    approved(invoice, all);
    expect(buildClientPrintDocument("facture", "f", all).totals).toEqual({
      ht: 100001,
      vatRate: 20,
      vat: 20000,
      ttc: 120001,
    });
    invoice.data.type = "Avoir";
    approved(invoice, all);
    const out = buildClientPrintDocument("facture", "f", all);
    expect(out.title).toBe("AVOIR");
    expect(out.totals).toEqual({
      ht: -100001,
      vatRate: 20,
      vat: -20000,
      ttc: -120001,
    });
    expect(JSON.stringify(out)).not.toContain("SECRET");
  });
  it("n’imprime jamais une facture fournisseur comme document client", () => {
    const a = affair(),
      invoice = record(
        "factureFournisseur",
        "f",
        { party: "Fournisseur", amountHT: 1, type: "Facture", vatRate: 0 },
        a.id
      );
    const all = [a, invoice];
    approved(invoice, all);
    expect(() => buildClientPrintDocument("facture", "f", all)).toThrow(
      "Seules les factures clients"
    );
  });
  it("imprime une commande client indépendante des articles actuels, avec montant GNF arrondi", () => {
    const a = affair(),
      c = command({ amountHT: 1234.6, status: "À confirmer" }),
      l = line();
    const all = [a, c, l];
    l.data.sellPrice = 999999;
    const out = buildClientPrintDocument("commande", c.id, all);
    expect(out).toMatchObject({
      type: "commande",
      title: "COMMANDE CLIENT",
      reference: c.reference,
      date: "2026-12-14",
      client: "Client autorisé",
      clientAddress: "Conakry",
      subject: "Marché client",
      commandReference: null,
      totals: null,
      approval: null,
      commandDetails: {
        sourceReference: "DEV-001",
        status: "À confirmer",
        amountHT: 1235,
      },
    });
    expect(out.lines).toEqual([
      {
        description: "Marché client",
        quantity: null,
        unit: "",
        unitPrice: null,
        totalHT: 1235,
      },
    ]);
    l.data.sellPrice = 1;
    expect(
      buildClientPrintDocument("commande", c.id, all).commandDetails
    ).toEqual(out.commandDetails);
  });
  it("n’invente pas l’adresse d’un autre client et accepte les statuts visibles", () => {
    const a = affair(),
      c = command({ party: "Autre client" });
    for (const status of ["À confirmer"]) {
      c.data.status = status;
      const out = buildClientPrintDocument("commande", c.id, [a, c]);
      expect(out.client).toBe("Autre client");
      expect(out.clientAddress).toBe("");
      expect(out.commandDetails?.status).toBe(status);
    }
    c.data.party = null;
    const fallback = buildClientPrintDocument("commande", c.id, [a, c]);
    expect(fallback.client).toBe("Client autorisé");
    expect(fallback.clientAddress).toBe("Conakry");
  });
  it("refuse fournisseur, dates/montants invalides, archives et liens d’affaire incohérents", () => {
    const a = affair(),
      c = command();
    expect(() =>
      buildClientPrintDocument("commande", c.id, [
        a,
        { ...c, data: { ...c.data, type: "Fournisseur" } },
      ])
    ).toThrow("commandes clients");
    for (const data of [
      { date: null },
      { date: "2026-02-30" },
      { amountHT: -1 },
      { amountHT: Number.NaN },
      { amountHT: Number.POSITIVE_INFINITY },
    ] as RecordData[]) {
      expect(() =>
        buildClientPrintDocument("commande", c.id, [a, command(data)])
      ).toThrow();
    }
    c.archived = true;
    expect(() => buildClientPrintDocument("commande", c.id, [a, c])).toThrow();
    c.archived = false;
    expect(() =>
      buildClientPrintDocument("commande", c.id, [a, command({}, "other")])
    ).toThrow();
    a.archived = true;
    expect(() => buildClientPrintDocument("commande", c.id, [a, c])).toThrow();
  });
  it("n’imprime que les livraisons ou prestations client datées, sans prix ni marges", () => {
    const a = affair(),
      c = record(
        "commande",
        "c",
        { type: "Client", party: "Client", subject: "Marché", amountHT: 2000 },
        a.id
      ),
      l = record(
        "livraison",
        "l",
        {
          commandId: "c",
          flow: "Livraison client",
          subject: "Équipement",
          quantity: 2,
          unit: "pièces",
          date: "2026-12-14",
          status: "Partiel",
          receipt: "BL-001",
          notes: "SECRET",
          publicNote: "Réserve client",
        },
        a.id
      );
    const all = [a, c, l];
    const out = buildClientPrintDocument("livraison", "l", all);
    expect(out.reference).toBe("BL-001");
    expect(out.totals).toBeNull();
    expect(out.lines[0]).toMatchObject({
      quantity: 2,
      unitPrice: null,
      totalHT: null,
    });
    expect(JSON.stringify(out)).not.toContain("SECRET");
    for (const status of ["Prévu", "Annulé"]) {
      l.data.status = status;
      expect(() => buildClientPrintDocument("livraison", "l", all)).toThrow();
    }
    l.data.status = "Partiel";
    l.data.flow = "Réception fournisseur";
    expect(() => buildClientPrintDocument("livraison", "l", all)).toThrow();
    l.data.flow = "Livraison client";
    l.data.date = null;
    expect(() => buildClientPrintDocument("livraison", "l", all)).toThrow();
  });
  it("refuse les archives et les commandes appartenant à une autre affaire", () => {
    const a = affair(),
      c = record("commande", "c", { type: "Client", party: "Client" }, "autre"),
      l = record(
        "livraison",
        "l",
        {
          commandId: "c",
          flow: "Livraison client",
          subject: "Article",
          quantity: 1,
          date: "2026-12-14",
          status: "Complet",
        },
        a.id
      );
    expect(() =>
      buildClientPrintDocument("livraison", "l", [a, c, l])
    ).toThrow();
    a.archived = true;
    expect(() => buildClientPrintDocument("devis", "a", [a])).toThrow();
  });
  it("refuse la requête anonyme et celle d’Opérations pour une facture avant tout accès à la base", async () => {
    const ctx = { account: null } as TrpcContext;
    const caller = documentsRouter.createCaller(ctx);
    const input = {
      type: "facture" as const,
      id: "12345678-1234-4234-8234-123456789012",
    };
    await expect(caller.printable(input)).rejects.toMatchObject({
      code: "UNAUTHORIZED",
    });
    await expect(
      caller.printable({ type: "commande", id: input.id })
    ).rejects.toMatchObject({ code: "UNAUTHORIZED" });
    await expect(
      caller.printable({ type: "document-invalide", id: input.id } as never)
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });
    const operations = {
      ...ctx,
      account: {
        id: 2,
        name: "Opérations",
        email: "operations@example.invalid",
        role: "operations" as const,
        active: true,
        mustChangePassword: false,
      },
    };
    await expect(
      documentsRouter.createCaller(operations).printable(input)
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
  });
});
