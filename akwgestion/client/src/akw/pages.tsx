import { useEffect, useMemo, useState } from "react";
import { Link, useLocation } from "wouter";
import {
  Archive,
  ArrowUpRight,
  Check,
  ChevronRight,
  Download,
  FileCheck2,
  Filter,
  Gauge,
  History,
  Loader2,
  Plus,
  Search,
  ShieldAlert,
  SlidersHorizontal,
  UsersRound,
  WalletCards,
  X,
} from "lucide-react";
import {
  FINANCE_KINDS,
  KIND_LABELS,
  ROLE_LABELS,
  canReadFinance,
  canWriteKind,
  type AccountView,
  type AkwRecord,
  type AffairDetail,
  type DashboardResult,
  type RecordKind,
  type RecordMetric,
} from "@shared/akw";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { trpc } from "@/lib/trpc";
import { cn } from "@/lib/utils";
import { AppShell } from "./layout";
import { DocumentActions } from "./DocumentActions";
import { CancellationAction } from "./CancellationAction";
import { ReviewNotificationSettings } from "./ReviewNotificationSettings";
import { QuoteArticles, AddQuoteArticlesForm } from "./QuoteArticles";
import { PasswordChange, RecordForm } from "./forms";
import { akwQueryClient } from "./query";
import { frenchDate, isNotFound, money, recordLabel } from "./types";
import {
  cancellationTargetForKind,
  isActiveRecord,
  isCurrentDocument,
} from "@shared/cancellations";
import StandardNotFound from "@/pages/NotFound";

const api = trpc;
const invalidate = () => akwQueryClient.invalidateQueries();
const uuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const isUuid = (value: string) => uuidPattern.test(value);
const errorText = (
  error: unknown,
  fallback = "Une erreur est survenue. Vos saisies sont conservées."
) => {
  const message = (error as { message?: string } | null)?.message;
  if (!message) return fallback;
  if (/version|conflict|concurrent/i.test(message))
    return "Cette fiche a été modifiée par un autre membre. Rechargez les données puis recommencez avec la dernière version.";
  return message;
};

export function PageFrame({
  account,
  onLogout,
  children,
}: {
  account: AccountView;
  onLogout: () => void;
  children: React.ReactNode;
}) {
  return (
    <AppShell account={account} onLogout={onLogout}>
      {children}
    </AppShell>
  );
}
export function PageHeader({
  eyebrow,
  title,
  description,
  action,
}: {
  eyebrow: string;
  title: string;
  description?: string;
  action?: React.ReactNode;
}) {
  return (
    <div className="page-header">
      <div>
        <span className="eyebrow">{eyebrow}</span>
        <h1>{title}</h1>
        {description && <p>{description}</p>}
      </div>
      {action && <div className="page-header-action">{action}</div>}
    </div>
  );
}
function LoadingState({
  label = "Chargement des données…",
}: {
  label?: string;
}) {
  return (
    <div className="loading-state">
      <Loader2 className="animate-spin" size={19} /> {label}
    </div>
  );
}
function EmptyState({
  title,
  text,
  action,
}: {
  title: string;
  text: string;
  action?: React.ReactNode;
}) {
  return (
    <div className="empty-state">
      <div className="empty-icon">
        <FileCheck2 size={20} />
      </div>
      <h3>{title}</h3>
      <p>{text}</p>
      {action}
    </div>
  );
}
function ApiError({ error }: { error: unknown }) {
  return (
    <div className="error-banner">
      <ShieldAlert size={18} />
      <span>{errorText(error)}</span>
    </div>
  );
}
function MetricCard({
  label,
  value,
  note,
  tone = "default",
}: {
  label: string;
  value: string;
  note?: string;
  tone?: "default" | "teal" | "amber" | "red";
}) {
  return (
    <div className={cn("metric-card", `metric-${tone}`)}>
      <span>{label}</span>
      <strong>{value}</strong>
      {note && <small>{note}</small>}
    </div>
  );
}
function StatusBadge({ value }: { value: string }) {
  return (
    <span className="status-badge">
      <span />
      {value || "Sans statut"}
    </span>
  );
}
function Modal({
  children,
  onClose,
}: {
  children: React.ReactNode;
  onClose: () => void;
}) {
  return (
    <div className="modal-layer" role="dialog" aria-modal="true">
      <button className="modal-scrim" aria-label="Fermer" onClick={onClose} />
      <div className="modal-card">
        <button className="modal-close" onClick={onClose} aria-label="Fermer">
          <X size={18} />
        </button>
        {children}
      </div>
    </div>
  );
}

