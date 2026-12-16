import { describe, expect, it } from "vitest";
import {
  formatDocumentReference,
  managedReferenceSeries,
  referenceYear,
} from "../shared/numbering";

describe("Références documentaires AKW", () => {
  it("emploie des séries partagées par type et jamais un compteur client", () => {
    expect(managedReferenceSeries("commande")).toBe("CMD");
    expect(managedReferenceSeries("factureClient")).toBe("FAC");
    expect(managedReferenceSeries("factureFournisseur")).toBe("FAC");
    expect(managedReferenceSeries("livraison")).toBe("BDL");
    expect(managedReferenceSeries("affaire")).toBe("AFF");
    expect(managedReferenceSeries("frais")).toBe("FRA");
    expect(managedReferenceSeries("paiement")).toBe("PAI");
    expect(managedReferenceSeries("commission")).toBe("COM");
    expect(managedReferenceSeries("chiffrage")).toBeUndefined();
    expect(managedReferenceSeries("cotation")).toBeUndefined();
  });
  it("préserve quatre chiffres minimum sans tronquer après 9999", () => {
    expect(formatDocumentReference("CMD", 2026, 1)).toBe("CMD-AKW-2026-0001");
    expect(formatDocumentReference("COM", 2026, 10000)).toBe(
      "COM-AKW-2026-10000"
    );
    expect(formatDocumentReference("DEV", 2026, 10000)).toBe(
      "DEV-AKW-2026-10000"
    );
    expect(referenceYear("2027-01-01")).toBe(2027);
    expect(referenceYear()).toBe(new Date().getUTCFullYear());
  });
});
