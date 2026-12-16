import type { RecordKind } from "./akw";

export const DOCUMENT_SERIES = [
  "AFF",
  "DEV",
  "CMD",
  "FAC",
  "BDL",
  "FRA",
  "PAI",
  "COM",
] as const;
export type DocumentSeries = (typeof DOCUMENT_SERIES)[number];
export function managedReferenceSeries(
  kind: RecordKind
): DocumentSeries | undefined {
  return (
    {
      affaire: "AFF",
      commande: "CMD",
      factureClient: "FAC",
      factureFournisseur: "FAC",
      livraison: "BDL",
      frais: "FRA",
      paiement: "PAI",
      commission: "COM",
    } as Partial<Record<RecordKind, DocumentSeries>>
  )[kind];
}
export const isManagedReference = (kind: RecordKind) =>
  Boolean(managedReferenceSeries(kind));
export function referenceYear(date?: string): number {
  return date &&
    /^\d{4}-\d{2}-\d{2}$/.test(date) &&
    Number.isFinite(Date.parse(date))
    ? Number(date.slice(0, 4))
    : new Date().getUTCFullYear();
}
export function formatDocumentReference(
  series: DocumentSeries,
  year: number,
  value: number
): string {
  return `${series}-AKW-${year}-${String(value).padStart(4, "0")}`;
}