export function DashboardPage({
  account,
  onLogout,
}: {
  account: AccountView;
  onLogout: () => void;
}) {
  const dashboard = api.business.dashboard.useQuery(undefined, {
    refetchInterval: 30000,
  });
  const exportQuery = api.business.export.useQuery(undefined, {
    enabled: false,
  });
  const data = dashboard.data as DashboardResult | undefined;
  const download = async () => {
    const response = await exportQuery.refetch();
    if (!response.data) return;
    const blob = new Blob([response.data.data], {
      type: "application/json;charset=utf-8",
    });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = response.data.filename || "akw-gestion-export.json";
    anchor.click();
    URL.revokeObjectURL(url);
  };
  const revenueLabel =
    data?.totals.revenueHT == null ? "Devis HT estimés" : "CA HT réel";
  return (
    <PageFrame account={account} onLogout={onLogout}>
      <PageHeader
        eyebrow="VUE D’ENSEMBLE"
        title="Tableau de bord"
        description="Un aperçu provisoire des affaires ouvertes et des flux saisis."
        action={
          account.role === "principal" && (
            <Button
              variant="outline"
              onClick={download}
              disabled={exportQuery.isFetching}
            >
              <Download size={16} /> Exporter les données
            </Button>
          )
        }
      />
      {dashboard.isLoading ? (
        <LoadingState />
      ) : dashboard.error ? (
        <ApiError error={dashboard.error} />
      ) : data ? (
        <>
          <div className="metric-grid">
            <MetricCard
              label="Affaires suivies"
              value={String(data.totals.count)}
              note={`${data.totals.open} ouvertes`}
            />
            <MetricCard
              label={revenueLabel}
              value={money(data.totals.revenueHT ?? data.totals.quoteHT)}
              note={
                data.totals.revenueHT == null
                  ? "Calcul serveur, pièces financières masquées"
                  : "Factures client HT"
              }
              tone="teal"
            />
            <MetricCard
              label="Marge après commission"
              value={money(data.totals.marginAfter)}
              note="Calcul serveur, provisoire"
              tone="teal"
            />
            <MetricCard
              label="Créances clients"
              value={money(data.totals.clientDue)}
              note="Pièces et règlements saisis"
              tone="amber"
            />
            <MetricCard
              label="Dettes fournisseurs"
              value={money(data.totals.supplierDue)}
              note="À rapprocher des pièces"
            />
            <MetricCard
              label="Trésorerie réelle"
              value={money(data.totals.cashFlow)}
              note="Mouvements enregistrés"
              tone="amber"
            />
          </div>
          <div className="dashboard-grid">
            <section className="panel">
              <div className="panel-heading">
                <div>
                  <span className="eyebrow">PORTFOLIO</span>
                  <h2>Affaires à surveiller</h2>
                </div>
                <Link href="/affaires" className="text-link">
                  Voir toutes <ArrowUpRight size={15} />
                </Link>
              </div>
              {data.affairs.length === 0 ? (
                <EmptyState
                  title="Aucune affaire enregistrée"
                  text="Créez la première affaire depuis le registre pour commencer le suivi partagé."
                  action={
                    canWriteKind(account, "affaire") && (
                      <Link href="/affaires" className="button-link">
                        <Plus size={15} /> Créer une affaire
                      </Link>
                    )
                  }
                />
              ) : (
                <div className="dashboard-affairs">
                  {data.affairs.slice(0, 6).map(affair => (
                    <Link
                      href={`/affaires/${affair.id}`}
                      className="affair-line"
                      key={affair.id}
                    >
                      <span className="affair-code">{affair.reference}</span>
                      <span className="affair-main">
                        <b>{affair.client || "Client non renseigné"}</b>
                        <small>{affair.subject}</small>
                      </span>
                      <StatusBadge value={affair.stage} />
                      <span className="affair-amount">
                        {money(affair.revenueHT ?? affair.quoteHT)}
                      </span>
                      <ChevronRight size={16} />
                    </Link>
                  ))}
                </div>
              )}
            </section>
            <section className="panel">
              <div className="panel-heading">
                <div>
                  <span className="eyebrow">ALERTES</span>
                  <h2>Points à vérifier</h2>
                </div>
                <Gauge size={19} className="text-muted-foreground" />
              </div>
              {data.alerts.length === 0 ? (
                <div className="quiet-state">
                  <Check size={19} /> Aucun point de vigilance signalé.
                </div>
              ) : (
                <div className="alert-list">
                  {data.alerts.slice(0, 8).map(alert => (
                    <Link
                      href={`/affaires/${alert.affairId}`}
                      className="alert-line"
                      key={`${alert.affairId}-${alert.message}`}
                    >
                      <span className="alert-marker" />
                      <span>
                        <b>{alert.reference}</b>
                        {alert.message}
                      </span>
                      <ChevronRight size={15} />
                    </Link>
                  ))}
                </div>
              )}
            </section>
          </div>
          <section className="panel">
            <div className="panel-heading">
              <div>
                <span className="eyebrow">LECTURE FINANCIÈRE</span>
                <h2>Répartition par activité</h2>
              </div>
              <span className="panel-caption">Calculée par le serveur</span>
            </div>
            {data.activities.length ? (
              <div className="activity-table">
                <div className="activity-row activity-head">
                  <span>Activité</span>
                  <span>Affaires</span>
                  <span>{revenueLabel}</span>
                  <span>Marge après commission</span>
                </div>
                {data.activities.map(activity => (
                  <div className="activity-row" key={activity.activity}>
                    <b>{activity.activity}</b>
                    <span>{activity.count}</span>
                    <span>{money(activity.revenueHT)}</span>
                    <span className="numeric">
                      {money(activity.marginAfter)}
                    </span>
                  </div>
                ))}
              </div>
            ) : (
              <EmptyState
                title="Pas encore de ventilation"
                text="Les activités apparaîtront avec les affaires enregistrées."
              />
            )}
          </section>
        </>
      ) : null}
    </PageFrame>
  );
}

export function AffairsPage({
  account,
  onLogout,
}: {
  account: AccountView;
  onLogout: () => void;
}) {
  const [search, setSearch] = useState("");
  const [stage, setStage] = useState("");
  const [creating, setCreating] = useState(false);
  const [formError, setFormError] = useState("");
  const list = api.business.list.useQuery(
    { kind: "affaire", archived: false },
    { refetchInterval: 30000 }
  );
  const dashboard = api.business.dashboard.useQuery(undefined, {
    refetchInterval: 30000,
  });
  const save = api.business.save.useMutation({
    onSuccess: () => {
      setCreating(false);
      setFormError("");
      invalidate();
      list.refetch();
      dashboard.refetch();
    },
  });
  const allRecords = list.data || [];
  const records = allRecords.filter(record =>
    isCurrentDocument(record, allRecords)
  );
  const summaryById = useMemo(
    () =>
      new Map(
        (dashboard.data?.affairs || []).map(summary => [summary.id, summary])
      ),
    [dashboard.data]
  );
  const filtered = records.filter(record => {
    const data = record.data || {};
    const haystack =
      `${record.reference} ${data.client || ""} ${data.subject || ""}`.toLowerCase();
    return (
      (!search || haystack.includes(search.toLowerCase())) &&
      (!stage || data.stage === stage)
    );
  });
  const amountLabel =
    account.role === "operations" ? "Devis HT estimés" : "CA HT réel / devis";
  return (
    <PageFrame account={account} onLogout={onLogout}>
      <PageHeader
        eyebrow="REGISTRE COMMERCIAL"
        title="Affaires"
        description="Chaque affaire est le point d’ancrage des opérations, pièces et règlements."
        action={
          canWriteKind(account, "affaire") && (
            <Button
              onClick={() => {
                setFormError("");
                setCreating(true);
              }}
            >
              <Plus size={16} /> Créer une affaire
            </Button>
          )
        }
      />
      {list.error && <ApiError error={list.error} />}
      {dashboard.error && <ApiError error={dashboard.error} />}
      <section className="panel">
        <div className="toolbar">
          <div className="searchbox">
            <Search size={17} />
            <Input
              value={search}
              onChange={e => setSearch(e.target.value)}
              placeholder="Rechercher une référence, un client…"
            />
          </div>
          <div className="filterbox">
            <Filter size={15} />
            <select value={stage} onChange={e => setStage(e.target.value)}>
              <option value="">Toutes les étapes</option>
              {[
                "Demande reçue",
                "Consultation fournisseurs",
                "Chiffrage",
                "Devis envoyé",
                "Commande reçue",
                "Livraison en cours",
                "Facturé",
                "Clôturé",
                "Perdu",
                "Annulé",
              ].map(item => (
                <option key={item}>{item}</option>
              ))}
            </select>
          </div>
          <span className="toolbar-count">
            {filtered.length} affaire{filtered.length > 1 ? "s" : ""}
          </span>
          <Link className="text-link" href="/annulations">
            Voir les annulations <ArrowUpRight size={15} />
          </Link>
        </div>
        {list.isLoading || dashboard.isLoading ? (
          <LoadingState />
        ) : filtered.length === 0 ? (
          <EmptyState
            title={records.length ? "Aucun résultat" : "Le registre est vide"}
            text={
              records.length
                ? "Modifiez les filtres pour retrouver une affaire."
                : "Aucune donnée de démonstration n’est préchargée. Créez une affaire réelle pour commencer."
            }
          />
        ) : (
          <div className="affairs-table">
            <div className="affair-table-row affair-table-head">
              <span>Référence</span>
              <span>Client / objet</span>
              <span>Étape</span>
              <span>{amountLabel}</span>
              <span>Après commission</span>
              <span />
            </div>
            {filtered.map(record => {
              const d = record.data || {};
              const summary = summaryById.get(record.id);
              return (
                <Link
                  key={record.id}
                  href={`/affaires/${record.id}`}
                  className="affair-table-row"
                >
                  <span className="reference-cell">
                    <b>{record.reference}</b>
                    <small>Maj. {frenchDate(record.updatedAt)}</small>
                  </span>
                  <span className="client-cell">
                    <b>{String(d.client || "Client non renseigné")}</b>
                    <small>{String(d.subject || "Objet non renseigné")}</small>
                    {record.archived && (
                      <small>Annulée / archivée — consulter l’historique</small>
                    )}
                  </span>
                  <StatusBadge value={String(d.stage || "—")} />
                  <span className="numeric">
                    {money(
                      account.role === "operations"
                        ? summary?.quoteHT
                        : (summary?.revenueHT ?? summary?.quoteHT)
                    )}
                  </span>
                  <span className="numeric">{money(summary?.marginAfter)}</span>
                  <ChevronRight size={16} />
                </Link>
              );
            })}
          </div>
        )}
      </section>
      {creating && (
        <Modal onClose={() => setCreating(false)}>
          <RecordForm
            kind="affaire"
            linkedRecords={records}
            onCancel={() => setCreating(false)}
            pending={save.isPending}
            error={
              formError || (save.error ? errorText(save.error) : undefined)
            }
            onSubmit={payload => {
              setFormError("");
              save.mutate({ kind: "affaire", ...payload });
            }}
          />
        </Modal>
      )}
    </PageFrame>
  );
}

