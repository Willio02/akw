import type { AkwRecord, RecordKind } from "./akw";

export const CANCELLATION_TARGETS = [
  "commande",
  "devis",
  "affaire",
  "factureClient",
  "factureFournisseur",
  "livraison",
  "frais",
  "paiement",
  "commission",
] as const;
export type CancellationTarget = (typeof CANCELLATION_TARGETS)[number];

export const CANCELLATION_LABELS: Record<CancellationTarget, string> = {
  affaire: "affaire",
  devis: "devis",
  commande: "commande",
  factureClient: "facture client",
  factureFournisseur: "facture fournisseur",
  livraison: "livraison",
  frais: "frais",
  paiement: "paiement",
  commission: "commission",
};
export function cancellationTargetForKind(
  kind: RecordKind
): CancellationTarget | null {
  return (CANCELLATION_TARGETS as readonly string[]).includes(kind)
    ? (kind as CancellationTarget)
    : null;
}
export type CancellationLinkedDocument = {
  id: string;
  version: number;
  target: CancellationTarget;
  reference: string;
};

export type CancellationCheck = {
  id: string;
  version: number;
  target: CancellationTarget;
  reference: string;
  allowed: boolean;
  blockers: string[];
  warnings: string[];
  linkedDocuments: CancellationLinkedDocument[];
};

export type CancellationEntry = {
  key: string;
  target: CancellationTarget;
  reference: string;
  record: AkwRecord;
  affairId: string | null;
  affairReference: string | null;
  party: string;
  subject: string;
  reason: string | null;
  actor: string | null;
  date: string | null;
};

const text = (value: unknown) =>
  typeof value === "string" && value.trim() ? value : "";

const metadata = (
  record: AkwRecord,
  prefix: "_cancellation" | "_quoteCancellation"
) => ({
  reason: text(record.data[`${prefix}Reason`]) || null,
  actor: text(record.data[`${prefix}By`]) || null,
  date: text(record.data[`${prefix}Date`]) || null,
});

/** Returns true only for the physical cancellation states of cancellable records. */
export const isCancelledRecord = (record: AkwRecord) => {
  if (text(record.data._cancellationReason)) return true;
  if (record.kind === "affaire") return record.data.stage === "Annulé";
  if (record.kind === "commande") return record.data.status === "Annulée";
  if (record.kind === "livraison") return record.data.status === "Annulé";
  return false;
};

export const isActiveRecord = (record: AkwRecord) =>
  !record.archived && !isCancelledRecord(record);

export const isQuoteCancelled = (record: Pick<AkwRecord, "data">) =>
  record.data._quoteCancelled === true;

/** Active screens exclude cancelled pieces and the lines of a cancelled quote. */
export function isCurrentDocument(
  record: AkwRecord,
  all: AkwRecord[]
): boolean {
  if (!isActiveRecord(record)) return false;
  if (!record.affairId) return true;
  const affair = all.find(
    item => item.kind === "affaire" && item.id === record.affairId
  );
  if (affair && !isActiveRecord(affair)) return false;
  return !(record.kind === "chiffrage" && affair && isQuoteCancelled(affair));
}

export const cancellationReference = (
  record: AkwRecord,
  target: CancellationTarget
) =>
  target === "devis"
    ? String(record.data.quoteReference || record.reference)
    : record.reference;

function linkedAffair(record: AkwRecord, all: AkwRecord[]) {
  return record.kind === "affaire"
    ? record
    : all.find(r => r.kind === "affaire" && r.id === record.affairId);
}

function entry(
  record: AkwRecord,
  target: CancellationTarget,
  all: AkwRecord[],
  metadataValue: ReturnType<typeof metadata>
): CancellationEntry {
  const affair = linkedAffair(record, all);
  const party =
    text(record.data.party) ||
    text(record.data.client) ||
    text(record.data.supplier);
  const subject = text(record.data.subject);
  return {
    key: `${target}:${record.id}`,
    target,
    reference: cancellationReference(record, target),
    record,
    affairId: affair?.id ?? record.affairId,
    affairReference: affair?.reference ?? null,
    party,
    subject,
    reason: metadataValue.reason,
    actor: metadataValue.actor,
    date: metadataValue.date,
  };
}

/**
 * Derives the read-only cancellation register from records without mutating or
 * inventing records. Quote cancellation exists only when its explicit flag is set.
 */
export function cancellationEntries(all: AkwRecord[]): CancellationEntry[] {
  const entries: CancellationEntry[] = [];
  for (const record of all) {
    const target = cancellationTargetForKind(record.kind);
    if (target && !isActiveRecord(record))
      entries.push(
        entry(record, target, all, metadata(record, "_cancellation"))
      );

    if (record.kind === "affaire" && isQuoteCancelled(record))
      entries.push(
        entry(record, "devis", all, metadata(record, "_quoteCancellation"))
      );
  }
  return entries.sort((a, b) => {
    if (a.date === null && b.date !== null) return 1;
    if (a.date !== null && b.date === null) return -1;
    if (a.date !== null && b.date !== null && a.date !== b.date)
      return b.date.localeCompare(a.date);
    return a.key.localeCompare(b.key);
  });
}
