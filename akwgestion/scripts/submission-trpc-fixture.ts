// Local UI control only: no database, authentication bypass, network or email.
import { useEffect, useState } from "react";
import type { AkwRecord } from "../shared/akw";
import type { ClientPrintDocument } from "../shared/documents";
import { computeSummary } from "../shared/calculations";
import { parseCommandLines } from "../shared/commandLines";
import {
  cancellationReference,
  cancellationEntries,
  isActiveRecord,
  isCurrentDocument,
  cancellationTargetForKind,
} from "../shared/cancellations";
import { trpc as directoryApi } from "./directory-trpc-fixture";
const g = window as any;
export const affairId = "90000000-0000-4000-8000-000000000099";
const base = {
  version: 1,
  archived: false,
  createdBy: 1,
  updatedBy: 1,
  createdAt: new Date(),
  updatedAt: new Date(),
};
export let records: AkwRecord[] = [];
const listeners = new Set<() => void>();
const emit = () => listeners.forEach(fn => fn());
export function reset(rate: number | null = null) {
  records = [
    {
      ...base,
      id: affairId,
      kind: "affaire",
      affairId: null,
      reference: "AFF-LOCAL",
      data: {
        client: "Client local",
        date: "2026-12-14",
        activity: "Autre",
        subject: "Prestation locale",
        stage: "Chiffrage",
        quoteReference: "DEV-LOCAL",
        quoteDate: "2026-12-14",
        quoteVatRate: rate,
      },
    },
    {
      ...base,
      id: "90000000-0000-4000-8000-000000000097",
      kind: "chiffrage",
      affairId,
      reference: "LIG-LOCAL",
      data: {
        quantity: 2,
        sellPrice: 1500,
        buyPrice: 700,
        fees: 0,
        subject: "Gants",
        unit: "paire",
      },
    },
    {
      ...base,
      id: "90000000-0000-4000-8000-000000000098",
      kind: "commande",
      affairId,
      reference: "CMD-LOCAL",
      data: {
        date: "2026-12-14",
        type: "Client",
        party: "Client local",
        subject: "Commande à préparer",
        amountHT: 100000,
        status: "À confirmer",
      },
    },
  ];
  g.localSubmissionRecords = records;
  delete g.lastSubmission;
  delete g.lastCommandSave;
  delete g.lastCancellation;
  delete g.blockCancellation;
  delete g.failCancellation;
  emit();
}
reset();
g.resetSubmission = reset;
g.seedCancellationDocuments = (linked = false) => {
  const command = records.find(r => r.kind === "commande")!;
  const clientId = "90000000-0000-4000-8000-000000000088";
  const feeId = "90000000-0000-4000-8000-000000000085";
  const additions: Array<
    Pick<AkwRecord, "id" | "kind" | "reference" | "data">
  > = [
    {
      id: clientId,
      kind: "factureClient",
      reference: "FAC-CONTROLE-CLIENT",
      data: {
        date: "2026-12-14",
        deadline: "2026-12-30",
        type: "Facture",
        party: "Client local",
        subject: "Facture de contrôle client",
        amountHT: 100,
        vatRate: 18,
        commandId: command.id,
        _reviewState: "approved",
      },
    },
    {
      id: "90000000-0000-4000-8000-000000000087",
      kind: "factureFournisseur",
      reference: "FAC-CONTROLE-FOURNISSEUR",
      data: {
        date: "2026-12-14",
        deadline: "2026-12-30",
        type: "Facture",
        party: "Fournisseur local",
        amountHT: 50,
        vatRate: 0,
        nonRecoverableVAT: 0,
        ...(linked ? { commandId: command.id } : {}),
        _reviewState: "approved",
      },
    },
    {
      id: "90000000-0000-4000-8000-000000000086",
      kind: "livraison",
      reference: "BDL-CONTROLE",
      data: {
        date: "2026-12-14",
        flow: "Livraison client",
        status: "Complet",
        subject: "Livraison conservée",
        quantity: 2,
        unit: "paire",
        commandId: command.id,
      },
    },
    {
      id: feeId,
      kind: "frais",
      reference: "FRA-CONTROLE",
      data: {
        date: "2026-12-14",
        party: "Prestataire local",
        category: "Autre",
        subject: "Frais conservés",
        cost: 100,
        amountDue: 100,
        source: "JUSTIFICATIF-CONSERVE",
      },
    },
    {
      id: "90000000-0000-4000-8000-000000000084",
      kind: "paiement",
      reference: "PAI-CONTROLE",
      data: {
        date: "2026-12-14",
        nature: linked ? "Client" : "Frais",
        documentId: linked ? clientId : feeId,
        party: "Bénéficiaire local",
        amount: 50,
        method: "Virement",
        transaction: "TRANSACTION-CONSERVEE",
      },
    },
    {
      id: "90000000-0000-4000-8000-000000000083",
      kind: "commission",
      reference: "COM-CONTROLE",
      data: {
        date: "2026-12-14",
        party: "Apporteur local",
        mode: "Fixe",
        fixed: 20,
        approved: 10,
        agreement: "Accord conservé",
        condition: "Après règlement",
      },
    },
  ];
  records.push(...additions.map(row => ({ ...base, affairId, ...row })));
  emit();
};
function localLinkedDocuments(row: AkwRecord, target: string) {
  if (target === "devis" || target === "affaire") return [];
  const selected = new Map<string, AkwRecord>();
  const queue = [row];
  while (queue.length) {
    const parent = queue.shift()!;
    for (const child of records) {
      if (
        child.id === row.id ||
        selected.has(child.id) ||
        !isActiveRecord(child) ||
        child.affairId !== row.affairId
      )
        continue;
      const linked =
        (parent.kind === "commande" &&
          ["livraison", "factureClient", "factureFournisseur"].includes(
            child.kind
          ) &&
          child.data.commandId === parent.id) ||
        (child.kind === "paiement" && child.data.documentId === parent.id);
      if (linked) {
        selected.set(child.id, child);
        queue.push(child);
      }
    }
  }
  return [...selected.values()].map(child => ({
    id: child.id,
    version: child.version,
    target: cancellationTargetForKind(child.kind)!,
    reference: child.reference,
  }));
}
function query(select: () => any, options: any = {}) {
  const [, refresh] = useState(0);
  useEffect(() => {
    const fn = () => refresh(v => v + 1);
    listeners.add(fn);
    return () => {
      listeners.delete(fn);
    };
  }, []);
  return {
    data: options.enabled === false ? undefined : select(),
    isLoading: false,
    isPending: false,
    error: null,
    refetch: async () => {
      options.checkRefetch?.();
      emit();
      return { data: select() };
    },
  };
}
function mutation(action: string, options: any = {}) {
  const [isPending, setPending] = useState(false),
    [error, setError] = useState<any>(null);
  const mutate = async (input: any) => {
    setPending(true);
    setError(null);
    try {
      if (action === "submit") {
        g.lastSubmission = input;
        if (g.pauseSubmission)
          await new Promise(resolve => {
            g.releaseSubmission = resolve;
          });
        if (g.failSubmission) {
          g.failSubmission = false;
          throw new Error("Soumission refusée de contrôle : choix conservé.");
        }
      }
      let row = records.find(r => r.id === input.id)!;
      if (action === "save" && !row) {
        row = {
          ...base,
          id: "90000000-0000-4000-8000-000000000096",
          kind: input.kind,
          affairId: input.affairId || null,
          reference: "CMD-AKW-2026-0001",
          data: input.data,
        };
        records.push(row);
      }
      if (action === "cancel") {
        if (g.pauseCancellation)
          await new Promise(resolve => {
            g.releaseCancellation = resolve;
          });
        if (g.failCancellation) {
          g.failCancellation = false;
          throw new Error("Annulation refusée de contrôle : motif conservé.");
        }
        g.lastCancellation = input;
        if (input.includeLinked)
          for (const linked of input.linkedVersions || []) {
            const child = records.find(r => r.id === linked.id)!;
            child.archived = true;
            child.version++;
            child.data = {
              ...child.data,
              _cancellationReason: input.reason,
              _cancellationBy: "Principal local",
              _cancellationDate: "2026-12-14T23:45:00Z",
              ...(child.kind === "livraison" ? { status: "Annulé" } : {}),
            };
          }
        const prefix =
          input.target === "devis" ? "_quoteCancellation" : "_cancellation";
        row.data = {
          ...row.data,
          [`${prefix}Reason`]: input.reason,
          [`${prefix}By`]: "Principal local",
          [`${prefix}Date`]: "2026-12-14T23:45:00Z",
          ...(input.target === "devis"
            ? { _quoteCancelled: true, _reviewState: "draft" }
            : {}),
        };
        if (input.target !== "devis") {
          row.archived = true;
          if (row.kind === "commande") row.data.status = "Annulée";
          if (row.kind === "livraison") row.data.status = "Annulé";
          if (input.target === "affaire") {
            row.data.stage = "Annulé";
            for (const child of records.filter(
              r =>
                r.affairId === row.id &&
                !r.archived &&
                ["chiffrage", "cotation"].includes(r.kind)
            )) {
              child.archived = true;
              child.data._cancellationReason = input.reason;
            }
          }
        }
      }
      if (action === "submit")
        row.data = {
          ...row.data,
          ...(input.quoteVatRate === undefined
            ? {}
            : { quoteVatRate: input.quoteVatRate }),
          _reviewState: "pending",
          _reviewSubmittedDate: "2026-12-14T22:00:00Z",
        };
      if (action === "save") {
        g.lastCommandSave = input;
        row.data = input.data;
      }
      if (action === "decide") {
        g.lastDecision = input;
        const command = records.find(r => r.kind === "commande")!;
        row.data = {
          ...row.data,
          _reviewState: input.decision,
          _reviewCommandId: command.id,
          _reviewCommandReference: command.reference,
          _reviewCommandCreated: false,
          _reviewCommandArchived: command.archived,
        };
      }
      if (row) row.version++;
      emit();
      await options.onSuccess?.(row, input);
    } catch (e) {
      setError(e);
      options.onError?.(e);
    } finally {
      setPending(false);
    }
  };
  return {
    mutate,
    mutateAsync: mutate,
    isPending,
    error,
    reset: () => setError(null),
  };
}
export const trpc: any = {
  ...directoryApi,
  documents: {
    printable: {
      useQuery: (_: any, options: any) =>
        query(
          (): ClientPrintDocument => {
            const command = records.find(r => r.kind === "commande")!;
            const commandLines = parseCommandLines(command.data.commandLines);
            return {
              type: "commande",
              title: "COMMANDE CLIENT",
              company: "AKW EQUIPMENT & TRADING SARL",
              reference: command.reference,
              date: String(command.data.date),
              version: command.version,
              affairReference: "AFF-LOCAL",
              client: String(command.data.party),
              clientAddress: "",
              subject: String(command.data.subject),
              commandReference: null,
              validity: null,
              deadline: null,
              terms: null,
              publicNote: null,
              lines: commandLines.length
                ? commandLines.map(line => ({
                    ...line,
                    totalHT: Math.round(line.quantity * line.unitPrice),
                  }))
                : [
                    {
                      description: String(command.data.subject),
                      quantity: null,
                      unit: "",
                      unitPrice: null,
                      totalHT: Number(command.data.amountHT),
                    },
                  ],
              totals: null,
              approval: null,
              commandDetails: {
                sourceReference: "DEV-LOCAL",
                status: String(command.data.status),
                amountHT: Number(command.data.amountHT),
              },
            };
          },
          {
            ...options,
            checkRefetch: () => {
              g.printRefetchCount = (g.printRefetchCount || 0) + 1;
              if (g.failPrintVerification)
                throw new Error(
                  "Commande indisponible lors de la vérification locale."
                );
            },
          }
        ),
    },
  },
  business: {
    dashboard: {
      useQuery: (_: any, options: any) =>
        query(
          () => ({
            affairs: records
              .filter(r => r.kind === "affaire" && isActiveRecord(r))
              .map(r => computeSummary(r, records)),
            totals: {},
            alerts: [],
            activities: [],
          }),
          options
        ),
    },
    cancellationCheck: {
      useQuery: (input: any, options: any) =>
        query(() => {
          const row = records.find(r => r.id === input.id)!;
          const linkedDocuments = localLinkedDocuments(row, input.target);
          const blocked =
            g.blockCancellation ||
            (linkedDocuments.length > 0 && !input.includeLinked);
          return {
            ...input,
            reference: cancellationReference(row, input.target),
            linkedDocuments,
            allowed: !blocked,
            blockers: g.blockCancellation
              ? ["Une facture active est liée : annulation impossible."]
              : blocked
                ? [
                    "Des pièces actives sont liées : sélectionnez leur annulation ou annulez-les séparément.",
                  ]
                : [],
            warnings:
              input.target === "devis"
                ? ["La commande existante sera conservée."]
                : [
                    "Cette action ne réalise aucun remboursement bancaire réel.",
                  ],
          };
        }, options),
    },
    cancel: { useMutation: (o: any) => mutation("cancel", o) },
    cancellations: {
      useQuery: (_: any, options: any) =>
        query(() => cancellationEntries(records), options),
    },
    list: {
      useQuery: (input: any, options: any) =>
        query(
          () =>
            records.filter(
              r =>
                (!input?.kind || r.kind === input.kind) &&
                (input?.archived ? r.archived : isCurrentDocument(r, records))
            ),
          options
        ),
    },
    detail: {
      useQuery: (input: any, options: any) =>
        query(() => {
          const affair = records.find(r => r.kind === "affaire")!;
          return {
            affair,
            records: records.filter(
              r =>
                r.kind !== "affaire" &&
                (input.view === "cancellations" ||
                  isCurrentDocument(r, records))
            ),
            audit: [],
            summary: computeSummary(affair, records),
          };
        }, options),
    },
    metrics: { useQuery: (_: any, options: any) => query(() => [], options) },
    save: { useMutation: (o: any) => mutation("save", o) },
    archive: { useMutation: (o: any) => mutation("archive", o) },
    validateCommission: { useMutation: (o: any) => mutation("commission", o) },
    addQuoteLines: { useMutation: (o: any) => mutation("articles", o) },
    reviewSubmit: { useMutation: (o: any) => mutation("submit", o) },
    reviewDecide: { useMutation: (o: any) => mutation("decide", o) },
  },
  notifications: {
    status: {
      useQuery: (_: any, options: any) => query(() => undefined, options),
    },
    retry: { useMutation: (o: any) => mutation("retry", o) },
  },
};
