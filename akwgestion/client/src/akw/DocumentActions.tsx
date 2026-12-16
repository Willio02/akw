import { useEffect, useState } from "react";
import { Check, FileOutput, Send, X } from "lucide-react";
import { Link } from "wouter";
import { REVIEW_LABELS, reviewState } from "@shared/documents";
import { canWriteKind, type AccountView, type AkwRecord } from "@shared/akw";
import {
  cancellationTargetForKind,
  isActiveRecord,
} from "@shared/cancellations";
import { NOTIFICATION_LABELS } from "@shared/notifications";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { trpc } from "@/lib/trpc";
import { akwQueryClient } from "./query";
import "./DocumentActions.css";
import { VatChoice } from "./VatChoice";
import { CancellationAction, CancellationNotice } from "./CancellationAction";

const reviewKinds = new Set(["affaire", "factureClient", "factureFournisseur"]);

const textValue = (value: unknown) =>
  value == null || value === "" ? "" : String(value);

const mutationError = (error: unknown) => {
  const message = (error as { message?: string } | null)?.message;
  return (
    message || "Une erreur est survenue. Rechargez les données puis réessayez."
  );
};

const reviewName = (record: AkwRecord) =>
  textValue(record.data._reviewBy) || textValue(record.data._reviewSubmittedBy);

const reviewDate = (record: AkwRecord) =>
  textValue(record.data._reviewDate) ||
  textValue(record.data._reviewSubmittedDate);

function isClientDelivery(record: AkwRecord) {
  if (record.kind !== "livraison") return false;
  const flow = textValue(record.data.flow);
  const status = textValue(record.data.status);
  return (
    (flow === "Livraison client" || flow === "Prestation réalisée") &&
    Boolean(textValue(record.data.date)) &&
    status !== "Annulé" &&
    status !== "Prévu"
  );
}

function printPath(record: AkwRecord) {
  if (record.kind === "affaire") return `/impression/devis/${record.id}`;
  if (record.kind === "factureClient")
    return `/impression/facture/${record.id}`;
  if (
    record.kind === "commande" &&
    record.data.type === "Client" &&
    !record.archived
  )
    return `/impression/commande/${record.id}`;
  if (isClientDelivery(record)) return `/impression/livraison/${record.id}`;
  return null;
}

