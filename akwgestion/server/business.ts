import { randomUUID } from "node:crypto";
import { quoteCommandLines } from "../shared/commandLines";
import { and, asc, desc, eq, inArray, sql } from "drizzle-orm";
import { TRPCError } from "@trpc/server";
import { z } from "zod";
import { getDb } from "./db";
import { router, publicProcedure } from "./_core/trpc";
import { requireAccount } from "./accounts";
import { akwRecords, akwAudit } from "../drizzle/akwSchema";
import { akwClients, akwSuppliers } from "../drizzle/partySchema";
import { akwArticles } from "../drizzle/catalogSchema";
import { MAX_QUOTE_LINES_PER_ADD } from "../shared/quoteLines";
import {
  enqueueReviewNotification,
  attemptReviewNotification,
  reviewNotificationId,
} from "./reviewNotifications";
import {
  ACTIVITIES,
  FINANCE_KINDS,
  KIND_LABELS,
  OPERATIONS_KINDS,
  canReadFinance,
  type AccountView,
  type AkwRecord,
  type RecordData,
  type RecordKind,
  type AffairSummary,
  type DashboardResult,
  type AuditView,
} from "../shared/akw";
import {
  commissionAmount,
  computeMetrics,
  computeSummary,
  documentValues,
  number,
  paidFor,
  str,
} from "../shared/calculations";
import { validateRecordData } from "./recordValidation";
import { validateReferenceLinks } from "./referenceLinks";
import {
  assertConfirmed,
  currentReviewState,
  resetReview,
  reviewDigest,
  sameQuoteFields,
  stripReview,
} from "./reviews";
import { allocateReference } from "./numbering";
import {
  isManagedReference,
  managedReferenceSeries,
  type DocumentSeries,
} from "../shared/numbering";
import {
  CANCELLATION_TARGETS,
  cancellationReference,
  cancellationEntries,
  cancellationTargetForKind,
  isActiveRecord,
  isCancelledRecord,
  isCurrentDocument,
  type CancellationCheck,
  type CancellationLinkedDocument,
  type CancellationTarget,
} from "../shared/cancellations";

type Db = NonNullable<Awaited<ReturnType<typeof getDb>>>;
type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];
type Executor = Db | Tx;
const kinds = Object.keys(KIND_LABELS) as [RecordKind, ...RecordKind[]];
const kindSchema = z.enum(kinds);
const listInput = z
  .object({
    kind: kindSchema.optional(),
    affairId: z.string().uuid().optional(),
    archived: z.boolean().optional(),
  })
  .optional();
const dataSchema = z.record(
  z.string(),
  z.union([z.string(), z.number(), z.boolean(), z.null()])
);
const area = (kind: RecordKind) =>
  FINANCE_KINDS.includes(kind) ? "finance" : "operations";
function fail(
  code: "BAD_REQUEST" | "NOT_FOUND" | "CONFLICT" | "FORBIDDEN",
  message: string
): never {
  throw new TRPCError({ code, message });
}
async function database() {
  const db = await getDb();
  if (!db)
    throw new TRPCError({
      code: "INTERNAL_SERVER_ERROR",
      message: "La base de données est indisponible.",
    });
  return db;
}
async function records(db: Executor) {
  return (await db
    .select()
    .from(akwRecords)
    .orderBy(asc(akwRecords.createdAt))) as AkwRecord[];
}
async function one(db: Executor, id: string) {
  return (
    await db.select().from(akwRecords).where(eq(akwRecords.id, id)).limit(1)
  )[0] as AkwRecord | undefined;
}
async function oneForUpdate(tx: Tx, id: string) {
  return (
    await tx
      .select()
      .from(akwRecords)
      .where(eq(akwRecords.id, id))
      .limit(1)
      .for("update")
  )[0] as AkwRecord | undefined;
}
function visible(account: AccountView, rs: AkwRecord[]) {
  return rs.filter(
    r => canReadFinance(account) || OPERATIONS_KINDS.includes(r.kind)
  );
}
function authorizeKind(
  account: AccountView | null,
  kind: RecordKind,
  write = false
) {
  return requireAccount(account, area(kind), write);
}
function cleanSummary(
  summary: AffairSummary,
  account: AccountView
): AffairSummary {
  if (canReadFinance(account)) return summary;
  return {
    ...summary,
    revenueHT: null,
    costs: null,
    commission: null,
    marginBefore: null,
    marginAfter: null,
    marginRate: null,
    billedClientTTC: null,
    received: null,
    clientBalance: null,
    supplierTTC: null,
    supplierPaid: null,
    supplierBalance: null,
    feeBalance: null,
    commissionApproved: null,
    commissionPaid: null,
    commissionBalance: null,
    cashFlow: null,
    alerts: summary.alerts.filter(
      m =>
        !m.toLowerCase().includes("commission") &&
        !m.toLowerCase().includes("facture") &&
        !m.toLowerCase().includes("marge") &&
        !m.toLowerCase().includes("soldes")
    ),
  };
}
function ensureVersion(record: AkwRecord, expected: number | undefined) {
  if (expected === undefined || record.version !== expected)
    fail(
      "CONFLICT",
      "Ce document a été modifié par un autre utilisateur. Rechargez-le avant de réessayer."
    );
}
function reviewAction(
  kind: RecordKind,
  action: "submit" | "approve" | "reject"
) {
  const label =
    kind === "affaire"
      ? "devis"
      : kind === "factureClient"
        ? "facture client"
        : "facture fournisseur";
  if (action === "submit") return `Soumission ${label}`;
  return `${action === "approve" ? "Décision approuvée" : "Décision refusée"} ${label}`;
}
function activePaymentsFor(id: string, all: AkwRecord[]) {
  return all.some(
    r => isActiveRecord(r) && r.kind === "paiement" && r.data.documentId === id
  );
}
function assertInvoiceData(record: AkwRecord) {
  const data = validateRecordData(record.kind, stripReview(record.data));
  if (record.kind === "factureClient" && !data.subject)
    fail(
      "BAD_REQUEST",
      "La désignation de la facture client est obligatoire avant soumission."
    );
}
function assertQuoteData(record: AkwRecord, all: AkwRecord[]) {
  const d = record.data;
  if (typeof d.quoteReference !== "string" || !d.quoteReference.trim())
    fail(
      "BAD_REQUEST",
      "La référence client du devis est obligatoire avant soumission."
    );
  if (
    typeof d.quoteDate !== "string" ||
    !/^\d{4}-\d{2}-\d{2}$/.test(d.quoteDate) ||
    Number.isNaN(Date.parse(d.quoteDate)) ||
    new Date(d.quoteDate).toISOString().slice(0, 10) !== d.quoteDate
  )
    fail("BAD_REQUEST", "La date du devis est obligatoire avant soumission.");
  if (
    typeof d.quoteVatRate !== "number" ||
    !Number.isFinite(d.quoteVatRate) ||
    d.quoteVatRate < 0 ||
    d.quoteVatRate > 100
  )
    fail(
      "BAD_REQUEST",
      "Choisissez TVA Oui (18 %) ou Non (0 %) avant de soumettre le devis ; le taux doit être compris entre 0 et 100."
    );
  const lines = all.filter(
    r => !r.archived && r.kind === "chiffrage" && r.affairId === record.id
  );
  if (!lines.length)
    fail(
      "BAD_REQUEST",
      "Le devis doit comporter au moins une ligne de chiffrage active."
    );
  for (const line of lines)
    validateRecordData("chiffrage", stripReview(line.data));
}
async function audit(
  tx: Executor,
  account: AccountView,
  action: string,
  record: AkwRecord,
  before: RecordData | null
) {
  await tx.insert(akwAudit).values({
    actorId: account.id,
    actorName: account.name.slice(0, 150),
    action,
    kind: record.kind,
    reference: record.reference,
    recordId: record.id,
    affairId: record.kind === "affaire" ? record.id : record.affairId,
    beforeData: before,
    afterData: record.data,
  });
}
async function readAudit(
  db: Executor,
  account: AccountView,
  affairId?: string
): Promise<AuditView[]> {
  const where = [];
  if (affairId) where.push(eq(akwAudit.affairId, affairId));
  if (!canReadFinance(account))
    where.push(inArray(akwAudit.kind, OPERATIONS_KINDS));
  return await db
    .select({
      id: akwAudit.id,
      actorName: akwAudit.actorName,
      action: akwAudit.action,
      kind: akwAudit.kind,
      reference: akwAudit.reference,
      affairId: akwAudit.affairId,
      createdAt: akwAudit.createdAt,
      reason: sql<string | null>`coalesce(
        json_unquote(json_extract(${akwAudit.afterData}, '$._cancellationReason')),
        json_unquote(json_extract(${akwAudit.afterData}, '$._quoteCancellationReason'))
      )`,
    })
    .from(akwAudit)
    .where(where.length ? and(...where) : undefined)
    .orderBy(desc(akwAudit.createdAt))
    .limit(500);
}
async function lockAffair(tx: Tx, affairId: string) {
  const row = (
    await tx
      .select()
      .from(akwRecords)
      .where(eq(akwRecords.id, affairId))
      .limit(1)
      .for("update")
  )[0];
  if (!row || row.kind !== "affaire" || !isActiveRecord(row as AkwRecord))
    fail("BAD_REQUEST", "L’affaire sélectionnée est inexistante ou archivée.");
  return row as AkwRecord;
}
function cancellationMetadata(
  reason: string,
  account: AccountView,
  date: string
): RecordData {
  return {
    _cancellationReason: reason,
    _cancellationBy: account.name,
    _cancellationDate: date,
    _cancellationActorId: account.id,
  };
}
function quoteCancellationMetadata(
  reason: string,
  account: AccountView,
  date: string
): RecordData {
  return {
    _quoteCancelled: true,
    _quoteCancellationReason: reason,
    _quoteCancellationBy: account.name,
    _quoteCancellationDate: date,
    _quoteCancellationActorId: account.id,
  };
}
function assertQuoteActive(affair: AkwRecord) {
  if (affair.data._quoteCancelled === true)
    fail(
      "CONFLICT",
      "Le devis est annulé : aucune modification de chiffrage ou nouvelle ligne n’est autorisée."
    );
}
function activeAffairFor(record: AkwRecord, all: AkwRecord[]) {
  return record.kind === "affaire"
    ? isActiveRecord(record)
      ? record
      : undefined
    : all.find(
        r =>
          r.id === record.affairId && r.kind === "affaire" && isActiveRecord(r)
      );
}

