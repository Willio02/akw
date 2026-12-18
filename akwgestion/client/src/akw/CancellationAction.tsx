import { useState } from "react";
import { Ban, Loader2, RefreshCw } from "lucide-react";
import type { AccountView, AkwRecord } from "@shared/akw";
import {
  CANCELLATION_LABELS,
  cancellationReference,
  type CancellationLinkedDocument,
  type CancellationTarget,
} from "@shared/cancellations";
import { trpc } from "@/lib/trpc";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { akwQueryClient } from "./query";

const actionLabels: Record<CancellationTarget, string> = {
  affaire: "l’affaire",
  devis: "le devis",
  commande: "la commande",
  factureClient: "la facture client",
  factureFournisseur: "la facture fournisseur",
  livraison: "la livraison",
  frais: "les frais",
  paiement: "le paiement",
  commission: "la commission",
};

const noticeLabels: Record<CancellationTarget, string> = {
  affaire: "Affaire annulée",
  devis: "Devis annulé",
  commande: "Commande annulée",
  factureClient: "Facture client annulée",
  factureFournisseur: "Facture fournisseur annulée",
  livraison: "Livraison annulée",
  frais: "Frais annulés",
  paiement: "Paiement annulé",
  commission: "Commission annulée",
};

const linkedDocumentsOf = (value: unknown): CancellationLinkedDocument[] =>
  Array.isArray(value) ? (value as CancellationLinkedDocument[]) : [];

export function CancellationNotice({
  record,
  target,
}: {
  record: AkwRecord;
  target: CancellationTarget;
}) {
  const prefix = target === "devis" ? "_quoteCancellation" : "_cancellation";
  const reason = record.data[`${prefix}Reason`];
  if (!reason) return null;
  return (
    <div className="document-cancellation-notice" role="status">
      <strong>{noticeLabels[target]} — conservé dans l’historique</strong>
      <span>Motif : {String(reason)}</span>
      <small>
        {String(record.data[`${prefix}By`] || "Principal")} ·{" "}
        {String(record.data[`${prefix}Date`] || "")}
      </small>
    </div>
  );
}