export function DocumentActions({
  account,
  record,
  onChanged,
  quoteHT,
}: {
  account: AccountView;
  record: AkwRecord;
  onChanged: () => void;
  quoteHT?: number;
}) {
  const state = reviewKinds.has(record.kind) ? reviewState(record) : null;
  const activeRecord = isActiveRecord(record) && state !== "cancelled";
  const cancellationTarget =
    record.kind === "affaire" ? "devis" : cancellationTargetForKind(record.kind);
  const storedRate = record.data.quoteVatRate;
  const existingRate =
    typeof storedRate === "number" &&
    Number.isFinite(storedRate) &&
    storedRate >= 0 &&
    storedRate <= 100
      ? storedRate
      : null;
  const [quoteRate, setQuoteRate] = useState<number | null>(existingRate);
  useEffect(() => {
    setQuoteRate(existingRate);
  }, [record.id, record.version, existingRate]);
  const [rejecting, setRejecting] = useState(false);
  const [reason, setReason] = useState("");
  const submit = trpc.business.reviewSubmit.useMutation({
    onSuccess: () => {
      void akwQueryClient.invalidateQueries();
      onChanged();
    },
  });
  const decide = trpc.business.reviewDecide.useMutation({
    onSuccess: () => {
      setRejecting(false);
      setReason("");
      void akwQueryClient.invalidateQueries();
      onChanged();
    },
  });
  const write =
    !record.archived &&
    reviewKinds.has(record.kind) &&
    canWriteKind(account, record.kind);
  const print =
    !isActiveRecord(record) ||
    state === "cancelled" ||
    record.kind === "factureFournisseur"
      ? null
      : printPath(record);
  const pending = submit.isPending || decide.isPending;
  const name = reviewName(record);
  const date = reviewDate(record);
  const submittedBy = textValue(record.data._reviewSubmittedBy);
  const submittedDate = textValue(record.data._reviewSubmittedDate);
  const refusalReason = textValue(record.data._reviewReason);
  const notification = trpc.notifications.status.useQuery(
    { recordId: record.id },
    {
      enabled:
        activeRecord && reviewKinds.has(record.kind) && Boolean(submittedDate),
      refetchInterval: 15000,
    }
  );
  const retryNotification = trpc.notifications.retry.useMutation({
    onSuccess: () => {
      void notification.refetch();
    },
  });
  if (!activeRecord) return null;
  const canSubmit = write && (state === "draft" || state === "rejected");
  const canDecide =
    !record.archived && account.role === "principal" && state === "pending";

  const submitDocument = () => {
    if (
      !canSubmit ||
      pending ||
      (record.kind === "affaire" && quoteRate === null)
    )
      return;
    submit.mutate({
      id: record.id,
      version: record.version,
      ...(record.kind === "affaire" && (quoteRate === 0 || quoteRate === 18)
        ? { quoteVatRate: quoteRate }
        : {}),
    });
  };

  const decideDocument = (decision: "approved" | "rejected") => {
    if (decision === "approved") {
      if (
        !window.confirm(
          record.kind === "affaire"
            ? `Confirmer la validation de ${record.reference} et créer ou rattacher automatiquement sa commande client ?`
            : `Confirmer la validation de ${record.reference} ?`
        )
      )
        return;
      decide.mutate({ id: record.id, version: record.version, decision });
      return;
    }
    if (!reason.trim()) return;
    if (!window.confirm(`Refuser ${record.reference} ?`)) return;
    decide.mutate({
      id: record.id,
      version: record.version,
      decision,
      reason: reason.trim(),
    });
  };

  return (
    <div
      className="document-actions header-actions"
      onClick={event => event.stopPropagation()}
      onKeyDown={event => event.stopPropagation()}
    >
      {cancellationTarget && (
        <>
          <CancellationNotice
            record={record}
            target={cancellationTarget}
          />
          <CancellationAction
            account={account}
            record={record}
            target={cancellationTarget}
            onChanged={onChanged}
          />
        </>
      )}
      {state && (
        <div className="document-review-summary">
          <span className={`document-review-state document-review-${state}`}>
            {REVIEW_LABELS[state]}
          </span>
          {state === "pending" && (submittedBy || submittedDate) && (
            <small>
              Soumis{submittedBy ? ` par ${submittedBy}` : ""}
              {submittedDate ? ` · ${submittedDate}` : ""}
            </small>
          )}
          {(state === "approved" || state === "rejected") && (name || date) && (
            <small>
              {state === "approved" ? "Décision" : "Refus"}
              {name ? ` par ${name}` : ""}
              {date ? ` · ${date}` : ""}
            </small>
          )}
          {state === "rejected" && refusalReason && (
            <small className="document-review-reason">
              Motif : {refusalReason}
            </small>
          )}
          {notification.data && (
            <small role="status" title={notification.data.message || undefined}>
              {NOTIFICATION_LABELS[notification.data.status]}
              {notification.data.status === "accepted"
                ? " · réception non confirmée"
                : ""}
              {notification.data.status === "failed" ||
              notification.data.status === "uncertain"
                ? ` · ${notification.data.message}`
                : ""}
            </small>
          )}
          {notification.error && submittedDate && (
            <small role="status">
              État de notification indisponible ; la soumission est conservée.
            </small>
          )}
          {account.role === "principal" &&
            state === "pending" &&
            notification.data?.canRetry && (
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={retryNotification.isPending}
                onClick={() => {
                  const row = notification.data!;
                  const uncertain = row.status === "uncertain";
                  if (
                    !window.confirm(
                      uncertain
                        ? "L’e-mail a peut-être déjà été envoyé. Reprendre peut créer un doublon. Continuer ?"
                        : "Reprendre uniquement la notification e-mail, sans soumettre à nouveau le document ?"
                    )
                  )
                    return;
                  retryNotification.mutate({
                    id: row.id,
                    confirmUncertain: uncertain,
                  });
                }}
              >
                {retryNotification.isPending
                  ? "Reprise…"
                  : "Reprendre l’e-mail"}
              </Button>
            )}
        </div>
      )}

      {canSubmit && record.kind === "affaire" && (
        <div className="document-quote-preparation">
          <VatChoice
            fieldKey="quoteVatRate"
            inputId={`submit-quote-vat-${record.id}`}
            value={quoteRate}
            onChange={setQuoteRate}
            required
            readOnly={pending}
            amountHT={quoteHT ?? null}
          />
          <small className="field-hint">
            Ce choix sera enregistré avec la soumission. Le principal devra
            ensuite confirmer le devis complet.
          </small>
          <small className="field-hint">
            La confirmation créera la commande client rattachée à cette affaire,
            ou conservera celle qui existe déjà.
          </small>
          {quoteRate === null && (
            <small role="status" className="field-hint">
              Choisissez TVA Oui (18 %) ou Non (0 %) avant de soumettre.
            </small>
          )}
        </div>
      )}

      {canSubmit && (
        <Button
          type="button"
          size="sm"
          variant="outline"
          onClick={submitDocument}
          disabled={
            pending || (record.kind === "affaire" && quoteRate === null)
          }
          title="Envoyer au principal pour validation explicite"
        >
          <Send size={14} /> {pending ? "Envoi…" : "Soumettre"}
        </Button>
      )}

      {canDecide && (
        <div className="document-review-controls header-actions">
          <Button
            type="button"
            size="sm"
            onClick={() => decideDocument("approved")}
            disabled={pending}
            title={
              record.kind === "affaire"
                ? "Confirmer le devis et rattacher sa commande client"
                : undefined
            }
          >
            <Check size={14} />{" "}
            {decide.isPending ? "Confirmation…" : "Confirmer"}
          </Button>
          <Button
            type="button"
            size="sm"
            variant="outline"
            className="document-reject-button"
            onClick={() => setRejecting(value => !value)}
            disabled={pending}
          >
            <X size={14} /> Refuser
          </Button>
        </div>
      )}

      {rejecting && canDecide && (
        <div className="document-reject-form form-stack">
          <label htmlFor={`reject-reason-${record.id}`}>Motif du refus</label>
          <Textarea
            id={`reject-reason-${record.id}`}
            rows={3}
            required
            maxLength={2000}
            value={reason}
            onChange={event => setReason(event.target.value)}
            placeholder="Expliquez la correction attendue…"
          />
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() => decideDocument("rejected")}
            disabled={pending || !reason.trim()}
          >
            Enregistrer le refus
          </Button>
        </div>
      )}

      {record.kind === "affaire" &&
        state === "approved" &&
        record.data._reviewCommandArchived !== true &&
        textValue(record.data._reviewCommandReference) && (
          <div className="document-quote-preparation" role="status">
            <strong>
              Commande client rattachée :{" "}
              {textValue(record.data._reviewCommandReference)}
            </strong>
            <small className="field-hint">
              {record.data._reviewCommandCreated === true
                ? "Créée automatiquement à la confirmation du devis."
                : "Commande existante conservée, sans doublon ni réécriture."}
            </small>
            <Link
              className="text-link"
              href={`/journaux/commande?affaire=${encodeURIComponent(record.id)}`}
            >
              Voir la commande rattachée
            </Link>
          </div>
        )}

      {print ? (
        state === "approved" ||
        record.kind === "livraison" ||
        record.kind === "commande" ? (
          <Link
            className="document-print-link text-link"
            href={print}
            target="_blank"
            rel="noopener noreferrer"
            aria-label={
              record.kind === "commande"
                ? `Imprimer la commande ${record.reference}`
                : undefined
            }
            title="Ouvrir la page d’impression dans un nouvel onglet"
          >
            <FileOutput size={14} /> Imprimer / PDF
          </Link>
        ) : (
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled
            title="L’impression sera disponible après confirmation du principal"
          >
            <FileOutput size={14} /> Imprimer / PDF
          </Button>
        )
      ) : record.kind === "factureFournisseur" ? (
        <small className="document-print-note">
          Facture fournisseur non imprimable côté client
        </small>
      ) : record.kind === "commande" && record.data.type === "Fournisseur" ? (
        <small className="document-print-note">
          Commande fournisseur non imprimable côté client
        </small>
      ) : record.kind === "livraison" ? (
        <Button
          type="button"
          size="sm"
          variant="outline"
          disabled
          title="Un BL client exige une livraison ou prestation réelle, datée et non annulée"
        >
          <FileOutput size={14} /> Imprimer / PDF
        </Button>
      ) : null}

      {(submit.error || decide.error || retryNotification.error) && (
        <div className="document-action-error error-banner" role="alert">
          {mutationError(
            submit.error || decide.error || retryNotification.error
          )}
        </div>
      )}
    </div>
  );
}