const detailCreationKinds: RecordKind[] = [
  "cotation",
  "chiffrage",
  "commande",
  "livraison",
  "factureClient",
  "factureFournisseur",
  "frais",
  "paiement",
  "commission",
];

export function AffairDetailPage({
  account,
  onLogout,
  id,
}: {
  account: AccountView;
  onLogout: () => void;
  id: string;
}) {
  const detail = api.business.detail.useQuery(
    { id, view: "active" },
    { refetchInterval: 30000 }
  );
  const [editing, setEditing] = useState<AkwRecord | null>(null);
  const [viewing, setViewing] = useState<AkwRecord | null>(null);
  const [commissionOpen, setCommissionOpen] = useState(false);
  const [quoteEditorAffair, setQuoteEditorAffair] = useState<AkwRecord | null>(
    null
  );
  const quoteCatalog = api.catalog.list.useQuery(
    { archived: false },
    { enabled: Boolean(quoteEditorAffair), refetchInterval: 30000 }
  );
  const [message, setMessage] = useState("");
  const addQuoteArticles = api.business.addQuoteLines.useMutation({
    onSuccess: result => {
      setQuoteEditorAffair(null);
      setMessage(
        `${result.added.length} article(s) ajouté(s) au même devis. Le devis est en brouillon ; soumettez-le au principal quand il est complet.`
      );
      void detail.refetch();
      void invalidate();
    },
  });
  const save = api.business.save.useMutation({
    onSuccess: () => {
      setEditing(null);
      setMessage("");
      detail.refetch();
      invalidate();
    },
  });
  const validate = api.business.validateCommission.useMutation({
    onSuccess: () => {
      setCommissionOpen(false);
      setMessage("Commission validée dans le registre.");
      detail.refetch();
      invalidate();
    },
  });
  const item = detail.data as AffairDetail | undefined;
  if (detail.isLoading)
    return (
      <PageFrame account={account} onLogout={onLogout}>
        <LoadingState />
      </PageFrame>
    );
  if (detail.error && isNotFound(detail.error))
    return (
      <PageFrame account={account} onLogout={onLogout}>
        <EmptyState
          title="Document déplacé dans Annulations"
          text="Cette affaire n’est plus disponible dans les vues actives."
          action={
            <Link href="/annulations" className="button-link">
              Voir les annulations
            </Link>
          }
        />
      </PageFrame>
    );
  if (detail.error || !item)
    return (
      <PageFrame account={account} onLogout={onLogout}>
        {detail.error ? (
          <ApiError error={detail.error} />
        ) : (
          <EmptyState
            title="Affaire introuvable"
            text="Cette affaire n’est plus disponible."
            action={
              <Link href="/affaires" className="button-link">
                Retour aux affaires
              </Link>
            }
          />
        )}
      </PageFrame>
    );
  const affair = item.affair;
  if (!isActiveRecord(affair))
    return (
      <PageFrame account={account} onLogout={onLogout}>
        <EmptyState
          title="Document déplacé dans Annulations"
          text="Cette affaire n’est plus disponible dans les vues actives."
          action={
            <Link href="/annulations" className="button-link">
              Voir les annulations
            </Link>
          }
        />
      </PageFrame>
    );
  const allDetailRecords = [affair, ...item.records];
  const currentRecords = item.records.filter(record =>
    isCurrentDocument(record, allDetailRecords)
  );
  const quoteCancelled = affair.data._quoteCancelled === true;
  const canEditAffair =
    !affair.archived &&
    canWriteKind(account, "affaire");
  const financial = currentRecords.filter(record =>
    [
      "factureClient",
      "factureFournisseur",
      "frais",
      "paiement",
      "commission",
    ].includes(record.kind)
  );
  const commissionRecord = financial.find(
    record => record.kind === "commission"
  );
  return (
    <PageFrame account={account} onLogout={onLogout}>
      <div className="breadcrumb">
        <Link href="/affaires">Affaires</Link>
        <ChevronRight size={14} />
        {affair.reference}
      </div>
      <PageHeader
        eyebrow="DOSSIER AFFAIRE"
        title={String(affair.data.client || affair.reference)}
        description={String(affair.data.subject || "Objet non renseigné")}
        action={
          <div className="header-actions">
            {!affair.archived &&
              (account.role === "principal" || account.role === "finance") &&
              commissionRecord && (
                <Button
                  variant="outline"
                  onClick={() => setCommissionOpen(true)}
                >
                  <Check size={16} /> Valider une commission
                </Button>
              )}
            {canEditAffair && (
              <Button variant="outline" onClick={() => setEditing(affair)}>
                <SlidersHorizontal size={16} /> Modifier
              </Button>
            )}
            <CancellationAction
              account={account}
              record={affair}
              target="affaire"
              onChanged={() => void detail.refetch()}
            />
          </div>
        }
      />
      {message && (
        <div className="success-banner">
          <Check size={17} />
          {message}
        </div>
      )}
      <div className="detail-progress">
        <div className="progress-label">
          <span>Progression de l’affaire</span>
          <b>{String(affair.data.stage || "Étape non renseignée")}</b>
        </div>
        <div className="progress-rail">
          <span
            style={{
              width: `${Math.max(8, Math.min(100, ((["Demande reçue", "Consultation fournisseurs", "Chiffrage", "Devis envoyé", "Commande reçue", "Achat en cours", "Livraison en cours", "Livré", "Facturé", "Clôturé"].indexOf(String(affair.data.stage)) + 1) / 10) * 100))}%`,
            }}
          />
        </div>
        <div className="progress-steps">
          <span>Demande</span>
          <span>Exécution</span>
          <span>Livraison</span>
          <span>Facturation</span>
        </div>
      </div>
      <div className="detail-metrics">
        <MetricCard label="CA HT réel" value={money(item.summary.revenueHT)} />
        {!quoteCancelled && (
          <MetricCard label="Devis HT" value={money(item.summary.quoteHT)} />
        )}
        <MetricCard label="Coûts retenus" value={money(item.summary.costs)} />
        <MetricCard
          label="Marge après commission"
          value={money(item.summary.marginAfter)}
          tone="teal"
        />
        <MetricCard
          label="Commission calculée"
          value={money(item.summary.commission)}
        />
        <MetricCard
          label="Commission validée"
          value={money(item.summary.commissionApproved)}
        />
        <MetricCard
          label="Créances clients"
          value={money(item.summary.clientBalance)}
          tone="amber"
        />
        <MetricCard
          label="Dettes fournisseurs"
          value={money(item.summary.supplierBalance)}
        />
      </div>
      {!quoteCancelled && (
        <section className="panel document-review-panel">
          <div className="panel-heading">
            <div>
              <span className="eyebrow">DEVIS DE L’AFFAIRE</span>
              <h2>Proposition commerciale complète</h2>
            </div>
            <div className="document-reference-note">
              <b>{String(affair.data.quoteReference || affair.reference)}</b>
              <span>
                Date :{" "}
                {frenchDate(
                  String(affair.data.quoteDate || affair.data.date || "")
                )}
              </span>
            </div>
          </div>
          <p className="panel-caption">
            La validation porte sur l’affaire et toutes ses lignes de chiffrage
            ; une ligne ne constitue pas une proposition imprimable séparément.
          </p>
          {canEditAffair && (
            <Button
              type="button"
              variant="outline"
              onClick={() => setEditing(affair)}
            >
              <SlidersHorizontal size={16} /> Modifier le devis
            </Button>
          )}
          {!affair.archived && canWriteKind(account, "chiffrage") && (
            <Button
              type="button"
              variant="outline"
              onClick={() => {
                addQuoteArticles.reset();
                setQuoteEditorAffair(affair);
              }}
            >
              <Plus size={16} /> Ajouter des articles au devis
            </Button>
          )}
          <QuoteArticles
            affair={affair}
            lines={currentRecords}
            onEdit={
              !affair.archived && canWriteKind(account, "chiffrage")
                ? setEditing
                : undefined
            }
          />
          <DocumentActions
            account={account}
            record={affair}
            quoteHT={item.summary.quoteHT}
            onChanged={() => void detail.refetch()}
          />
        </section>
      )}
      <Tabs defaultValue="registre" className="detail-tabs">
        <TabsList>
          <TabsTrigger value="registre">
            Registre lié <span>{currentRecords.length}</span>
          </TabsTrigger>
          <TabsTrigger value="journaux">Journaux</TabsTrigger>
          <TabsTrigger value="notes">Repères & limites</TabsTrigger>
        </TabsList>
        <TabsContent value="registre">
          <section className="panel">
            <div className="panel-heading">
              <div>
                <span className="eyebrow">DOCUMENTS RATTACHÉS</span>
                <h2>Les enregistrements de cette affaire</h2>
              </div>
              <div className="header-actions">
                {detailCreationKinds
                  .filter(
                    kind =>
                      !affair.archived &&
                      canWriteKind(account, kind) &&
                      (kind !== "chiffrage" ||
                        affair.data._quoteCancelled !== true)
                  )
                  .slice(0, 4)
                  .map(kind => (
                    <Link
                      key={kind}
                      className="text-link"
                      href={`/journaux/${kind}?affaire=${encodeURIComponent(affair.id)}`}
                    >
                      Nouveau {KIND_LABELS[kind].toLowerCase()}
                    </Link>
                  ))}
              </div>
            </div>
            {currentRecords.length === 0 ? (
              <EmptyState
                title="Aucun document lié"
                text="Les cotations, commandes et pièces financières apparaîtront ici après leur création depuis les journaux."
              />
            ) : (
              <div className="linked-list">
                {currentRecords.map(record => (
                  <div className="linked-row" key={record.id}>
                    <span className="linked-kind">{recordLabel(record)}</span>
                    <span className="linked-ref">
                      <b>{record.reference}</b>
                      <small>{frenchDate(record.updatedAt)}</small>
                    </span>
                    <span className="linked-summary">
                      {record.data.party ||
                      record.data.subject ||
                      record.data.amountHT
                        ? String(
                            record.data.party ||
                              record.data.subject ||
                              money(Number(record.data.amountHT))
                          )
                        : "—"}
                    </span>
                    <div className="linked-row-actions">
                      {cancellationTargetForKind(record.kind) && (
                        <DocumentActions
                          account={account}
                          record={record}
                          onChanged={() => void detail.refetch()}
                        />
                      )}
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() =>
                          !record.archived &&
                          !(
                            record.kind === "chiffrage" &&
                            affair.data._quoteCancelled === true
                          ) &&
                          canWriteKind(account, record.kind)
                            ? setEditing(record)
                            : setViewing(record)
                        }
                      >
                        {!record.archived &&
                        !(
                          record.kind === "chiffrage" &&
                          affair.data._quoteCancelled === true
                        ) &&
                        canWriteKind(account, record.kind)
                          ? "Modifier"
                          : "Consulter"}
                      </Button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>
        </TabsContent>
        <TabsContent value="journaux">
          <section className="panel">
            <div className="panel-heading">
              <div>
                <span className="eyebrow">TRACE</span>
                <h2>Journal des changements</h2>
              </div>
            </div>
            {item.audit.length === 0 ? (
              <EmptyState
                title="Aucun événement"
                text="Les actions réalisées sur ce dossier apparaîtront ici."
              />
            ) : (
              <div className="audit-list">
                {item.audit.map(entry => (
                  <div className="audit-row" key={entry.id}>
                    <span className="audit-dot" />
                    <span>
                      <b>{entry.action}</b>
                      <small>
                        {entry.actorName} · {entry.kind} · {entry.reference}
                      </small>
                      {entry.reason && <small>Motif : {entry.reason}</small>}
                    </span>
                    <time>{frenchDate(entry.createdAt)}</time>
                  </div>
                ))}
              </div>
            )}
          </section>
        </TabsContent>
        <TabsContent value="notes">
          <section className="notice-grid">
            <div className="notice-card">
              <WalletCards size={18} />
              <h3>Lecture financière</h3>
              <p>
                Les marges restent provisoires tant que factures, coûts et
                règlements ne sont pas complets. Les frais généraux non affectés
                ne sont pas inclus.
              </p>
            </div>
            <div className="notice-card">
              <History size={18} />
              <h3>Justificatifs</h3>
              <p>
                Conservez un lien vers votre dossier Google Drive avec les
                permissions de votre organisation. Le téléversement n’est pas
                encore disponible.
              </p>
            </div>
          </section>
        </TabsContent>
      </Tabs>
      {quoteEditorAffair && (
        <Modal
          onClose={() => {
            if (!addQuoteArticles.isPending) setQuoteEditorAffair(null);
          }}
        >
          <AddQuoteArticlesForm
            affair={quoteEditorAffair}
            onCancel={() => setQuoteEditorAffair(null)}
            pending={addQuoteArticles.isPending}
            catalog={quoteCatalog.data}
            catalogLoading={quoteCatalog.isLoading}
            catalogError={Boolean(quoteCatalog.error)}
            error={
              addQuoteArticles.error
                ? errorText(addQuoteArticles.error)
                : undefined
            }
            onSubmit={lines =>
              addQuoteArticles.mutate({
                affairId: quoteEditorAffair.id,
                version: quoteEditorAffair.version,
                lines,
              })
            }
          />
        </Modal>
      )}
      {editing && (
        <Modal onClose={() => setEditing(null)}>
          <RecordForm
            kind={editing.kind}
            record={editing}
            affairId={affair.id}
            linkedRecords={[affair, ...currentRecords]}
            onCancel={() => setEditing(null)}
            account={account}
            onCancelled={() => {
              setEditing(null);
              void detail.refetch();
            }}
            pending={save.isPending}
            error={save.error ? errorText(save.error) : undefined}
            onSubmit={payload =>
              save.mutate({
                id: editing.id,
                version: editing.version,
                kind: editing.kind,
                ...payload,
              })
            }
          />
        </Modal>
      )}
      {viewing && (
        <Modal onClose={() => setViewing(null)}>
          <RecordForm
            kind={viewing.kind}
            record={viewing}
            affairId={affair.id}
            linkedRecords={[affair, ...currentRecords]}
            readOnly
            onCancel={() => setViewing(null)}
          />
        </Modal>
      )}
      {commissionOpen && commissionRecord && (
        <CommissionModal
          affair={affair.id}
          records={[commissionRecord]}
          pending={validate.isPending}
          error={validate.error}
          onClose={() => setCommissionOpen(false)}
          onSubmit={payload => validate.mutate(payload)}
        />
      )}
    </PageFrame>
  );
}

function JournalMetrics({
  kind,
  metrics,
  loading,
}: {
  kind: RecordKind;
  metrics: RecordMetric[];
  loading: boolean;
}) {
  if (loading) return <LoadingState label="Calcul des montants serveur…" />;
  if (!metrics.length) return null;
  const cards = metrics.flatMap(metric => {
    if (kind === "chiffrage")
      return [
        { label: "Coût HT", value: money(metric.cost) },
        { label: "Prix HT", value: money(metric.revenue) },
        { label: "Marge", value: money(metric.margin), tone: "teal" as const },
      ];
    if (kind === "factureClient" || kind === "factureFournisseur")
      return [
        { label: "TTC", value: money(metric.ttc) },
        { label: "Payé", value: money(metric.paid) },
        {
          label: "Solde",
          value: money(metric.balance),
          tone: "amber" as const,
        },
        {
          label: "Retard",
          value: metric.overdueDays ? `${metric.overdueDays} j` : "À jour",
        },
      ];
    if (kind === "frais")
      return [
        { label: "Coût retenu", value: money(metric.cost) },
        { label: "Payé", value: money(metric.paid) },
        {
          label: "Solde",
          value: money(metric.balance),
          tone: "amber" as const,
        },
      ];
    if (kind === "commission")
      return [
        { label: "Calcul courant", value: money(metric.calculated) },
        {
          label: "Validé cumulé",
          value: money(metric.approved),
          tone: "teal" as const,
        },
        { label: "Payé", value: money(metric.commissionPaid) },
        {
          label: "Reste",
          value: money(metric.remaining),
          tone: "amber" as const,
        },
      ];
    if (kind === "cotation" || kind === "commande" || kind === "paiement")
      return [
        {
          label: kind === "paiement" ? "Mouvement" : "Montant",
          value: money(metric.total),
        },
      ];
    return [];
  });
  return (
    <div className="journal-metrics metric-grid">
      {cards.slice(0, 8).map((card, index) => (
        <MetricCard
          key={`${card.label}-${index}`}
          label={card.label}
          value={card.value}
          tone={card.tone}
        />
      ))}
    </div>
  );
}

function CommissionModal({
  affair,
  records,
  pending,
  error,
  onClose,
  onSubmit,
}: {
  affair: string;
  records: AkwRecord[];
  pending: boolean;
  error: unknown;
  onClose: () => void;
  onSubmit: (payload: {
    id: string;
    version: number;
    amount: number;
    date: string;
  }) => void;
}) {
  const [recordId, setRecordId] = useState(records[0]?.id || "");
  const [amount, setAmount] = useState("");
  const [date, setDate] = useState(new Date().toISOString().slice(0, 10));
  const selected = records.find(record => record.id === recordId);
  const metrics = api.business.metrics.useQuery(
    { kind: "commission", affairId: isUuid(affair) ? affair : undefined },
    { enabled: Boolean(affair) }
  );
  const metric = metrics.data?.find(item => item.id === recordId);
  useEffect(() => {
    if (metric && amount === "") setAmount(String(metric.approved ?? 0));
  }, [metric, amount]);
  return (
    <Modal onClose={onClose}>
      <div className="modal-heading">
        <span className="eyebrow">VALIDATION FINANCIÈRE</span>
        <h2>Enregistrer une commission validée</h2>
        <p>
          Cette action est réservée au principal et à Finance. Le montant saisi
          remplace le cumul validé, il ne s’ajoute pas à la validation
          précédente.
        </p>
      </div>
      <form
        className="form-stack"
        onSubmit={event => {
          event.preventDefault();
          if (selected)
            onSubmit({
              id: selected.id,
              version: selected.version,
              amount: Number(amount),
              date,
            });
        }}
      >
        <div className="field-group">
          <Label>Commission à valider</Label>
          <select
            className="select-input"
            required
            value={recordId}
            onChange={e => {
              setRecordId(e.target.value);
              setAmount("");
            }}
          >
            {records.map(record => (
              <option key={record.id} value={record.id}>
                {record.reference}
              </option>
            ))}
          </select>
        </div>
        <div className="commission-current">
          <span>Calcul courant</span>
          <b>{money(metric?.calculated)}</b>
          <span>Montant validé cumulé</span>
          <b>{money(metric?.approved)}</b>
        </div>
        <div className="field-group">
          <Label htmlFor="commission-amount">
            Montant total validé cumulé (GNF)
          </Label>
          <Input
            id="commission-amount"
            type="number"
            min="0"
            step="any"
            required
            value={amount}
            onChange={e => setAmount(e.target.value)}
          />
        </div>
        <div className="field-group">
          <Label htmlFor="commission-date">Date de validation</Label>
          <Input
            id="commission-date"
            type="date"
            required
            value={date}
            onChange={e => setDate(e.target.value)}
          />
        </div>
        {Boolean(error) && <ApiError error={error} />}
        <div className="record-form-actions">
          <Button type="button" variant="outline" onClick={onClose}>
            Annuler
          </Button>
          <Button type="submit" disabled={pending}>
            {pending ? "Validation…" : "Enregistrer la validation"}
          </Button>
        </div>
      </form>
    </Modal>
  );
}

export function JournalPage({
  account,
  onLogout,
  kind,
}: {
  account: AccountView;
  onLogout: () => void;
  kind: RecordKind;
}) {
  const [location] = useLocation();
  const requestedAffairId = useMemo(
    () =>
      new URLSearchParams(location.split("?")[1] || "").get("affaire") || "",
    [location]
  );
  const [search, setSearch] = useState("");
  const [affairId, setAffairId] = useState(requestedAffairId);
  const [editing, setEditing] = useState<AkwRecord | null>(null);
  const [viewing, setViewing] = useState<AkwRecord | null>(null);
  const [creating, setCreating] = useState(false);
  const [commissionTarget, setCommissionTarget] = useState<AkwRecord | null>(
    null
  );
  const [error, setError] = useState("");
  useEffect(() => {
    setAffairId(requestedAffairId);
  }, [requestedAffairId]);
  const list = api.business.list.useQuery(
    { kind, archived: false },
    { refetchInterval: 30000 }
  );
  const all = api.business.list.useQuery(
    { archived: false },
    { refetchInterval: 30000 }
  );
  const validate = api.business.validateCommission.useMutation({
    onSuccess: () => {
      setCommissionTarget(null);
      metricsQuery.refetch();
      list.refetch();
      invalidate();
    },
    onError: mutationError => setError(errorText(mutationError)),
  });
  const validAffairFilter = !affairId || isUuid(affairId);
  const metricsQuery = api.business.metrics.useQuery(
    { kind, affairId: validAffairFilter && affairId ? affairId : undefined },
    { refetchInterval: 30000 }
  );
  const save = api.business.save.useMutation({
    onSuccess: () => {
      setCreating(false);
      setEditing(null);
      setError("");
      list.refetch();
      metricsQuery.refetch();
      invalidate();
    },
  });
  const rawAllRecords = all.data || [];
  const records = (list.data || []).filter(record =>
    isCurrentDocument(record, rawAllRecords)
  );
  const allRecords = rawAllRecords.filter(
    record =>
      account.role !== "operations" || !FINANCE_KINDS.includes(record.kind)
  );
  const visible = records
    .filter(
      record =>
        !search ||
        `${record.reference} ${Object.values(record.data).join(" ")}`
          .toLowerCase()
          .includes(search.toLowerCase())
    )
    .filter(record => !affairId || record.affairId === affairId);
  const affairs = allRecords.filter(record => record.kind === "affaire");
  const write = canWriteKind(account, kind);
  const metrics = (metricsQuery.data || []) as RecordMetric[];
  const openRecord = (record: AkwRecord) =>
    write && !record.archived && isActiveRecord(record)
      ? setEditing(record)
      : setViewing(record);
  return (
    <PageFrame account={account} onLogout={onLogout}>
      <PageHeader
        eyebrow="JOURNAL MÉTIER"
        title={KIND_LABELS[kind]}
        description={
          kind === "paiement"
            ? "Enregistrer un paiement constaté — aucune opération bancaire n’est exécutée."
            : "Un registre partagé, rattaché à des affaires identifiables."
        }
        action={
          write && (
            <Button
              onClick={() => {
                setError("");
                setCreating(true);
              }}
            >
              <Plus size={16} /> Nouveau
            </Button>
          )
        }
      />
      {!validAffairFilter && (
        <div className="error-banner">
          <ShieldAlert size={18} />
          <span>
            Le filtre affaire fourni dans l’adresse est invalide. Sélectionnez
            une affaire dans la liste.
          </span>
        </div>
      )}
      <section className="panel">
        <div className="toolbar">
          <div className="searchbox">
            <Search size={17} />
            <Input
              value={search}
              onChange={e => setSearch(e.target.value)}
              placeholder="Rechercher dans ce journal…"
            />
          </div>
          <div className="filterbox">
            <Filter size={15} />
            <select
              value={affairId}
              onChange={e => setAffairId(e.target.value)}
            >
              <option value="">Toutes les affaires</option>
              {affairs.map(affair => (
                <option key={affair.id} value={affair.id}>
                  {affair.reference} · {String(affair.data.client || "Client")}
                </option>
              ))}
            </select>
          </div>
          <span className="toolbar-count">
            {visible.length} ligne{visible.length > 1 ? "s" : ""}
          </span>
          {kind === "commande" && (
            <Link className="text-link" href="/annulations">
              Voir les annulations <ArrowUpRight size={15} />
            </Link>
          )}
        </div>
        {list.error && <ApiError error={list.error} />}
        {metricsQuery.error && <ApiError error={metricsQuery.error} />}
        <JournalMetrics
          kind={kind}
          metrics={metrics}
          loading={metricsQuery.isLoading}
        />
        {kind === "chiffrage" && (
          <div className="document-journal-notice">
            <FileCheck2 size={17} />
            <span>
              Le chiffrage n’est pas une proposition imprimable ligne par ligne.
              Le devis se consulte et s’imprime depuis le dossier de l’affaire,
              après confirmation du principal.
            </span>
          </div>
        )}
          {cancellationTargetForKind(kind) && (
            <div className="document-journal-notice">
              <SlidersHorizontal size={17} />
              <span>
              {kind === "commande"
                ? `Utilisez ${write ? "Modifier" : "Consulter"} pour ${
                    write
                      ? "corriger une commande avant son envoi"
                      : "ouvrir une commande"
                  }. Enregistrer une commande ne soumet ni ne confirme le devis.`
                : "Utilisez Consulter pour relire la pièce ; Annuler reste réservé au principal et conserve son contenu dans Annulations."}
              </span>
            </div>
          )}
        {list.isLoading ? (
          <LoadingState />
        ) : visible.length === 0 ? (
          <EmptyState
            title="Journal sans enregistrement"
            text="Les données réelles apparaîtront ici après votre première saisie. Les formulaires contrôlent les liens et références."
          />
        ) : (
          <div className="journal-table">
            <div className="journal-row journal-head">
              <span>Référence</span>
              <span>Affaire</span>
              <span>Informations clés</span>
              <span>Mis à jour</span>
              <span />
            </div>
            {visible.map(record => (
              <div
                className="journal-row journal-data"
                key={record.id}
                role="button"
                tabIndex={0}
                onClick={() => openRecord(record)}
                onKeyDown={event => {
                  if (event.key === "Enter" || event.key === " ")
                    openRecord(record);
                }}
              >
                <span>
                  <b>{record.reference}</b>
                  <small>v{record.version}</small>
                </span>
                <span>
                  {affairs.find(a => a.id === record.affairId)?.reference ||
                    "—"}
                </span>
                <span>
                  {record.data.party ||
                    record.data.subject ||
                    record.data.amount ||
                    record.data.amountHT ||
                    record.data.status ||
                    "—"}
                </span>
                <span>{frenchDate(record.updatedAt)}</span>
                {kind === "chiffrage" ? (
                  <Link
                    className="document-journal-link"
                    href={
                      record.affairId
                        ? `/affaires/${record.affairId}`
                        : "/affaires"
                    }
                    onClick={event => event.stopPropagation()}
                    onKeyDown={event => event.stopPropagation()}
                  >
                    Voir le dossier devis
                  </Link>
                ) : cancellationTargetForKind(kind) ? (
                  <div className="linked-row-actions">
                  <DocumentActions
                    account={account}
                    record={record}
                    onChanged={() => {
                      void list.refetch();
                      void all.refetch();
                    }}
                  />
                    {kind === "commande" && (
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        aria-label={`${write && !record.archived && isActiveRecord(record) ? "Modifier" : "Consulter"} ${record.reference}`}
                        onKeyDown={event => event.stopPropagation()}
                        onClick={event => {
                          event.stopPropagation();
                          openRecord(record);
                        }}
                      >
                        {write && !record.archived && isActiveRecord(record)
                          ? "Modifier"
                          : "Consulter"}
                      </Button>
                    )}
                    {kind === "commission" &&
                      (account.role === "principal" ||
                        account.role === "finance") && (
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={event => {
                            event.stopPropagation();
                            setCommissionTarget(record);
                          }}
                        >
                          Valider
                        </Button>
                      )}
                  </div>
                ) : (
                  <ChevronRight size={16} />
                )}
              </div>
            ))}
          </div>
        )}
      </section>
      {(creating || editing || viewing) && (
        <Modal
          onClose={() => {
            setCreating(false);
            setEditing(null);
            setViewing(null);
          }}
        >
          <RecordForm
            kind={kind}
            record={editing || viewing || undefined}
            affairId={
              editing?.affairId ||
              viewing?.affairId ||
              (creating && validAffairFilter ? affairId : undefined)
            }
            linkedRecords={allRecords}
            readOnly={Boolean(viewing)}
            onCancel={() => {
              setCreating(false);
              setEditing(null);
              setViewing(null);
            }}
            pending={save.isPending}
            error={error || (save.error ? errorText(save.error) : undefined)}
            onSubmit={payload => {
              setError("");
              save.mutate({
                id: editing?.id,
                version: editing?.version,
                kind,
                ...payload,
              });
            }}
          />
        </Modal>
      )}
      {commissionTarget && (
        <CommissionModal
          affair={commissionTarget.affairId || ""}
          records={[commissionTarget]}
          pending={validate.isPending}
          error={validate.error}
          onClose={() => setCommissionTarget(null)}
          onSubmit={payload => validate.mutate(payload)}
        />
      )}
    </PageFrame>
  );
}

export function TeamPage({
  account,
  onLogout,
}: {
  account: AccountView;
  onLogout: () => void;
}) {
  const [creating, setCreating] = useState(false);
  const [resetMember, setResetMember] = useState<
    (AccountView & { version: number; createdAt: Date }) | null
  >(null);
  const [formError, setFormError] = useState("");
  const team = api.auth.teamList.useQuery(undefined, {
    enabled: account.role === "principal",
    refetchInterval: 30000,
  });
  const create = api.auth.teamCreate.useMutation({
    onSuccess: () => {
      setCreating(false);
      team.refetch();
    },
    onError: e => setFormError(errorText(e)),
  });
  const update = api.auth.teamUpdate.useMutation({
    onSuccess: () => {
      setFormError("");
      team.refetch();
    },
    onError: e => setFormError(errorText(e)),
  });
  const reset = api.auth.teamReset.useMutation({
    onSuccess: () => {
      setResetMember(null);
      team.refetch();
    },
    onError: e => setFormError(errorText(e)),
  });
  const members = team.data || [];
  const changeRole = (
    member: (typeof members)[number],
    role: "operations" | "finance" | "lecture"
  ) => {
    if (role === member.role) return;
    if (
      window.confirm(
        `Modifier le rôle de ${member.name} en « ${ROLE_LABELS[role]} » ?`
      )
    ) {
      setFormError("");
      update.mutate({
        id: member.id,
        version: member.version,
        role,
        active: member.active,
      });
    }
  };
  const changeActive = (member: (typeof members)[number]) => {
    if (
      window.confirm(
        `${member.active ? "Suspendre" : "Réactiver"} ${member.name} ?`
      )
    ) {
      setFormError("");
      update.mutate({
        id: member.id,
        version: member.version,
        role: member.role === "principal" ? "lecture" : member.role,
        active: !member.active,
      });
    }
  };
  return (
    <PageFrame account={account} onLogout={onLogout}>
      <PageHeader
        eyebrow="ADMINISTRATION"
        title="Équipe"
        description="Les accès sont réévalués côté serveur à chaque opération."
        action={
          <Button
            onClick={() => {
              setFormError("");
              setCreating(true);
            }}
          >
            <Plus size={16} /> Créer un membre
          </Button>
        }
      />
      {formError && <ApiError error={formError} />}
      {team.error && <ApiError error={team.error} />}
      {team.isLoading ? (
        <LoadingState />
      ) : (
        <section className="panel">
          <div className="team-table">
            <div className="team-row team-head">
              <span>Membre</span>
              <span>Rôle</span>
              <span>État</span>
              <span>Créé le</span>
              <span />
            </div>
            {members.map(member => (
              <div className="team-row" key={member.id}>
                <span className="member-cell">
                  <span className="avatar-initials avatar-light">
                    {member.name.slice(0, 2).toUpperCase()}
                  </span>
                  <span>
                    <b>{member.name}</b>
                    <small>{member.email}</small>
                  </span>
                </span>
                <span>
                  <select
                    className="select-input team-role-select"
                    value={
                      member.role === "principal" ? "lecture" : member.role
                    }
                    disabled={
                      member.id === account.id ||
                      member.role === "principal" ||
                      update.isPending
                    }
                    onChange={event =>
                      changeRole(
                        member,
                        event.target.value as
                          | "operations"
                          | "finance"
                          | "lecture"
                      )
                    }
                  >
                    <option value="operations">Opérations</option>
                    <option value="finance">Finance</option>
                    <option value="lecture">Lecture seule</option>
                  </select>
                </span>
                <span>
                  <span
                    className={cn(
                      "state-pill",
                      member.active ? "state-active" : "state-suspended"
                    )}
                  >
                    {member.active ? "Actif" : "Suspendu"}
                  </span>
                  {member.mustChangePassword && (
                    <small className="block text-amber-700 mt-1">
                      Mot de passe provisoire
                    </small>
                  )}
                </span>
                <span>{frenchDate(member.createdAt)}</span>
                <span className="row-actions">
                  {member.id !== account.id && member.role !== "principal" && (
                    <>
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => changeActive(member)}
                        disabled={update.isPending}
                      >
                        {member.active ? "Suspendre" : "Réactiver"}
                      </Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() => {
                          setFormError("");
                          setResetMember(member);
                        }}
                      >
                        Réinitialiser
                      </Button>
                    </>
                  )}
                </span>
              </div>
            ))}
          </div>
          {members.length === 0 && (
            <EmptyState
              title="Aucun membre d’équipe"
              text="Créez un premier accès nominatif. Il devra changer son mot de passe provisoire à la première connexion."
            />
          )}
        </section>
      )}
      {creating && (
        <Modal onClose={() => setCreating(false)}>
          <TeamCreateForm
            pending={create.isPending}
            error={formError}
            onCancel={() => setCreating(false)}
            onSubmit={payload => create.mutate(payload)}
          />
        </Modal>
      )}
      {resetMember && (
        <Modal onClose={() => setResetMember(null)}>
          <TeamResetForm
            member={resetMember}
            pending={reset.isPending}
            error={formError}
            onCancel={() => setResetMember(null)}
            onSubmit={temporaryPassword =>
              reset.mutate({ id: resetMember.id, temporaryPassword })
            }
          />
        </Modal>
      )}
    </PageFrame>
  );
}

function TeamResetForm({
  member,
  pending,
  error,
  onCancel,
  onSubmit,
}: {
  member: AccountView;
  pending: boolean;
  error?: string;
  onCancel: () => void;
  onSubmit: (temporaryPassword: string) => void;
}) {
  const [password, setPassword] = useState("");
  return (
    <form
      className="form-stack"
      onSubmit={e => {
        e.preventDefault();
        onSubmit(password);
      }}
    >
      <div className="modal-heading">
        <span className="eyebrow">RÉINITIALISATION</span>
        <h2>Réinitialiser l’accès</h2>
        <p>
          {member.name} devra choisir un nouveau mot de passe après cette
          connexion. Transmettez ce mot de passe provisoire directement, sans
          e-mail automatique.
        </p>
      </div>
      <div className="field-group">
        <Label htmlFor="reset-password">Mot de passe provisoire</Label>
        <Input
          id="reset-password"
          type="password"
          minLength={12}
          required
          value={password}
          onChange={e => setPassword(e.target.value)}
        />
        <span className="field-hint">
          12 caractères minimum. Le champ est effacé à la fermeture.
        </span>
      </div>
      {error && <ApiError error={error} />}
      <div className="record-form-actions">
        <Button type="button" variant="outline" onClick={onCancel}>
          Annuler
        </Button>
        <Button type="submit" disabled={pending}>
          {pending ? "Réinitialisation…" : "Confirmer la réinitialisation"}
        </Button>
      </div>
    </form>
  );
}
function TeamCreateForm({
  pending,
  error,
  onCancel,
  onSubmit,
}: {
  pending: boolean;
  error?: string;
  onCancel: () => void;
  onSubmit: (payload: {
    name: string;
    email: string;
    temporaryPassword: string;
    role: "operations" | "finance" | "lecture";
  }) => void;
}) {
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [role, setRole] = useState<"operations" | "finance" | "lecture">(
    "operations"
  );
  return (
    <form
      className="form-stack"
      onSubmit={e => {
        e.preventDefault();
        onSubmit({ name, email, temporaryPassword: password, role });
      }}
    >
      <div className="modal-heading">
        <span className="eyebrow">NOUVEL ACCÈS</span>
        <h2>Créer un membre</h2>
        <p>
          Le membre contactera le principal s’il perd son accès. Aucun e-mail
          automatique n’est envoyé.
        </p>
      </div>
      <div className="field-group">
        <Label htmlFor="member-name">Nom complet</Label>
        <Input
          id="member-name"
          required
          value={name}
          onChange={e => setName(e.target.value)}
        />
      </div>
      <div className="field-group">
        <Label htmlFor="member-email">E-mail professionnel</Label>
        <Input
          id="member-email"
          type="email"
          required
          value={email}
          onChange={e => setEmail(e.target.value)}
        />
      </div>
      <div className="field-group">
        <Label htmlFor="member-role">Rôle</Label>
        <select
          id="member-role"
          className="select-input"
          value={role}
          onChange={e => setRole(e.target.value as typeof role)}
        >
          <option value="operations">Opérations</option>
          <option value="finance">Finance</option>
          <option value="lecture">Lecture seule</option>
        </select>
      </div>
      <div className="field-group">
        <Label htmlFor="member-password">Mot de passe provisoire</Label>
        <Input
          id="member-password"
          type="password"
          required
          minLength={12}
          value={password}
          onChange={e => setPassword(e.target.value)}
        />
        <span className="field-hint">
          12 caractères minimum. À transmettre directement au membre, sans
          l’inscrire ailleurs.
        </span>
      </div>
      {Boolean(error) && <ApiError error={error} />}
      <div className="record-form-actions">
        <Button type="button" variant="outline" onClick={onCancel}>
          Annuler
        </Button>
        <Button type="submit" disabled={pending}>
          {pending ? "Création…" : "Créer le membre"}
        </Button>
      </div>
    </form>
  );
}

export function SecurityPage({
  account,
  onLogout,
  onPasswordChange,
  pending,
  error,
  success,
}: {
  account: AccountView;
  onLogout: () => void;
  onPasswordChange: (currentPassword: string, newPassword: string) => void;
  pending: boolean;
  error?: string;
  success?: string;
}) {
  return (
    <PageFrame account={account} onLogout={onLogout}>
      <PageHeader
        eyebrow="COMPTE"
        title="Sécurité"
        description="Gérez votre mot de passe personnel. Les sessions restent contrôlées par le serveur."
      />
      <PasswordChange
        account={account}
        onChange={onPasswordChange}
        pending={pending}
        error={error}
        success={success}
      />
      {account.role === "principal" && <ReviewNotificationSettings />}
    </PageFrame>
  );
}
export function HelpPage({
  account,
  onLogout,
}: {
  account: AccountView;
  onLogout: () => void;
}) {
  return (
    <PageFrame account={account} onLogout={onLogout}>
      <PageHeader
        eyebrow="REPÈRES"
        title="Aide"
        description="Quelques règles pour garder une gestion lisible et partagée."
      />
      <div className="help-grid">
        <section className="help-card">
          <span className="help-number">01</span>
          <h2>HT, marge, trésorerie</h2>
          <p>
            Les montants sont suivis en GNF. Le CA HT, les coûts retenus, la
            marge avant/après commission, les créances, dettes et mouvements de
            trésorerie sont des lectures distinctes. La marge reste provisoire
            quand les pièces sont incomplètes.
          </p>
          <p>
            Dans les devis et factures, choisissez TVA Oui pour appliquer 18 %,
            ou Non pour appliquer 0 %. Les taux existants restent conservés tant
            que vous ne les changez pas. Aucun choix TVA ni taux de change n’est
            appliqué automatiquement.
          </p>
        </section>
        <section className="help-card">
          <span className="help-number">02</span>
          <h2>Commissions</h2>
          <p>
            Une affaire peut avoir un mode de commission : montant fixe,
            pourcentage du CA HT net ou pourcentage de la marge avant
            commission. La base proportionnelle ne descend jamais sous zéro.
          </p>
          <p>
            Une commission calculée n’est pas automatiquement payable. La
            validation est une action distincte, réalisée par le principal ou
            Finance, une fois par affaire et par validation.
          </p>
        </section>
        <section className="help-card">
          <span className="help-number">03</span>
          <h2>Pièces et paiements</h2>
          <p>
            Un paiement est un enregistrement de gestion : « Enregistrer un
            paiement » ne déclenche aucun virement bancaire. Affectez-le à la
            bonne pièce et à la même affaire.
          </p>
          <p>
            L’application suit des documents, elle ne génère pas de facture
            légale certifiée. Les liens de justificatifs peuvent pointer vers
            votre Google Drive selon les permissions de votre organisation.
          </p>
        </section>
        <section className="help-card">
          <span className="help-number">04</span>
          <h2>Conflits et accès</h2>
          <p>
            Chaque modification vérifie la version du document. Si un collègue a
            enregistré avant vous, rechargez la fiche : votre saisie n’est pas
            remplacée silencieusement.
          </p>
          <p>
            Un membre d’équipe suspendu ou qui doit changer son mot de passe ne
            peut pas consulter les données métier. Pour une récupération,
            contactez le principal.
          </p>
        </section>
      </div>
    </PageFrame>
  );
}
export function NotFoundPage() {
  return <StandardNotFound />;
}
