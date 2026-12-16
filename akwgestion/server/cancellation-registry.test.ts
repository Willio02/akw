import { describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import type { AkwRecord, RecordData, RecordKind } from "../shared/akw";
import {
  cancellationEntries,
  isActiveRecord,
  isCancelledRecord,
  isCurrentDocument,
} from "../shared/cancellations";
import { computeSummary } from "../shared/calculations";

const date = new Date("2026-12-14T12:00:00.000Z");

function record(
  kind: RecordKind,
  data: RecordData,
  affairId: string | null = null,
  extra: Partial<Pick<AkwRecord, "id" | "reference" | "archived">> = {}
): AkwRecord {
  return {
    id: extra.id ?? randomUUID(),
    kind,
    reference: extra.reference ?? `REF-${kind}`,
    affairId,
    data,
    version: 1,
    archived: extra.archived ?? false,
    createdBy: 1,
    updatedBy: 1,
    createdAt: date,
    updatedAt: date,
  };
}

describe("registre partagé des annulations", () => {
  it("dérive affaire, commande et devis explicite sans inventer de devis enfant", () => {
    const affair = record(
      "affaire",
      {
        client: "Client A",
        subject: "Projet A",
        stage: "Annulé",
        _cancellationReason: "Dossier clos",
        _cancellationBy: "Principal",
        _cancellationDate: "2026-12-14T12:00:00.000Z",
      },
      null,
      { reference: "AFF-001" }
    );
    const command = record(
      "commande",
      {
        party: "Client A",
        subject: "Commande A",
        status: "Annulée",
        _cancellationReason: "Commande retirée",
        _cancellationDate: "2026-12-13T12:00:00.000Z",
      },
      affair.id,
      { reference: "CMD-001" }
    );
    const quoteLine = record("chiffrage", { subject: "Ligne A" }, affair.id, {
      archived: true,
    });
    const entries = cancellationEntries([affair, command, quoteLine]);

    expect(entries.map(entry => entry.key)).toEqual([
      `affaire:${affair.id}`,
      `commande:${command.id}`,
    ]);
    expect(entries[0]).toMatchObject({
      target: "affaire",
      reference: "AFF-001",
      affairId: affair.id,
      affairReference: "AFF-001",
      party: "Client A",
      subject: "Projet A",
      reason: "Dossier clos",
      actor: "Principal",
    });
    expect(entries.some(entry => entry.target === "devis")).toBe(false);
  });

  it("conserve les archives historiques sans inventer auteur ou motif", () => {
    const affair = record(
      "affaire",
      { client: "Client historique", subject: "Archive", stage: "Chiffrage" },
      null,
      { archived: true, reference: "AFF-LEGACY" }
    );
    const entries = cancellationEntries([affair]);
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({
      target: "affaire",
      reason: null,
      actor: null,
      date: null,
    });
  });

  it("n’ajoute le devis que sur le flag dédié et trie date puis clé", () => {
    const older = record(
      "affaire",
      {
        client: "Client 1",
        subject: "Un",
        stage: "Chiffrage",
        quoteReference: "DEV-001",
        _quoteCancelled: true,
        _quoteCancellationDate: "2026-12-10T12:00:00.000Z",
      },
      null,
      { reference: "AFF-001" }
    );
    const newer = record(
      "commande",
      {
        party: "Client 2",
        subject: "Deux",
        status: "Annulée",
        _cancellationDate: "2026-12-11T12:00:00.000Z",
      },
      older.id,
      { reference: "CMD-002" }
    );
    const entries = cancellationEntries([older, newer]);
    expect(entries.map(entry => entry.target)).toEqual(["commande", "devis"]);
    expect(entries.find(entry => entry.target === "devis")).toMatchObject({
      reference: "DEV-001",
      reason: null,
      actor: null,
    });
  });

  it("retire les états physiques, mais pas un devis annulé de l’affaire active", () => {
    const affair = record("affaire", {
      client: "Client",
      subject: "Projet",
      stage: "Chiffrage",
      _quoteCancelled: true,
    });
    const delivery = record(
      "livraison",
      { status: "Annulé", subject: "Mouvement" },
      affair.id
    );
    expect(isActiveRecord(affair)).toBe(true);
    expect(isCancelledRecord(delivery)).toBe(true);
    expect(isActiveRecord(delivery)).toBe(false);

    const line = record(
      "chiffrage",
      { quantity: 2, sellPrice: 100, buyPrice: 40, fees: 5 },
      affair.id
    );
    const command = record(
      "commande",
      { type: "Client", amountHT: 200, status: "À confirmer" },
      affair.id
    );
    expect(isCurrentDocument(affair, [affair, line, command])).toBe(true);
    expect(isCurrentDocument(line, [affair, line, command])).toBe(false);
    expect(isCurrentDocument(command, [affair, line, command])).toBe(true);
    expect(computeSummary(affair, [affair, delivery, line])).toMatchObject({
      quoteHT: 0,
      quoteCost: 0,
    });
  });
  it("retire aussi les enfants non archivés d’une ancienne affaire annulée sans modifier leur contenu", () => {
    const affair = record("affaire", {
      client: "Client",
      subject: "Historique",
      stage: "Annulé",
    });
    const line = record(
      "chiffrage",
      { description: "Article conservé", quantity: 2, sellPrice: 100 },
      affair.id
    );
    const command = record(
      "commande",
      { type: "Client", status: "À confirmer", amountHT: 200 },
      affair.id
    );
    const all = [affair, line, command];
    const before = structuredClone(all);
    expect(all.filter(row => isCurrentDocument(row, all))).toEqual([]);
    expect(all).toEqual(before);
    expect(cancellationEntries(all)).toEqual([
      expect.objectContaining({ target: "affaire", record: affair }),
    ]);
  });
  it("conserve tous les types financiers et opérationnels annulés sans dupliquer le devis", () => {
    const affair = record("affaire", {
      client: "Client",
      subject: "Projet",
      stage: "Facturé",
    });
    const kinds: RecordKind[] = [
      "factureClient",
      "factureFournisseur",
      "livraison",
      "frais",
      "paiement",
      "commission",
    ];
    const documents = kinds.map(kind =>
      record(
        kind,
        {
          subject: "Contenu conservé",
          amountHT: 100,
          amount: 50,
          cost: 20,
          fixed: 10,
          _cancellationReason: "Annulation documentée",
          _cancellationBy: "Principal",
          _cancellationDate: "2026-12-15T14:00:00Z",
        },
        affair.id,
        { archived: true }
      )
    );
    const all = [affair, ...documents];
    const before = structuredClone(all);
    const entries = cancellationEntries(all);
    expect(entries.map(item => item.target).sort()).toEqual([...kinds].sort());
    expect(
      entries.every(
        item =>
          item.reason === "Annulation documentée" && item.affairId === affair.id
      )
    ).toBe(true);
    expect(
      entries.every(item => item.record.data.subject === "Contenu conservé")
    ).toBe(true);
    expect(entries.some(item => item.target === "devis")).toBe(false);
    expect(all).toEqual(before);
    expect(computeSummary(affair, all)).toMatchObject({
      revenueHT: 0,
      costs: 0,
      commission: 0,
      received: 0,
      supplierPaid: 0,
      commissionPaid: 0,
    });
  });
  it("retrouve une livraison anciennement annulée sans inventer son motif", () => {
    const delivery = record("livraison", {
      status: "Annulé",
      subject: "Livraison historique",
    });
    expect(cancellationEntries([delivery])).toEqual([
      expect.objectContaining({
        target: "livraison",
        record: delivery,
        reason: null,
        actor: null,
        date: null,
      }),
    ]);
  });
});