function cancellationTargetMatches(
  record: AkwRecord,
  target: CancellationTarget
) {
  return target === "devis"
    ? record.kind === "affaire"
    : cancellationTargetForKind(record.kind) === target;
}

function linkedCancellationDocuments(
  record: AkwRecord,
  all: AkwRecord[]
): CancellationLinkedDocument[] {
  const active = all.filter(isActiveRecord);
  const linked: AkwRecord[] = [];
  if (record.kind === "commande") {
    const children = active.filter(
      child =>
        child.id !== record.id &&
        child.affairId === record.affairId &&
        (child.kind === "livraison" ||
          child.kind === "factureClient" ||
          child.kind === "factureFournisseur") &&
        child.data.commandId === record.id
    );
    linked.push(...children);
    for (const child of children)
      linked.push(
        ...active.filter(
          payment =>
            payment.kind === "paiement" &&
            payment.affairId === record.affairId &&
            payment.data.documentId === child.id
        )
      );
  } else if (
    record.kind === "factureClient" ||
    record.kind === "factureFournisseur" ||
    record.kind === "frais" ||
    record.kind === "commission"
  ) {
    linked.push(
      ...active.filter(
        payment =>
          payment.kind === "paiement" &&
          payment.affairId === record.affairId &&
          payment.data.documentId === record.id
      )
    );
  }
  return linked
    .map(child => {
      const target = cancellationTargetForKind(child.kind);
      return target
        ? {
            id: child.id,
            version: child.version,
            target,
            reference: cancellationReference(child, target),
          }
        : null;
    })
    .filter((item): item is CancellationLinkedDocument => item !== null)
    .sort((a, b) => a.id.localeCompare(b.id));
}

function hasCrossAffairLinks(record: AkwRecord, all: AkwRecord[]) {
  return all.some(
    candidate =>
      isActiveRecord(candidate) &&
      candidate.id !== record.id &&
      ((record.kind === "commande" &&
        (candidate.kind === "livraison" ||
          candidate.kind === "factureClient" ||
          candidate.kind === "factureFournisseur") &&
        candidate.data.commandId === record.id) ||
        ((record.kind === "factureClient" ||
          record.kind === "factureFournisseur" ||
          record.kind === "frais" ||
          record.kind === "commission") &&
          candidate.kind === "paiement" &&
          candidate.data.documentId === record.id)) &&
      candidate.affairId !== record.affairId
  );
}

function validatePaymentBalance(
  payment: AkwRecord,
  all: AkwRecord[],
  excluding = payment.id
) {
  const document = all.find(
    candidate =>
      isActiveRecord(candidate) && candidate.id === payment.data.documentId
  );
  if (!document) return;
  const remaining = paidFor(document.id, all, excluding);
  let due = 0;
  if (
    document.kind === "factureClient" ||
    document.kind === "factureFournisseur"
  )
    due = documentValues(document).ttc;
  else if (document.kind === "frais") due = number(document.data, "amountDue");
  else if (document.kind === "commission")
    due = number(document.data, "approved");
  if (due >= 0 && (remaining < 0 || remaining > due))
    fail(
      "CONFLICT",
      "L’annulation du paiement rendrait le solde actif incohérent : annulez ou corrigez les règlements correspondants."
    );
  if (due < 0 && (remaining > 0 || remaining < due))
    fail(
      "CONFLICT",
      "L’annulation du paiement rendrait le solde de l’avoir incohérent : annulez ou corrigez les règlements correspondants."
    );
}