export function CancellationAction({
  account,
  record,
  target,
  onChanged,
  disabled = false,
}: {
  account: AccountView;
  record: AkwRecord;
  target: CancellationTarget;
  onChanged: () => void;
  /** Désactive l'ouverture, par exemple pendant la sauvegarde d'un formulaire. */
  disabled?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState("");
  const [confirmation, setConfirmation] = useState("");
  const [includeLinked, setIncludeLinked] = useState(false);
  const check = trpc.business.cancellationCheck.useQuery(
    {
      id: record.id,
      version: record.version,
      target,
      includeLinked,
    },
    {
      enabled: open && account.role === "principal",
      staleTime: 0,
      refetchOnWindowFocus: true,
    }
  );
  const cancel = trpc.business.cancel.useMutation({
    onSuccess: () => {
      setOpen(false);
      setReason("");
      setConfirmation("");
      setIncludeLinked(false);
      void akwQueryClient.invalidateQueries();
      onChanged();
    },
  });

  // Keep every hook above this guard: inactive records never expose an action,
  // but opening/closing one must not change the hook order.
  if (
    account.role !== "principal" ||
    record.archived ||
    (target === "devis" && record.data._quoteCancelled === true)
  )
    return null;

  const linkedDocuments = linkedDocumentsOf(check.data?.linkedDocuments);
  const reference =
    check.data?.reference || cancellationReference(record, target);
  const permitted =
    check.data?.allowed &&
    !check.isFetching &&
    !check.error &&
    reason.trim().length >= 3 &&
    confirmation === reference &&
    !cancel.isPending &&
    (!linkedDocuments.length || includeLinked);
  const conflictError = Boolean(cancel.error);

  const openDialog = () => {
    cancel.reset();
    setReason("");
    setConfirmation("");
    setIncludeLinked(false);
    setOpen(true);
  };

  return (
    <span
      className="document-cancellation-action"
      onClick={e => e.stopPropagation()}
      onKeyDown={e => e.stopPropagation()}
    >
      <Button
        type="button"
        size="sm"
        variant="outline"
        className="text-red-700"
        aria-label={`Annuler ${actionLabels[target]} ${reference}`}
        disabled={disabled}
        onClick={openDialog}
      >
        <Ban size={14} /> Annuler {actionLabels[target]}
      </Button>
      <Dialog
        open={open}
        onOpenChange={value => {
          if (!cancel.isPending) setOpen(value);
        }}
      >
        <DialogContent className="cancellation-dialog">
          <DialogHeader>
            <DialogTitle>
              Vérifier puis annuler {actionLabels[target]}
            </DialogTitle>
            <DialogDescription>
              {reference} — le contenu de cette pièce sera conservé uniquement
              dans l’onglet Annulations. Cette action ne récupère aucune copie
              déjà imprimée et n’annule pas silencieusement les pièces liées.
            </DialogDescription>
          </DialogHeader>
          {check.isFetching && (
            <p role="status">
              <Loader2 size={14} className="animate-spin" /> Vérification des
              liens et de la version…
            </p>
          )}
          {check.error && (
            <p role="alert" className="field-error">
              {check.error.message}
            </p>
          )}
          {check.data?.blockers.map((text, i) => (
            <p key={i} className="error-banner" role="alert">
              {text}
            </p>
          ))}
          {check.data?.warnings.map((text, i) => (
            <p key={i} className="notice-card">
              {text}
            </p>
          ))}
          {linkedDocuments.length > 0 && (
            <div className="cancellation-linked-documents">
              <strong>Pièces liées détectées</strong>
              <ul>
                {linkedDocuments.map(document => (
                  <li
                    key={`${document.target}:${document.id}:${document.version}`}
                  >
                    <b>{document.reference}</b> —{" "}
                    {CANCELLATION_LABELS[document.target]}
                  </li>
                ))}
              </ul>
              <label className="cancellation-linked-choice">
                <input
                  type="checkbox"
                  checked={includeLinked}
                  disabled={cancel.isPending || check.isFetching}
                  onChange={event => setIncludeLinked(event.target.checked)}
                />
                <span>Annuler également les pièces liées</span>
              </label>
            </div>
          )}
          {check.data?.allowed && (
            <p className="field-hint">
              Vérification effectuée. Les liens et la version seront contrôlés
              une nouvelle fois au moment de confirmer.
            </p>
          )}
          <label htmlFor={`cancel-reason-${target}-${record.id}`}>
            Raison de l’annulation (obligatoire)
          </label>
          <Textarea
            id={`cancel-reason-${target}-${record.id}`}
            rows={3}
            maxLength={2000}
            value={reason}
            onChange={e => setReason(e.target.value)}
            disabled={cancel.isPending}
            placeholder="Expliquez pourquoi cette pièce est annulée…"
          />
          <label htmlFor={`cancel-reference-${target}-${record.id}`}>
            Recopiez la référence {reference} pour confirmer
          </label>
          <Input
            id={`cancel-reference-${target}-${record.id}`}
            value={confirmation}
            onChange={e => setConfirmation(e.target.value)}
            disabled={cancel.isPending}
            autoComplete="off"
          />
          {cancel.error && (
            <p role="alert" className="field-error">
              {cancel.error.message}
            </p>
          )}
          {conflictError && (
            <Button
              type="button"
              variant="outline"
              disabled={cancel.isPending || check.isFetching}
              onClick={() => void check.refetch()}
            >
              <RefreshCw size={14} /> Revérifier les liens
            </Button>
          )}
          <div className="header-actions">
            <Button
              type="button"
              variant="outline"
              disabled={cancel.isPending}
              onClick={() => setOpen(false)}
            >
              Annuler
            </Button>
            <Button
              type="button"
              variant="destructive"
              disabled={!permitted}
              onClick={() =>
                cancel.mutate({
                  id: record.id,
                  version: record.version,
                  target,
                  reason: reason.trim(),
                  confirmationReference: confirmation,
                  includeLinked,
                  linkedVersions: includeLinked
                    ? linkedDocuments.map(document => ({
                        id: document.id,
                        version: document.version,
                      }))
                    : [],
                })
              }
            >
              {cancel.isPending ? "Annulation…" : "Confirmer l’annulation"}
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </span>
  );
}
