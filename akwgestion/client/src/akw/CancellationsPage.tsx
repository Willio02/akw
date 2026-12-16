import { useMemo, useState } from "react";
import {
  Archive,
  ChevronRight,
  Eye,
  Filter,
  Search,
  ShieldAlert,
  X,
} from "lucide-react";
import { Link } from "wouter";
import type { AccountView } from "@shared/akw";
import type {
  CancellationEntry,
  CancellationTarget,
} from "@shared/cancellations";
import { CANCELLATION_LABELS } from "@shared/cancellations";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { trpc } from "@/lib/trpc";
import { cn } from "@/lib/utils";
import { PageFrame, PageHeader } from "./pages";
import { QuoteArticles } from "./QuoteArticles";
import { RecordForm } from "./forms";
import { frenchDate, recordLabel } from "./types";
import "./CancellationsPage.css";

const targetLabels: Record<"all" | CancellationTarget, string> = {
  all: "Tous les types",
  affaire: "Affaires",
  devis: "Devis",
  commande: "Commandes",
  factureClient: "Factures clients",
  factureFournisseur: "Factures fournisseurs",
  livraison: "Livraisons",
  frais: "Frais",
  paiement: "Paiements",
  commission: "Commissions",
};

const historyLabels: Record<CancellationTarget, string> = {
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

const display = (value: string | null | undefined) =>
  value && value.trim() ? value : "Non renseigné";

function LoadingState() {
  return (
    <div className="cancellations-loading">Chargement de l’historique…</div>
  );
}

function ErrorState({ error }: { error: unknown }) {
  const message = (error as { message?: string } | null)?.message;
  return (
    <div className="cancellations-error" role="alert">
      <ShieldAlert size={18} />
      <span>{message || "L’historique des annulations est indisponible."}</span>
    </div>
  );
}

function EmptyState({ filtered }: { filtered: boolean }) {
  return (
    <div className="cancellations-empty">
      <div className="cancellations-empty-icon">
        <Archive size={20} />
      </div>
      <h2>{filtered ? "Aucun résultat" : "Aucune annulation"}</h2>
      <p>
        {filtered
          ? "Modifiez la recherche ou le type sélectionné pour retrouver une pièce."
          : "Les pièces annulées seront conservées ici, sans être effacées."}
      </p>
    </div>
  );
}

function ConsultationModal({
  entry,
  onClose,
}: {
  entry: CancellationEntry;
  onClose: () => void;
}) {
  const needsAffairDetail = Boolean(
    entry.target === "affaire" || entry.target === "devis"
      ? entry.record.id
      : entry.affairId
  );
  const detailId =
    entry.target === "affaire" || entry.target === "devis"
      ? entry.record.id
      : entry.affairId || entry.record.id;
  const detail = trpc.business.detail.useQuery(
    { id: detailId, view: "cancellations" },
    { enabled: needsAffairDetail, refetchInterval: 30000 }
  );
  const linkedRecords = detail.data
    ? [
        ...(detail.data.affair && detail.data.affair.id !== entry.record.id
          ? [detail.data.affair]
          : []),
        ...detail.data.records.filter(record => record.id !== entry.record.id),
        entry.record,
      ]
    : [entry.record];
  const affair =
    entry.target === "affaire" || entry.target === "devis"
      ? detail.data?.affair || entry.record
      : detail.data?.affair;

  return (
    <div className="cancellations-modal" role="dialog" aria-modal="true">
      <button
        className="cancellations-modal-scrim"
        aria-label="Fermer"
        onClick={onClose}
      />
      <div className="cancellations-modal-card">
        <button
          className="cancellations-modal-close"
          aria-label="Fermer"
          onClick={onClose}
        >
          <X size={18} />
        </button>
        <div className="cancellations-modal-heading">
          <span className="eyebrow">CONSULTATION HISTORIQUE</span>
          <h2>{entry.reference}</h2>
          <p>
            {historyLabels[entry.target]} — cette pièce est conservée en lecture
            seule dans l’historique.
          </p>
        </div>
        <div className="cancellations-history-summary">
          <div>
            <span>Motif</span>
            <strong>{display(entry.reason)}</strong>
          </div>
          <div>
            <span>Auteur</span>
            <strong>{display(entry.actor)}</strong>
          </div>
          <div>
            <span>Date</span>
            <strong>
              {entry.date ? frenchDate(entry.date) : "Non renseigné"}
            </strong>
          </div>
        </div>
        {detail.error && <ErrorState error={detail.error} />}
        {detail.isLoading && needsAffairDetail ? (
          <LoadingState />
        ) : (
          <>
            <RecordForm
              kind={entry.record.kind}
              record={entry.record}
              affairId={entry.affairId || undefined}
              linkedRecords={linkedRecords}
              readOnly
              onCancel={onClose}
            />
            {affair && (entry.target === "affaire" || entry.target === "devis") && (
              <div className="cancellations-detail-content">
                <div className="cancellations-detail-note">
                  <strong>
                    {entry.target === "devis"
                      ? "Contenu sauvegardé du devis"
                      : "Contenu sauvegardé de l’affaire"}
                  </strong>
                  <span>
                    Les articles affichés proviennent du dossier conservé ;
                    aucune impression ni modification n’est disponible ici.
                  </span>
                </div>
                {detail.data ? (
                  <QuoteArticles
                    affair={affair}
                    lines={detail.data.records}
                    includeArchived
                  />
                ) : null}
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}

export function CancellationsPage({
  account,
  onLogout,
}: {
  account: AccountView;
  onLogout: () => void;
}) {
  const [search, setSearch] = useState("");
  const [target, setTarget] = useState<"all" | CancellationTarget>("all");
  const [selected, setSelected] = useState<CancellationEntry | null>(null);
  const cancellations = trpc.business.cancellations.useQuery(undefined, {
    refetchInterval: 30000,
  });
  const entries = (cancellations.data || []) as CancellationEntry[];
  const normalizedSearch = search.trim().toLowerCase();
  const visible = useMemo(
    () =>
      entries.filter(entry => {
        const haystack = [
          entry.reference,
          entry.party,
          entry.subject,
          entry.reason,
          entry.affairReference,
        ]
          .filter(Boolean)
          .join(" ")
          .toLowerCase();
        return (
          (target === "all" || entry.target === target) &&
          (!normalizedSearch || haystack.includes(normalizedSearch))
        );
      }),
    [entries, normalizedSearch, target]
  );

  return (
    <PageFrame account={account} onLogout={onLogout}>
      <PageHeader
        eyebrow="HISTORIQUE"
        title="Annulations"
        description="Toutes les pièces annulées — affaires, devis, commandes et documents financiers — sont conservées ici avec leur contenu, motif et trace."
      />
      <section className="panel cancellations-panel">
        <div className="toolbar cancellations-toolbar">
          <div className="searchbox cancellations-search">
            <Search size={17} />
            <Input
              aria-label="Rechercher dans les annulations"
              value={search}
              onChange={event => setSearch(event.target.value)}
              placeholder="Rechercher une référence, un client, un motif…"
            />
          </div>
          <div className="filterbox cancellations-filter">
            <Filter size={15} />
            <select
              aria-label="Type d’annulation"
              value={target}
              onChange={event =>
                setTarget(event.target.value as "all" | CancellationTarget)
              }
            >
              {Object.entries(targetLabels).map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </select>
          </div>
          <span className="toolbar-count" aria-live="polite">
            {visible.length} pièce{visible.length === 1 ? "" : "s"}
          </span>
        </div>
        {cancellations.error ? (
          <ErrorState error={cancellations.error} />
        ) : cancellations.isLoading ? (
          <LoadingState />
        ) : visible.length === 0 ? (
          <EmptyState filtered={entries.length > 0} />
        ) : (
          <div
            className="cancellations-table"
            role="table"
            aria-label="Registre des annulations"
          >
            <div className="cancellations-row cancellations-head" role="row">
              <span>Référence / type</span>
              <span>Affaire</span>
              <span>Client / objet</span>
              <span>Motif</span>
              <span>Auteur / date</span>
              <span />
            </div>
            {visible.map(entry => (
              <div className="cancellations-row" role="row" key={entry.key}>
                <span className="cancellations-reference" role="cell">
                  <b>{entry.reference}</b>
                  <small>{targetLabels[entry.target]}</small>
                </span>
                <span className="cancellations-affair" role="cell">
                  {entry.affairId && entry.affairReference ? (
                    <Link href={`/affaires/${entry.affairId}`}>
                      {entry.affairReference} <ChevronRight size={13} />
                    </Link>
                  ) : (
                    <span>{display(entry.affairReference)}</span>
                  )}
                </span>
                <span className="cancellations-party" role="cell">
                  <b>{display(entry.party)}</b>
                  <small>{display(entry.subject)}</small>
                </span>
                <span className="cancellations-reason" role="cell">
                  {display(entry.reason)}
                </span>
                <span className="cancellations-meta" role="cell">
                  <b>{display(entry.actor)}</b>
                  <small>
                    {entry.date ? frenchDate(entry.date) : "Non renseigné"}
                  </small>
                </span>
                <span className="cancellations-actions" role="cell">
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    aria-label={`Consulter ${entry.reference}`}
                    onClick={() => setSelected(entry)}
                  >
                    <Eye size={14} /> Consulter
                  </Button>
                </span>
              </div>
            ))}
          </div>
        )}
      </section>
      {selected && (
        <ConsultationModal entry={selected} onClose={() => setSelected(null)} />
      )}
    </PageFrame>
  );
}
