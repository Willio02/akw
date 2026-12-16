import type { AkwRecord, RecordData } from "./akw";
export type ReviewState =
  | "draft"
  | "pending"
  | "approved"
  | "rejected"
  | "cancelled";
export const REVIEW_LABELS: Record<ReviewState, string> = {
  draft: "Brouillon",
  pending: "À valider",
  approved: "Validé",
  rejected: "Refusé",
  cancelled: "Annulé",
};
export function reviewState(record: Pick<AkwRecord, "data">): ReviewState {
  if (record.data._quoteCancelled === true) return "cancelled";
  const value = record.data._reviewState;
  return ["pending", "approved", "rejected"].includes(String(value))
    ? (value as ReviewState)
    : "draft";
}
export function isReviewedDocument(record: Pick<AkwRecord, "kind">) {
  return ["affaire", "factureClient", "factureFournisseur"].includes(
    record.kind
  );
}
export function reviewMetadata(data: RecordData): RecordData {
  return Object.fromEntries(
    Object.entries(data).filter(([key]) => key.startsWith("_review"))
  );
}
export const QUOTE_FIELDS = [
  "client",
  "clientId",
  "clientAddress",
  "subject",
  "quoteReference",
  "quoteDate",
  "quoteValidity",
  "quoteVatRate",
  "quoteTerms",
] as const;
export type PrintType = "devis" | "facture" | "livraison" | "commande";
export type ClientPrintDocument = {
  type: PrintType;
  title: string;
  company: string;
  reference: string;
  date: string;
  version: number;
  affairReference: string;
  client: string;
  clientAddress: string;
  subject: string;
  commandReference: string | null;
  commandDetails?: {
    sourceReference: string;
    status: string;
    amountHT: number;
  };
  validity: string | null;
  deadline: string | null;
  terms: string | null;
  publicNote: string | null;
  lines: {
    description: string;
    quantity: number | null;
    unit: string;
    unitPrice: number | null;
    totalHT: number | null;
  }[];
  totals: { ht: number; vatRate: number; vat: number; ttc: number } | null;
  approval: { name: string; date: string } | null;
};