function cancellationState(
  record: AkwRecord,
  target: CancellationTarget,
  all: AkwRecord[],
  expectedVersion?: number,
  includeLinked = false
): CancellationCheck {
  const blockers: string[] = [];
  const warnings: string[] = [];
  const affair = activeAffairFor(record, all);
  const linkedDocuments = linkedCancellationDocuments(record, all);
  if (expectedVersion !== undefined && record.version !== expectedVersion)
    blockers.push("Le document a changé : rechargez-le avant de confirmer.");
  if (record.archived) blockers.push("Le document est déjà archivé.");
  if (!cancellationTargetMatches(record, target))
    blockers.push("La cible ne correspond pas au type de la pièce.");
  if (isCancelledRecord(record)) blockers.push("La pièce est déjà annulée.");
  if (
    hasCrossAffairLinks(record, all) ||
    linkedDocuments.some(document => {
      const child = all.find(candidate => candidate.id === document.id);
      return child ? hasCrossAffairLinks(child, all) : true;
    })
  )
    blockers.push("Une pièce liée n’appartient pas à la même affaire.");
  if (target === "commande" && record.kind === "commande") {
    if (!affair)
      blockers.push("La commande n’appartient pas à une affaire active.");
  } else if (target === "devis" && record.kind === "affaire") {
    if (record.kind === "affaire" && record.data._quoteCancelled === true)
      blockers.push("Le devis est déjà annulé.");
    if (!affair || affair.id !== record.id)
      blockers.push("Le devis doit appartenir à une affaire active.");
    if (
      all.some(
        r =>
          isActiveRecord(r) &&
          r.kind === "commande" &&
          r.affairId === record.id &&
          r.data.type === "Client"
      )
    )
      warnings.push("Une commande existante sera conservée.");
  } else if (target === "affaire" && record.kind === "affaire") {
    if (!affair || affair.id !== record.id)
      blockers.push("L’affaire doit être active.");
    if (
      all.some(
        r =>
          isActiveRecord(r) &&
          r.affairId === record.id &&
          !["chiffrage", "cotation"].includes(r.kind)
      )
    )
      blockers.push(
        "Des documents actifs liés empêchent l’annulation de l’affaire."
      );
  } else if (
    [
      "factureClient",
      "factureFournisseur",
      "livraison",
      "frais",
      "paiement",
      "commission",
    ].includes(target)
  ) {
    if (!affair)
      blockers.push("La pièce n’appartient pas à une affaire active.");
    if (record.kind === "paiement") {
      try {
        validatePaymentBalance(record, all);
      } catch (error) {
        blockers.push(
          error instanceof Error
            ? error.message
            : "Le solde restant serait incohérent."
        );
      }
    }
    if (
      target !== "paiement" &&
      (target === "factureClient" ||
        target === "factureFournisseur" ||
        target === "frais" ||
        target === "commission") &&
      linkedDocuments.length
    )
      warnings.push(
        "L’annulation retire seulement la pièce des calculs actifs ; aucun remboursement ni virement réel ne sera effectué."
      );
  }
  if (linkedDocuments.length) {
    if (!includeLinked)
      blockers.push(
        "Des pièces liées sont actives : annulez-les séparément ou sélectionnez explicitement « Annuler également les pièces liées »."
      );
    if (includeLinked)
      warnings.push(
        "Les pièces liées seront annulées atomiquement avec la même raison et une trace distincte par pièce."
      );
  }
  if (
    [
      "factureClient",
      "factureFournisseur",
      "livraison",
      "frais",
      "paiement",
      "commission",
    ].includes(target)
  )
    warnings.push(
      "L’annulation retire seulement la gestion active ; aucun remboursement ni virement bancaire réel n’est effectué."
    );
  if (["factureClient", "factureFournisseur", "frais"].includes(target))
    warnings.push(
      "Les bases de marge et de commission seront recalculées ; les accords et les montants déjà validés restent conservés et doivent être vérifiés."
    );
  return {
    id: record.id,
    version: record.version,
    target,
    reference: cancellationReference(record, target),
    allowed: blockers.length === 0,
    blockers,
    warnings,
    linkedDocuments,
  };
}
function hasDependents(record: AkwRecord, all: AkwRecord[]) {
  return all.some(
    r =>
      !r.archived &&
      r.id !== record.id &&
      (r.affairId === record.id ||
        r.data.commandId === record.id ||
        r.data.documentId === record.id)
  );
}
function checkLinks(record: AkwRecord, all: AkwRecord[]) {
  const d = record.data,
    active = all.filter(r => isActiveRecord(r) && r.id !== record.id);
  const affair = active.find(
    r => r.id === record.affairId && r.kind === "affaire"
  );
  if (record.kind !== "affaire" && !affair)
    fail(
      "BAD_REQUEST",
      "Chaque document doit appartenir à une affaire active."
    );
  if (d.commandId) {
    const command = active.find(
      r => r.id === d.commandId && r.kind === "commande"
    );
    if (!command || command.affairId !== record.affairId)
      fail("BAD_REQUEST", "La commande doit appartenir à la même affaire.");
    const expected =
      record.kind === "factureFournisseur" ||
      (record.kind === "livraison" && d.flow === "Réception fournisseur")
        ? "Fournisseur"
        : "Client";
    if (command.data.type !== expected)
      fail("BAD_REQUEST", "Le type de commande ne correspond pas au document.");
  }
  if (record.kind === "commission") {
    if (
      active.some(
        r => r.kind === "commission" && r.affairId === record.affairId
      )
    )
      fail(
        "CONFLICT",
        "Une seule commission est prévue par affaire dans cette version."
      );
    if (!affair?.data.introducer)
      fail(
        "BAD_REQUEST",
        "Déclarez d’abord l’apporteur dans la fiche de l’affaire."
      );
  }
  if (
    record.kind === "frais" &&
    active.some(
      r =>
        r.kind === "factureFournisseur" &&
        r.affairId === record.affairId &&
        r.reference === d.source
    )
  )
    fail(
      "BAD_REQUEST",
      "Ce justificatif est déjà enregistré comme facture fournisseur."
    );
  if (record.kind === "paiement") {
    const document = active.find(r => r.id === d.documentId);
    const expected = {
      Client: "factureClient",
      Fournisseur: "factureFournisseur",
      Frais: "frais",
      Commission: "commission",
    }[str(d, "nature")];
    if (
      !document ||
      document.affairId !== record.affairId ||
      document.kind !== expected
    )
      fail(
        "BAD_REQUEST",
        "La nature, le document et l’affaire du paiement ne correspondent pas."
      );
    if (
      document.kind === "factureClient" ||
      document.kind === "factureFournisseur"
    )
      assertConfirmed(document, all);
    const net = paidFor(document.id, active) + number(d, "amount");
    let due = 0;
    if (
      document.kind === "factureClient" ||
      document.kind === "factureFournisseur"
    )
      due = documentValues(document).ttc;
    if (document.kind === "frais") due = number(document.data, "amountDue");
    if (document.kind === "commission") due = number(document.data, "approved");
    if (due >= 0 && (net < 0 || net > due))
      fail(
        "BAD_REQUEST",
        document.kind === "commission"
          ? "Ce règlement dépasse la commission validée ou annule un montant non payé."
          : "Les paiements affectés dépassent le montant dû ou remboursent plus que le montant reçu."
      );
    if (due < 0 && (net > 0 || net < due))
      fail(
        "BAD_REQUEST",
        "Le remboursement doit être négatif et ne pas dépasser le montant de l’avoir."
      );
  }
}
function checkDependentChanges(
  record: AkwRecord,
  all: AkwRecord[],
  old: AkwRecord | undefined
) {
  if (!old) return;
  if (
    record.kind === "commande" &&
    record.data.type !== old.data.type &&
    hasDependents(old, all)
  )
    fail(
      "CONFLICT",
      "Une commande liée à des documents ne peut pas changer de type."
    );
  if (
    record.kind === "affaire" &&
    !record.data.introducer &&
    all.some(
      r =>
        isActiveRecord(r) && r.kind === "commission" && r.affairId === record.id
    )
  )
    fail(
      "CONFLICT",
      "Une commission existe : ne retirez pas la déclaration d’apporteur."
    );
  if (
    record.kind === "commission" &&
    (number(old.data, "approved") > 0 || paidFor(old.id, all) !== 0)
  ) {
    const keys = ["party", "mode", "rate", "fixed", "agreement", "condition"];
    if (keys.some(k => old.data[k] !== record.data[k]))
      fail(
        "CONFLICT",
        "Une commission validée ou payée ne peut pas changer d’accord. Corrigez sa validation avant de modifier le contrat."
      );
  }
  if (
    ["factureClient", "factureFournisseur", "frais"].includes(record.kind) &&
    paidFor(record.id, all) !== 0
  ) {
    const paid = paidFor(record.id, all),
      due =
        record.kind === "frais"
          ? number(record.data, "amountDue")
          : documentValues(record).ttc;
    if (
      (due >= 0 && (paid < 0 || paid > due)) ||
      (due < 0 && (paid > 0 || paid < due))
    )
      fail(
        "CONFLICT",
        "Cette modification rendrait les règlements existants supérieurs au montant dû."
      );
  }
}

const quoteOriginKeys = [
  "_quoteOriginAffairId",
  "_quoteOriginReference",
  "_quoteOriginVersion",
  "_quoteOriginDigest",
  "_quoteOriginHT",
] as const;

function quoteOriginData(data: RecordData): RecordData {
  return Object.fromEntries(
    quoteOriginKeys
      .filter(key => data[key] !== undefined)
      .map(key => [key, data[key]])
  );
}

function existingQuoteCommand(all: AkwRecord[], affairId: string) {
  const commands = all.filter(
    record => record.kind === "commande" && record.affairId === affairId
  );
  return (
    commands.find(record => record.data._quoteOriginAffairId === affairId) ??
    commands.find(record => record.data.type === "Client")
  );
}

async function automaticQuoteCommand(
  tx: Tx,
  account: AccountView,
  affair: AkwRecord,
  all: AkwRecord[],
  decidedDate: string,
  decidedVersion: number,
  submittedDigest: string
) {
  const existing = existingQuoteCommand(all, affair.id);
  if (existing)
    return {
      record: existing,
      created: false,
    };

  const id = randomUUID();
  const amountHT = computeSummary(affair, all).quoteHT;
  const source = str(affair.data, "quoteReference");
  const subject =
    str(affair.data, "subject") ||
    str(affair.data, "clientRequest") ||
    source ||
    affair.reference;
  const standardData = validateRecordData("commande", {
    date: decidedDate.slice(0, 10),
    type: "Client",
    party: str(affair.data, "client"),
    source: source || null,
    subject,
    amountHT,
    commandLines: quoteCommandLines(affair.id, all),
    status: "À confirmer",
    // Do not resolve the directory again: party is the quote's text snapshot.
    clientId: null,
  });
  const reference = await allocateReference(
    tx,
    "CMD",
    decidedDate.slice(0, 10)
  );
  const timestamp = new Date(decidedDate);
  const command: AkwRecord = {
    id,
    kind: "commande",
    affairId: affair.id,
    reference,
    data: {
      ...standardData,
      _quoteOriginAffairId: affair.id,
      _quoteOriginReference: affair.reference,
      _quoteOriginVersion: decidedVersion,
      _quoteOriginDigest: submittedDigest,
      _quoteOriginHT: amountHT,
    },
    version: 1,
    archived: false,
    createdBy: account.id,
    updatedBy: account.id,
    createdAt: timestamp,
    updatedAt: timestamp,
  };
  checkLinks(command, [...all, command]);
  checkDependentChanges(command, [...all, command], undefined);
  return { record: command, created: true };
}

export const businessRouter = router({
  list: publicProcedure.input(listInput).query(async ({ ctx, input }) => {
    const account = requireAccount(ctx.account, "all", false);
    if (input?.kind) authorizeKind(account, input.kind);
    const all = visible(account, await records(await database()));
    const archived = input?.archived ?? false;
    return all
      .filter(
        r =>
          (archived ? !isActiveRecord(r) : isCurrentDocument(r, all)) &&
          (!input?.kind || r.kind === input.kind) &&
          (!input?.affairId ||
            r.affairId === input.affairId ||
            r.id === input.affairId)
      )
      .reverse();
  }),
  cancellations: publicProcedure.query(async ({ ctx }) => {
    const account = requireAccount(ctx.account, "all", false);
    const all = await records(await database());
    return cancellationEntries(visible(account, all));
  }),
  metrics: publicProcedure.input(listInput).query(async ({ ctx, input }) => {
    const account = requireAccount(ctx.account, "all", false);
    if (input?.kind) authorizeKind(account, input.kind);
    const all = await records(await database());
    const selected = visible(account, all).filter(
      r =>
        isCurrentDocument(r, all) &&
        (!input?.kind || r.kind === input.kind) &&
        (!input?.affairId || r.affairId === input.affairId)
    );
    return computeMetrics(selected, all);
  }),
  dashboard: publicProcedure.query(
    async ({ ctx }): Promise<DashboardResult> => {
      const account = requireAccount(ctx.account, "all", false),
        all = await records(await database());
      const summaries = all
        .filter(r => r.kind === "affaire" && isActiveRecord(r))
        .map(a => computeSummary(a, all));
      const total = (key: keyof AffairSummary) =>
        summaries.reduce(
          (v, s) => v + (typeof s[key] === "number" ? (s[key] as number) : 0),
          0
        );
      const finance = canReadFinance(account);
      const nullable = (n: number) => (finance ? n : null);
      const affairs = summaries.map(s => cleanSummary(s, account));
      return {
        affairs,
        totals: {
          count: affairs.length,
          open: affairs.filter(
            s => !["Clôturé", "Perdu", "Annulé"].includes(s.stage)
          ).length,
          quoteHT: total("quoteHT"),
          revenueHT: nullable(total("revenueHT")),
          costs: nullable(total("costs")),
          marginAfter: nullable(total("marginAfter")),
          clientDue: nullable(
            summaries.reduce((v, s) => v + Math.max(0, s.clientBalance ?? 0), 0)
          ),
          supplierDue: nullable(
            summaries.reduce(
              (v, s) => v + Math.max(0, s.supplierBalance ?? 0),
              0
            )
          ),
          commissionsDue: nullable(total("commissionBalance")),
          cashFlow: nullable(total("cashFlow")),
        },
        alerts: affairs.flatMap(s =>
          s.alerts.map(message => ({
            affairId: s.id,
            reference: s.reference,
            message,
          }))
        ),
        activities: ACTIVITIES.map(activity => {
          const rs = summaries.filter(s => s.activity === activity);
          return {
            activity,
            count: rs.length,
            revenueHT: nullable(rs.reduce((v, s) => v + (s.revenueHT ?? 0), 0)),
            marginAfter: nullable(
              rs.reduce((v, s) => v + (s.marginAfter ?? 0), 0)
            ),
          };
        }),
      };
    }
  ),
  detail: publicProcedure
    .input(
      z.object({
        id: z.string().uuid(),
        view: z.enum(["active", "cancellations"]).default("active"),
      })
    )
    .query(async ({ ctx, input }) => {
      const account = requireAccount(ctx.account, "operations", false),
        db = await database();
      const affair = await one(db, input.id);
      if (!affair || affair.kind !== "affaire")
        fail("NOT_FOUND", "Affaire introuvable.");
      if (input.view === "active" && !isActiveRecord(affair))
        fail("NOT_FOUND", "Cette affaire a été déplacée dans Annulations.");
      const all = await records(db);
      return {
        affair,
        records: visible(account, all).filter(
          r =>
            (input.view === "cancellations" || isCurrentDocument(r, all)) &&
            r.affairId === input.id
        ),
        summary: cleanSummary(computeSummary(affair, all), account),
        audit: await readAudit(db, account, input.id),
      };
    }),
  save: publicProcedure
    .input(
      z.object({
        id: z.string().uuid().optional(),
        kind: kindSchema,
        reference: z.string().trim().max(100).default(""),
        affairId: z.string().uuid().optional(),
        data: dataSchema,
        version: z.number().int().positive().optional(),
      })
    )
    .mutation(async ({ ctx, input }) => {
      const account = authorizeKind(ctx.account, input.kind, true),
        db = await database();
      const previous = input.id ? await one(db, input.id) : undefined;
      if (input.id && !previous) fail("NOT_FOUND", "Document introuvable.");
      if (previous && (previous.kind !== input.kind || previous.archived))
        fail(
          "BAD_REQUEST",
          "Le type du document ne peut pas être modifié et les archives sont non modifiables."
        );
      if (
        previous &&
        previous.kind !== "affaire" &&
        previous.affairId !== input.affairId
      )
        fail(
          "BAD_REQUEST",
          "Un document existant ne peut pas changer d’affaire."
        );
      const id = input.id ?? randomUUID();
      if (input.kind !== "affaire" && !input.affairId)
        fail("BAD_REQUEST", "Choisissez l’affaire liée.");
      if (input.kind === "affaire" && input.affairId)
        fail(
          "BAD_REQUEST",
          "Une affaire ne peut pas appartenir à une autre affaire."
        );
      return db.transaction(async tx => {
        const affairId =
          input.kind === "affaire" ? (previous ? id : null) : input.affairId!;
        const lockedAffair = affairId
          ? await lockAffair(tx, affairId)
          : undefined;
        const old = input.id
          ? input.kind === "affaire"
            ? lockedAffair
            : await oneForUpdate(tx, id)
          : undefined;
        if (old) {
          ensureVersion(old, input.version);
          if (old.archived)
            fail("CONFLICT", "Le document vient d’être archivé.");
          if (isCancelledRecord(old))
            fail(
              "CONFLICT",
              "Une pièce annulée ne peut plus être modifiée. Consultez-la depuis Annulations."
            );
          if (input.reference && input.reference !== old.reference)
            fail(
              "CONFLICT",
              "La référence d’un document existant est immuable."
            );
        }
        const newManaged = !old && isManagedReference(input.kind);
        let reference = old?.reference ?? input.reference;
        if (newManaged) {
          const series = managedReferenceSeries(input.kind) as DocumentSeries;
          const date = str(
            input.data,
            input.kind === "affaire" ? "date" : "date"
          );
          reference = await allocateReference(tx, series, date || undefined);
        } else if (!reference) {
          fail(
            "BAD_REQUEST",
            "Une référence est obligatoire pour ce document."
          );
        }
        let source: RecordData = input.data;
        if (input.kind === "affaire" && !old) {
          source = {
            ...source,
            quoteReference: await allocateReference(
              tx,
              "DEV",
              str(source, "quoteDate") || str(source, "date") || undefined
            ),
          };
        } else if (
          input.kind === "affaire" &&
          old &&
          !str(old.data, "quoteReference")
        ) {
          source = {
            ...source,
            quoteReference: await allocateReference(
              tx,
              "DEV",
              str(source, "quoteDate") || str(source, "date") || undefined
            ),
          };
        }
        if (input.kind === "livraison" && !old)
          source = { ...source, receipt: reference };
        if (
          old?.kind === "livraison" &&
          str(old.data, "receipt") &&
          str(source, "receipt") !== str(old.data, "receipt")
        )
          fail(
            "CONFLICT",
            "La référence de preuve d’une livraison existante est immuable."
          );
        if (
          old?.kind === "affaire" &&
          str(old.data, "quoteReference") &&
          str(source, "quoteReference") !== str(old.data, "quoteReference")
        )
          fail("CONFLICT", "La référence du devis existant est immuable.");
        const cleaned = validateRecordData(input.kind, source);
        if (old?.kind === "affaire" && old.data._quoteCancelled === true)
          if (!sameQuoteFields(old.data, cleaned))
            fail(
              "CONFLICT",
              "Un devis annulé ne peut plus modifier ses champs commerciaux."
            );
        if (input.kind === "chiffrage") assertQuoteActive(lockedAffair!);
        if (input.kind === "commande" && cleaned.status === "Annulée") {
          requireAccount(ctx.account, "team", true);
          fail(
            "BAD_REQUEST",
            "Utilisez l’action d’annulation du principal avec un motif."
          );
        }
        if (input.kind === "affaire" && cleaned.stage === "Annulé") {
          requireAccount(ctx.account, "team", true);
          fail(
            "BAD_REQUEST",
            "Utilisez l’action d’annulation du principal avec un motif."
          );
        }
        if (input.kind === "livraison" && cleaned.status === "Annulé") {
          requireAccount(ctx.account, "team", true);
          fail(
            "BAD_REQUEST",
            "Utilisez l’action d’annulation du principal avec un motif."
          );
        }
        if (isCancelledRecord({ kind: input.kind, data: cleaned } as AkwRecord))
          fail(
            "BAD_REQUEST",
            "Utilisez l’action d’annulation du principal avec un motif."
          );
        await validateReferenceLinks(tx, input.kind, cleaned, old?.data);
        const all = await records(tx);
        if (
          all.some(
            r =>
              r.id !== id && r.kind === input.kind && r.reference === reference
          )
        )
          fail(
            "CONFLICT",
            "Cette référence existe déjà dans ce journal, y compris dans les archives."
          );
        if (
          old &&
          (input.kind === "factureClient" ||
            input.kind === "factureFournisseur") &&
          activePaymentsFor(old.id, all)
        )
          fail(
            "CONFLICT",
            "Une facture liée à un règlement ne peut pas être réécrite, même si le montant net est nul. Utilisez une correction documentée ou un avoir."
          );
        let data: RecordData;
        if (input.kind === "commission")
          data = {
            ...cleaned,
            approved: old ? number(old.data, "approved") : 0,
            approvedDate: old?.data.approvedDate ?? null,
          };
        else if (input.kind === "affaire") {
          const quoteChangedWhileSent =
            old &&
            str(old.data, "stage") === "Devis envoyé" &&
            (old.reference !== reference ||
              !sameQuoteFields(old.data, cleaned));
          if (quoteChangedWhileSent) cleaned.stage = "Chiffrage";
          const unchangedQuote =
            old &&
            old.reference === reference &&
            sameQuoteFields(old.data, cleaned);
          const serverMetadata = old
            ? Object.fromEntries(
                Object.entries(old.data).filter(([key]) => key.startsWith("_"))
              )
            : {};
          data = unchangedQuote
            ? { ...cleaned, ...serverMetadata }
            : {
                ...resetReview(cleaned),
                ...Object.fromEntries(
                  Object.entries(serverMetadata).filter(
                    ([key]) =>
                      key.startsWith("_cancellation") ||
                      key.startsWith("_quoteCancellation") ||
                      key === "_quoteCancelled"
                  )
                ),
              };
        } else if (
          input.kind === "factureClient" ||
          input.kind === "factureFournisseur"
        )
          data = resetReview(cleaned);
        else if (input.kind === "commande" && old)
          data = { ...cleaned, ...quoteOriginData(old.data) };
        else data = cleaned;
        const now = new Date();
        const record: AkwRecord = {
          id,
          kind: input.kind,
          reference,
          affairId: input.kind === "affaire" ? null : input.affairId!,
          data,
          version: old ? old.version + 1 : 1,
          archived: false,
          createdBy: old?.createdBy ?? account.id,
          updatedBy: account.id,
          createdAt: old?.createdAt ?? now,
          updatedAt: now,
        };
        if (
          old?.kind === "commande" &&
          old.data._quoteOriginAffairId &&
          old.data.type === "Client" &&
          record.data.type === "Fournisseur"
        )
          fail(
            "CONFLICT",
            "Une commande client issue d’un devis confirmé ne peut pas devenir une commande fournisseur."
          );
        const candidateAll = [...all.filter(r => r.id !== id), record];
        checkLinks(record, candidateAll);
        checkDependentChanges(record, candidateAll, old);
        if (record.kind === "affaire") {
          const stage = str(record.data, "stage");
          if (
            stage === "Devis envoyé" &&
            str(old?.data ?? {}, "stage") !== stage
          )
            assertConfirmed(record, candidateAll);
          if (stage === "Facturé" && str(old?.data ?? {}, "stage") !== stage) {
            const invoices = candidateAll.filter(
              r =>
                !r.archived &&
                r.kind === "factureClient" &&
                r.affairId === record.id
            );
            if (
              !invoices.length ||
              invoices.some(invoice => {
                try {
                  assertConfirmed(invoice, candidateAll);
                  return false;
                } catch {
                  return true;
                }
              })
            )
              fail(
                "FORBIDDEN",
                "L’étape Facturé exige au moins une facture client validée par le principal."
              );
          }
        }
        if (old) {
          const changed = await tx
            .update(akwRecords)
            .set({
              reference: record.reference,
              data,
              version: record.version,
              updatedBy: account.id,
              updatedAt: record.updatedAt,
            })
            .where(
              and(eq(akwRecords.id, id), eq(akwRecords.version, old.version))
            );
          if (changed[0].affectedRows !== 1)
            fail("CONFLICT", "Le document vient d’être modifié. Rechargez-le.");
        } else await tx.insert(akwRecords).values(record);
        if (record.kind === "chiffrage") {
          const affair = lockedAffair!;
          assertQuoteActive(affair);
          const affairData = resetReview(affair.data);
          if (str(affair.data, "stage") === "Devis envoyé")
            affairData.stage = "Chiffrage";
          const nextAffair = {
            ...affair,
            data: affairData,
            version: affair.version + 1,
            updatedBy: account.id,
            updatedAt: new Date(),
          };
          const changed = await tx
            .update(akwRecords)
            .set({
              data: nextAffair.data,
              version: nextAffair.version,
              updatedBy: nextAffair.updatedBy,
              updatedAt: nextAffair.updatedAt,
            })
            .where(
              and(
                eq(akwRecords.id, affair.id),
                eq(akwRecords.version, affair.version)
              )
            );
          if (changed[0].affectedRows !== 1)
            fail("CONFLICT", "L’affaire vient d’être modifiée. Rechargez-la.");
          await audit(
            tx,
            account,
            "Invalidation devis",
            nextAffair,
            affair.data
          );
        }
        await audit(
          tx,
          account,
          old ? "Modification" : "Création",
          record,
          old?.data ?? null
        );
        return record;
      });
    }),
  addQuoteLines: publicProcedure
    .input(
      z
        .object({
          affairId: z.string().uuid(),
          version: z.number().int().positive(),
          lines: z
            .array(
              z
                .object({
                  subject: z.string().trim().min(1).max(500),
                  quantity: z.number().finite().min(0.001).max(1e6),
                  unit: z.string().trim().max(500).optional(),
                  articleId: z.string().uuid().optional(),
                  buyPrice: z.number().int().min(0).max(1e12),
                  fees: z.number().int().min(0).max(1e12),
                  sellPrice: z.number().int().min(0).max(1e12),
                })
                .strict()
            )
            .min(1)
            .max(MAX_QUOTE_LINES_PER_ADD),
        })
        .strict()
    )
    .mutation(async ({ ctx, input }) => {
      const account = authorizeKind(ctx.account, "chiffrage", true);
      const cleaned = input.lines.map(line =>
        validateRecordData("chiffrage", line)
      );
      const db = await database();
      return db.transaction(async tx => {
        const affair = await lockAffair(tx, input.affairId);
        ensureVersion(affair, input.version);
        assertQuoteActive(affair);
        for (const data of cleaned)
          await validateReferenceLinks(tx, "chiffrage", data);
        const all = await records(tx);
        const references = new Set(
          all
            .filter(r => r.kind === "chiffrage")
            .map(r => r.reference.toLocaleLowerCase("fr-FR"))
        );
        const prefix = (
          str(affair.data, "quoteReference") || affair.reference
        ).slice(0, 88);
        let nextNumber = 1;
        const added: AkwRecord[] = cleaned.map(data => {
          let reference: string;
          do {
            reference = `${prefix}-L${String(nextNumber++).padStart(4, "0")}`;
          } while (references.has(reference.toLocaleLowerCase("fr-FR")));
          references.add(reference.toLocaleLowerCase("fr-FR"));
          return {
            id: randomUUID(),
            kind: "chiffrage",
            affairId: affair.id,
            reference,
            data,
            version: 1,
            archived: false,
            createdBy: account.id,
            updatedBy: account.id,
            createdAt: new Date(),
            updatedAt: new Date(),
          };
        });
        const candidateAll = [...all, ...added];
        for (const line of added) {
          checkLinks(line, candidateAll);
          checkDependentChanges(line, candidateAll, undefined);
          await tx.insert(akwRecords).values(line);
          await audit(tx, account, "Création article devis", line, null);
        }
        const data = resetReview(affair.data);
        if (str(affair.data, "stage") === "Devis envoyé")
          data.stage = "Chiffrage";
        const nextAffair: AkwRecord = {
          ...affair,
          data,
          version: affair.version + 1,
          updatedBy: account.id,
          updatedAt: new Date(),
        };
        const changed = await tx
          .update(akwRecords)
          .set({
            data,
            version: nextAffair.version,
            updatedBy: account.id,
            updatedAt: nextAffair.updatedAt,
          })
          .where(
            and(
              eq(akwRecords.id, affair.id),
              eq(akwRecords.version, affair.version)
            )
          );
        if (changed[0].affectedRows !== 1)
          fail("CONFLICT", "L’affaire vient d’être modifiée. Rechargez-la.");
        await audit(
          tx,
          account,
          "Ajout groupé articles devis",
          nextAffair,
          affair.data
        );
        return {
          affair: nextAffair,
          added,
          quoteHT: computeSummary(nextAffair, candidateAll).quoteHT,
        };
      });
    }),
  cancellationCheck: publicProcedure
    .input(
      z.object({
        id: z.string().uuid(),
        version: z.number().int().positive(),
        target: z.enum(CANCELLATION_TARGETS),
        includeLinked: z.boolean().default(false),
      })
    )
    .query(async ({ ctx, input }) => {
      requireAccount(ctx.account, "team", true);
      const db = await database();
      const record = await one(db, input.id);
      if (!record) fail("NOT_FOUND", "Document introuvable.");
      const all = await records(db);
      return cancellationState(
        record,
        input.target,
        all,
        input.version,
        input.includeLinked
      );
    }),
  cancel: publicProcedure
    .input(
      z.object({
        id: z.string().uuid(),
        version: z.number().int().positive(),
        target: z.enum(CANCELLATION_TARGETS),
        reason: z.string().trim().min(3).max(2000),
        confirmationReference: z.string().trim().min(1).max(100),
        includeLinked: z.boolean().default(false),
        linkedVersions: z
          .array(
            z.object({
              id: z.string().uuid(),
              version: z.number().int().positive(),
            })
          )
          .max(500)
          .default([]),
      })
    )
    .mutation(async ({ ctx, input }) => {
      const account = requireAccount(ctx.account, "team", true);
      const db = await database();
      const previous = await one(db, input.id);
      if (!previous) fail("NOT_FOUND", "Document introuvable.");
      const affairId =
        previous.kind === "affaire" ? previous.id : previous.affairId;
      if (!affairId)
        fail("BAD_REQUEST", "La pièce n’appartient pas à une affaire.");
      return db.transaction(async tx => {
        const affair = await lockAffair(tx, affairId);
        const related = (await tx
          .select()
          .from(akwRecords)
          .where(eq(akwRecords.affairId, affair.id))
          .for("update")) as AkwRecord[];
        const current =
          previous.kind === "affaire"
            ? affair
            : await oneForUpdate(tx, input.id);
        if (!current) fail("NOT_FOUND", "Document introuvable.");
        const all = [
          ...(await records(tx)).filter(
            r => r.id !== affair.id && !related.some(child => child.id === r.id)
          ),
          affair,
          ...related,
        ] as AkwRecord[];
        const check = cancellationState(
          current,
          input.target,
          all,
          input.version,
          input.includeLinked
        );
        if (!check.allowed) fail("CONFLICT", check.blockers.join(" "));
        if (check.reference !== input.confirmationReference)
          fail(
            "BAD_REQUEST",
            "La référence de confirmation ne correspond pas à la pièce sélectionnée."
          );
        const expectedLinked = check.linkedDocuments
          .map(document => `${document.id}:${document.version}`)
          .sort();
        const receivedLinked = input.linkedVersions
          .map(document => `${document.id}:${document.version}`)
          .sort();
        if (
          input.includeLinked &&
          (expectedLinked.length !== receivedLinked.length ||
            expectedLinked.some(
              (value, index) => value !== receivedLinked[index]
            ))
        )
          fail(
            "CONFLICT",
            "Les pièces liées ont changé : rechargez la vérification avant de confirmer."
          );
        if (!input.includeLinked && input.linkedVersions.length)
          fail(
            "CONFLICT",
            "Les versions liées ne peuvent être confirmées qu’avec « Annuler également les pièces liées »."
          );
        const date = new Date().toISOString();
        const descendants = input.includeLinked
          ? related.filter(record =>
              check.linkedDocuments.some(document => document.id === record.id)
            )
          : [];
        const plan = [current, ...descendants].filter(
          (record, index, records) =>
            records.findIndex(candidate => candidate.id === record.id) === index
        );
        const nextRecords = plan.map(record => {
          const isQuote = input.target === "devis" && record.id === current.id;
          const data = isQuote
            ? {
                ...resetReview(record.data),
                ...quoteCancellationMetadata(input.reason, account, date),
              }
            : {
                ...record.data,
                ...(input.target === "affaire" && record.id === current.id
                  ? { stage: "Annulé" }
                  : {}),
                ...(record.kind === "commande" ? { status: "Annulée" } : {}),
                ...(record.kind === "livraison" ? { status: "Annulé" } : {}),
                ...cancellationMetadata(input.reason, account, date),
              };
          return {
            ...record,
            archived: !isQuote,
            data,
            version: record.version + 1,
            updatedBy: account.id,
            updatedAt: new Date(),
          } as AkwRecord;
        });
        if (current.kind === "paiement")
          validatePaymentBalance(current, all, current.id);
        if (input.target === "affaire") {
          const children = related.filter(
            child =>
              isActiveRecord(child) &&
              ["chiffrage", "cotation"].includes(child.kind)
          );
          for (const child of children) {
            const nextChild: AkwRecord = {
              ...child,
              archived: true,
              data: {
                ...child.data,
                ...cancellationMetadata(input.reason, account, date),
              },
              version: child.version + 1,
              updatedBy: account.id,
              updatedAt: new Date(),
            };
            nextRecords.push(nextChild);
          }
        }
        for (const next of nextRecords) {
          const old = all.find(record => record.id === next.id);
          if (!old) fail("CONFLICT", "Une pièce liée est introuvable.");
          const changed = await tx
            .update(akwRecords)
            .set({
              archived: next.archived,
              data: next.data,
              version: next.version,
              updatedBy: account.id,
              updatedAt: next.updatedAt,
            })
            .where(
              and(
                eq(akwRecords.id, next.id),
                eq(akwRecords.version, old.version)
              )
            );
          if (changed[0].affectedRows !== 1)
            fail("CONFLICT", "Une pièce vient d’être modifiée. Rechargez-la.");
          await audit(
            tx,
            account,
            `Annulation ${next.id === current.id ? input.target : (cancellationTargetForKind(next.kind) ?? next.kind)}`,
            next,
            old.data
          );
        }
        return {
          success: true as const,
          record: nextRecords.find(record => record.id === current.id),
        };
      });
    }),
  archive: publicProcedure
    .input(
      z.object({ id: z.string().uuid(), version: z.number().int().positive() })
    )
    .mutation(async ({ ctx, input }) => {
      requireAccount(ctx.account, "all", false);
      const db = await database(),
        previous = await one(db, input.id);
      if (!previous) fail("NOT_FOUND", "Document introuvable.");
      if (cancellationTargetForKind(previous.kind)) {
        requireAccount(ctx.account, "team", true);
        fail(
          "BAD_REQUEST",
          "Cette pièce ne peut plus être archivée directement : utilisez la nouvelle action d’annulation du principal avec un motif."
        );
      }
      const account = authorizeKind(ctx.account, previous.kind, true);
      return db.transaction(async tx => {
        await lockAffair(
          tx,
          previous.kind === "affaire" ? previous.id : previous.affairId!
        );
        const record = (await oneForUpdate(tx, input.id))!;
        ensureVersion(record, input.version);
        if (record.archived) fail("CONFLICT", "Le document est déjà archivé.");
        if (isCancelledRecord(record))
          fail(
            "CONFLICT",
            "Une pièce annulée ne peut pas être archivée ou modifiée. Consultez-la depuis Annulations."
          );
        const all = await records(tx);
        if (
          (record.kind === "factureClient" ||
            record.kind === "factureFournisseur") &&
          currentReviewState(record) === "approved"
        )
          requireAccount(ctx.account, "team", true);
        if (record.kind === "paiement")
          fail(
            "BAD_REQUEST",
            "Un paiement réel ne peut pas être archivé. Utilisez un mouvement de remboursement ou une correction documentée."
          );
        if (hasDependents(record, all))
          fail(
            "CONFLICT",
            "Ce document a des documents ou paiements liés : l’archivage est refusé."
          );
        if (record.kind === "commission" && number(record.data, "approved") > 0)
          fail("CONFLICT", "Une commission validée ne peut pas être archivée.");
        await tx
          .update(akwRecords)
          .set({
            archived: true,
            version: record.version + 1,
            updatedBy: account.id,
            updatedAt: new Date(),
          })
          .where(eq(akwRecords.id, record.id));
        if (record.kind === "chiffrage") {
          assertQuoteActive((await oneForUpdate(tx, record.affairId!))!);
          const affair = (await one(tx, record.affairId!))!;
          const affairData = resetReview(affair.data);
          if (str(affair.data, "stage") === "Devis envoyé")
            affairData.stage = "Chiffrage";
          const nextAffair = {
            ...affair,
            data: affairData,
            version: affair.version + 1,
            updatedBy: account.id,
            updatedAt: new Date(),
          };
          await tx
            .update(akwRecords)
            .set({
              data: nextAffair.data,
              version: nextAffair.version,
              updatedBy: nextAffair.updatedBy,
              updatedAt: nextAffair.updatedAt,
            })
            .where(
              and(
                eq(akwRecords.id, affair.id),
                eq(akwRecords.version, affair.version)
              )
            );
          await audit(
            tx,
            account,
            "Invalidation devis",
            nextAffair,
            affair.data
          );
        }
        await audit(
          tx,
          account,
          "Archivage",
          { ...record, archived: true, version: record.version + 1 },
          record.data
        );
        return { success: true as const };
      });
    }),
  reviewSubmit: publicProcedure
    .input(
      z.object({
        id: z.string().uuid(),
        version: z.number().int().positive(),
        quoteVatRate: z.union([z.literal(0), z.literal(18)]).optional(),
      })
    )
    .mutation(async ({ ctx, input }) => {
      requireAccount(ctx.account, "all", false);
      const db = await database();
      const previous = await one(db, input.id);
      if (
        !previous ||
        !["affaire", "factureClient", "factureFournisseur"].includes(
          previous.kind
        )
      )
        fail("NOT_FOUND", "Document soumis à validation introuvable.");
      const account = authorizeKind(ctx.account, previous.kind, true);
      const submitted = await db.transaction(async tx => {
        await lockAffair(
          tx,
          previous.kind === "affaire" ? previous.id : previous.affairId!
        );
        const record = (await oneForUpdate(tx, input.id))!;
        ensureVersion(record, input.version);
        if (record.archived)
          fail("CONFLICT", "Un document archivé ne peut pas être soumis.");
        if (isCancelledRecord(record))
          fail("CONFLICT", "Une pièce annulée ne peut plus être soumise.");
        if (record.kind === "affaire" && record.data._quoteCancelled === true)
          fail("CONFLICT", "Le devis est annulé et ne peut plus être soumis.");
        const state = currentReviewState(record);
        if (state === "pending" || state === "approved")
          fail("CONFLICT", "Ce document est déjà soumis ou validé.");
        if (input.quoteVatRate !== undefined && record.kind !== "affaire")
          fail(
            "BAD_REQUEST",
            "Le choix TVA du devis ne peut être fourni que pour une soumission de devis."
          );
        const all = await records(tx);
        let submissionRecord: AkwRecord =
          record.kind === "affaire" && input.quoteVatRate !== undefined
            ? {
                ...record,
                data: { ...record.data, quoteVatRate: input.quoteVatRate },
              }
            : record;
        if (
          submissionRecord.kind === "affaire" &&
          !str(submissionRecord.data, "quoteReference")
        )
          submissionRecord = {
            ...submissionRecord,
            data: {
              ...submissionRecord.data,
              quoteReference: await allocateReference(
                tx,
                "DEV",
                str(submissionRecord.data, "quoteDate") ||
                  str(submissionRecord.data, "date") ||
                  undefined
              ),
            },
          };
        if (submissionRecord.kind === "affaire")
          assertQuoteData(submissionRecord, all);
        else assertInvoiceData(submissionRecord);
        const submittedDate = new Date().toISOString();
        const digest = reviewDigest(submissionRecord, all);
        const next: AkwRecord = {
          ...submissionRecord,
          data: {
            ...stripReview(submissionRecord.data),
            _reviewState: "pending",
            _reviewDigest: digest,
            _reviewSubmittedBy: account.name,
            _reviewSubmittedDate: submittedDate,
          },
          version: record.version + 1,
          updatedBy: account.id,
          updatedAt: new Date(),
        };
        const changed = await tx
          .update(akwRecords)
          .set({
            data: next.data,
            version: next.version,
            updatedBy: next.updatedBy,
            updatedAt: next.updatedAt,
          })
          .where(
            and(
              eq(akwRecords.id, record.id),
              eq(akwRecords.version, record.version)
            )
          );
        if (changed[0].affectedRows !== 1)
          fail("CONFLICT", "Le document vient d’être modifié. Rechargez-le.");
        await audit(
          tx,
          account,
          reviewAction(record.kind, "submit"),
          next,
          record.data
        );
        await enqueueReviewNotification(tx, next);
        return next;
      });
      try {
        await attemptReviewNotification(
          db,
          reviewNotificationId(submitted.id, submitted.version)
        );
      } catch {
        // Submission is already committed. Never report its failure because SMTP/DB
        // acknowledgement failed; the durable event can be inspected/retried separately.
        console.warn(
          "[AKW] Notification non confirmée ; soumission conservée."
        );
      }
      return submitted;
    }),
  reviewDecide: publicProcedure
    .input(
      z.object({
        id: z.string().uuid(),
        version: z.number().int().positive(),
        decision: z.enum(["approved", "rejected"]),
        reason: z.string().trim().max(2000).optional(),
      })
    )
    .mutation(async ({ ctx, input }) => {
      const account = requireAccount(ctx.account, "team", true);
      const db = await database();
      const previous = await one(db, input.id);
      if (
        !previous ||
        !["affaire", "factureClient", "factureFournisseur"].includes(
          previous.kind
        )
      )
        fail("NOT_FOUND", "Document soumis à validation introuvable.");
      return db.transaction(async tx => {
        const lockedAffair = await lockAffair(
          tx,
          previous.kind === "affaire" ? previous.id : previous.affairId!
        );
        // Locking reads are current reads. A later ordinary SELECT can still see
        // an older transaction snapshot after waiting on another validation.
        const record =
          previous.kind === "affaire"
            ? lockedAffair
            : ((
                await tx
                  .select()
                  .from(akwRecords)
                  .where(eq(akwRecords.id, input.id))
                  .limit(1)
                  .for("update")
              )[0] as AkwRecord);
        ensureVersion(record, input.version);
        if (record.archived)
          fail("CONFLICT", "Un document archivé ne peut pas être décidé.");
        if (isCancelledRecord(record))
          fail(
            "CONFLICT",
            "Une pièce annulée ne peut plus recevoir de décision."
          );
        if (record.kind === "affaire" && record.data._quoteCancelled === true)
          fail(
            "CONFLICT",
            "Le devis est annulé et ne peut plus recevoir de décision."
          );
        if (currentReviewState(record) !== "pending")
          fail(
            "CONFLICT",
            "Seul un document à valider peut recevoir une décision."
          );
        if (input.decision === "rejected" && !input.reason)
          fail("BAD_REQUEST", "Le refus doit comporter un motif.");
        let all = await records(tx);
        if (record.kind === "affaire" && input.decision === "approved") {
          const attached = await tx
            .select()
            .from(akwRecords)
            .where(eq(akwRecords.affairId, record.id))
            .orderBy(asc(akwRecords.createdAt))
            .for("update");
          all = [
            ...all.filter(r => r.id !== record.id && r.affairId !== record.id),
            record,
            ...attached,
          ] as AkwRecord[];
        }
        const submittedDigest =
          typeof record.data._reviewDigest === "string"
            ? record.data._reviewDigest
            : "";
        if (!submittedDigest || submittedDigest !== reviewDigest(record, all))
          fail(
            "CONFLICT",
            "Le contenu a changé depuis la soumission. Soumettez à nouveau la pièce."
          );
        const decidedDate = new Date().toISOString();
        const approvedCommand =
          record.kind === "affaire" && input.decision === "approved"
            ? await automaticQuoteCommand(
                tx,
                account,
                record,
                all,
                decidedDate,
                record.version + 1,
                submittedDigest
              )
            : undefined;
        const next: AkwRecord = {
          ...record,
          data: {
            ...record.data,
            _reviewState: input.decision,
            _reviewBy: account.name,
            _reviewDate: decidedDate,
            _reviewReason: input.reason || null,
            ...(approvedCommand
              ? {
                  _reviewCommandId: approvedCommand.record.id,
                  _reviewCommandReference: approvedCommand.record.reference,
                  _reviewCommandCreated: approvedCommand.created,
                  _reviewCommandArchived: approvedCommand.record.archived,
                }
              : {}),
          },
          version: record.version + 1,
          updatedBy: account.id,
          updatedAt: new Date(),
        };
        const changed = await tx
          .update(akwRecords)
          .set({
            data: next.data,
            version: next.version,
            updatedBy: next.updatedBy,
            updatedAt: next.updatedAt,
          })
          .where(
            and(
              eq(akwRecords.id, record.id),
              eq(akwRecords.version, record.version)
            )
          );
        if (changed[0].affectedRows !== 1)
          fail(
            "CONFLICT",
            "Ce document vient d’être décidé ou modifié. Rechargez-le avant de réessayer."
          );
        await audit(
          tx,
          account,
          reviewAction(
            record.kind,
            input.decision === "approved" ? "approve" : "reject"
          ),
          next,
          record.data
        );
        if (approvedCommand?.created) {
          await tx.insert(akwRecords).values(approvedCommand.record);
          await audit(
            tx,
            account,
            "Création automatique commande client",
            approvedCommand.record,
            null
          );
        }
        return next;
      });
    }),
  validateCommission: publicProcedure
    .input(
      z.object({
        id: z.string().uuid(),
        version: z.number().int().positive(),
        amount: z.number().int().min(0).max(1e12),
        date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
      })
    )
    .mutation(async ({ ctx, input }) => {
      const account = requireAccount(ctx.account, "finance", true),
        db = await database(),
        previous = await one(db, input.id);
      if (!previous || previous.kind !== "commission")
        fail("NOT_FOUND", "Commission introuvable.");
      if (
        Number.isNaN(Date.parse(input.date)) ||
        new Date(input.date).toISOString().slice(0, 10) !== input.date ||
        input.date > new Date().toISOString().slice(0, 10)
      )
        fail(
          "BAD_REQUEST",
          "La date de validation doit être réelle et valide."
        );
      return db.transaction(async tx => {
        const affair = await lockAffair(tx, previous.affairId!);
        const old = (await one(tx, input.id))!;
        ensureVersion(old, input.version);
        if (old.archived) fail("CONFLICT", "Commission archivée.");
        if (isCancelledRecord(old))
          fail("CONFLICT", "Une commission annulée ne peut plus être validée.");
        const all = await records(tx),
          summary = computeSummary(affair, all),
          calculated = commissionAmount(
            old.data,
            summary.revenueHT ?? 0,
            summary.costs ?? 0
          ),
          paid = paidFor(old.id, all);
        if (input.amount < paid)
          fail(
            "BAD_REQUEST",
            "Le montant validé ne peut pas être inférieur au montant déjà payé."
          );
        if (input.amount > calculated)
          fail(
            "BAD_REQUEST",
            "Le montant validé dépasse le calcul actuel. Vérifiez d’abord l’accord et les coûts."
          );
        const record = {
          ...old,
          data: {
            ...old.data,
            approved: input.amount,
            approvedDate: input.date,
          },
          version: old.version + 1,
          updatedBy: account.id,
          updatedAt: new Date(),
        };
        await tx
          .update(akwRecords)
          .set({
            data: record.data,
            version: record.version,
            updatedBy: account.id,
            updatedAt: record.updatedAt,
          })
          .where(eq(akwRecords.id, record.id));
        await audit(tx, account, "Validation commission", record, old.data);
        return record;
      });
    }),
  audit: publicProcedure
    .input(z.object({ affairId: z.string().uuid().optional() }).optional())
    .query(async ({ ctx, input }) => {
      const account = requireAccount(ctx.account, "all", false);
      return readAudit(await database(), account, input?.affairId);
    }),
  export: publicProcedure.query(async ({ ctx }) => {
    const account = requireAccount(ctx.account, "team", false),
      db = await database();
    const all = await records(db),
      history = await db
        .select()
        .from(akwAudit)
        .orderBy(asc(akwAudit.createdAt));
    const [clients, suppliers, articles] = await Promise.all([
      db.select().from(akwClients),
      db.select().from(akwSuppliers),
      db.select().from(akwArticles),
    ]);
    return {
      filename: `AKW_export_${new Date().toISOString().slice(0, 10)}.json`,
      data: JSON.stringify(
        {
          company: "AKW EQUIPMENT & TRADING SARL",
          currency: "GNF",
          exportedAt: new Date().toISOString(),
          exportedBy: account.name,
          records: all,
          audit: history,
          clients,
          suppliers,
          articles,
        },
        null,
        2
      ),
    };
  }),
});
