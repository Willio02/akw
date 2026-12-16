import { useEffect, useId, useMemo, useState } from "react";
import type { FormEvent } from "react";
import {
  Archive,
  AtSign,
  Building2,
  Check,
  ChevronRight,
  CircleAlert,
  Mail,
  MapPin,
  Phone,
  Plus,
  RefreshCw,
  Search,
  ShieldAlert,
  UserRound,
  X,
} from "lucide-react";
import type { AccountView } from "@shared/akw";
import {
  canWriteParties,
  emptyPartyData,
  PARTY_LABELS,
  type PartyData,
  type PartyRecord,
  type PartyType,
} from "@shared/parties";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { trpc } from "@/lib/trpc";
import { PageFrame, PageHeader } from "./pages";
import "./PartyDirectory.css";

const api = trpc;

export type PartyFormProps = {
  type: PartyType;
  record?: PartyRecord;
  pending?: boolean;
  error?: string;
  readOnly?: boolean;
  onSubmit: (data: PartyData) => void;
  onCancel: () => void;
};

export function PartyForm({
  type,
  record,
  pending = false,
  error,
  readOnly = false,
  onSubmit,
  onCancel,
}: PartyFormProps) {
  const formId = useId();
  const [form, setForm] = useState<PartyData>(() =>
    record?.data ? { ...record.data } : emptyPartyData()
  );
  const [localError, setLocalError] = useState("");

  useEffect(() => {
    setForm(record?.data ? { ...record.data } : emptyPartyData());
    setLocalError("");
  }, [record?.id, record?.version, type]);

  const setValue = (key: keyof PartyData, value: string) => {
    setForm(current => ({ ...current, [key]: value }));
    if (localError) setLocalError("");
  };

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (readOnly || pending) return;
    const name = form.name.trim();
    if (!name) {
      setLocalError("Le nom ou la raison sociale est obligatoire.");
      return;
    }
    onSubmit({
      name,
      contactName: form.contactName.trim(),
      email: form.email.trim(),
      phone: form.phone.trim(),
      address: form.address.trim(),
      taxId: form.taxId.trim(),
      notes: form.notes.trim(),
    });
  };

  const label = type === "client" ? "client" : "fournisseur";
  const title = readOnly
    ? `Consulter le ${label}`
    : record
      ? `Modifier le ${label}`
      : `Nouveau ${label}`;

  return (
    <form className="party-form" onSubmit={submit} aria-busy={pending}>
      <div className="party-form-top">
        <div>
          <span className="eyebrow">
            {readOnly
              ? "CONSULTATION"
              : record
                ? "MODIFICATION"
                : "NOUVELLE FICHE"}
          </span>
          <h2>{title}</h2>
          <p>Une fiche commerciale partagée, indépendante des comptes AKW.</p>
        </div>
        <span className="party-version">
          {record ? `Version ${record.version}` : "Fiche partagée"}
        </span>
      </div>

      <div className="party-form-grid">
        <div className="party-field party-field-wide">
          <Label htmlFor={`${formId}-name`}>
            Nom ou raison sociale <span className="required-star">*</span>
          </Label>
          <div className="party-input-with-icon">
            <Building2 size={16} aria-hidden="true" />
            <Input
              id={`${formId}-name`}
              value={form.name}
              maxLength={200}
              required
              disabled={readOnly || pending}
              onChange={event => setValue("name", event.target.value)}
              placeholder={
                type === "client"
                  ? "Ex. Société cliente"
                  : "Ex. Fournisseur industriel"
              }
            />
          </div>
          <span className="party-field-hint">
            Nom utilisé dans les choix de contacts commerciaux.
          </span>
        </div>

        <div className="party-field">
          <Label htmlFor={`${formId}-contact`}>Personne de contact</Label>
          <div className="party-input-with-icon">
            <UserRound size={16} aria-hidden="true" />
            <Input
              id={`${formId}-contact`}
              value={form.contactName}
              maxLength={200}
              disabled={readOnly || pending}
              onChange={event => setValue("contactName", event.target.value)}
              placeholder="Nom du contact"
            />
          </div>
        </div>

        <div className="party-field">
          <Label htmlFor={`${formId}-email`}>E-mail</Label>
          <div className="party-input-with-icon">
            <AtSign size={16} aria-hidden="true" />
            <Input
              id={`${formId}-email`}
              type="email"
              value={form.email}
              maxLength={320}
              disabled={readOnly || pending}
              onChange={event => setValue("email", event.target.value)}
              placeholder="contact@entreprise.com"
            />
          </div>
        </div>

        <div className="party-field">
          <Label htmlFor={`${formId}-phone`}>Téléphone</Label>
          <div className="party-input-with-icon">
            <Phone size={16} aria-hidden="true" />
            <Input
              id={`${formId}-phone`}
              type="tel"
              value={form.phone}
              maxLength={80}
              disabled={readOnly || pending}
              onChange={event => setValue("phone", event.target.value)}
              placeholder="+224 …"
            />
          </div>
        </div>

        <div className="party-field">
          <Label htmlFor={`${formId}-tax-id`}>Identifiant fiscal</Label>
          <Input
            id={`${formId}-tax-id`}
            value={form.taxId}
            maxLength={120}
            disabled={readOnly || pending}
            onChange={event => setValue("taxId", event.target.value)}
            placeholder="Facultatif"
          />
        </div>

        <div className="party-field party-field-wide">
          <Label htmlFor={`${formId}-address`}>Adresse</Label>
          <div className="party-input-with-icon">
            <MapPin size={16} aria-hidden="true" />
            <Textarea
              id={`${formId}-address`}
              value={form.address}
              maxLength={2000}
              rows={2}
              disabled={readOnly || pending}
              onChange={event => setValue("address", event.target.value)}
              placeholder="Adresse postale ou localisation utile"
            />
          </div>
        </div>

        <div className="party-field party-field-wide">
          <Label htmlFor={`${formId}-notes`}>Observations internes</Label>
          <Textarea
            id={`${formId}-notes`}
            value={form.notes}
            maxLength={4000}
            rows={4}
            disabled={readOnly || pending}
            onChange={event => setValue("notes", event.target.value)}
            placeholder="Repères utiles à l’équipe, non destinés aux impressions client."
          />
        </div>
      </div>

      {(localError || error) && (
        <div className="party-error" role="alert">
          <CircleAlert size={17} aria-hidden="true" />
          <span>{error || localError}</span>
        </div>
      )}

      <div className="party-form-actions">
        <Button
          type="button"
          variant="outline"
          onClick={onCancel}
          disabled={pending}
        >
          {readOnly ? "Fermer" : "Annuler"}
        </Button>
        {!readOnly && (
          <Button type="submit" disabled={pending}>
            {pending
              ? "Enregistrement…"
              : record
                ? "Enregistrer"
                : "Créer la fiche"}
          </Button>
        )}
      </div>
    </form>
  );
}

function errorText(
  error: unknown,
  fallback = "Une erreur est survenue. Vos saisies sont conservées."
) {
  const message = (error as { message?: string } | null)?.message;
  if (!message) return fallback;
  if (/version|conflict|concurrent/i.test(message)) {
    return "Cette fiche a été modifiée par un autre membre. Fermez cette fenêtre, rechargez la liste puis recommencez avec la dernière version.";
  }
  return message;
}

function LoadingState() {
  return (
    <div className="loading-state party-loading">
      <RefreshCw className="animate-spin" size={18} /> Chargement du répertoire…
    </div>
  );
}

function ErrorBanner({
  error,
  onRetry,
}: {
  error: unknown;
  onRetry: () => void;
}) {
  return (
    <div className="party-error-banner" role="alert">
      <ShieldAlert size={18} aria-hidden="true" />
      <span>
        {errorText(
          error,
          "Le répertoire ne peut pas être chargé pour le moment."
        )}
      </span>
      <Button type="button" variant="outline" size="sm" onClick={onRetry}>
        Réessayer
      </Button>
    </div>
  );
}

function PartyModal({
  children,
  pending,
  onClose,
}: {
  children: React.ReactNode;
  pending: boolean;
  onClose: () => void;
}) {
  return (
    <div
      className="modal-layer party-modal-layer"
      role="dialog"
      aria-modal="true"
    >
      <button
        className="modal-scrim"
        aria-label="Fermer"
        disabled={pending}
        onClick={onClose}
      />
      <div className="modal-card party-modal-card">
        <button
          className="modal-close"
          type="button"
          onClick={onClose}
          disabled={pending}
          aria-label="Fermer"
        >
          <X size={18} />
        </button>
        {children}
      </div>
    </div>
  );
}

function PartyCard({
  record,
  canEdit,
  canArchive,
  onOpen,
  onArchive,
}: {
  record: PartyRecord;
  canEdit: boolean;
  canArchive: boolean;
  onOpen: (record: PartyRecord) => void;
  onArchive: (record: PartyRecord) => void;
}) {
  const data = record.data;
  return (
    <article
      className={`party-card${record.archived ? " party-card-archived" : ""}`}
    >
      <div className="party-card-topline">
        <span className="party-reference">{record.reference}</span>
        {record.archived && <span className="party-status">Archivée</span>}
      </div>
      <h2>{data.name || "Nom non renseigné"}</h2>
      <div className="party-card-details">
        {data.contactName && (
          <span>
            <UserRound size={14} aria-hidden="true" /> {data.contactName}
          </span>
        )}
        {data.email && (
          <a href={`mailto:${data.email}`}>
            <Mail size={14} aria-hidden="true" /> {data.email}
          </a>
        )}
        {data.phone && (
          <a href={`tel:${data.phone}`}>
            <Phone size={14} aria-hidden="true" /> {data.phone}
          </a>
        )}
        {data.address && (
          <span>
            <MapPin size={14} aria-hidden="true" /> {data.address}
          </span>
        )}
      </div>
      <div className="party-card-actions">
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() => onOpen(record)}
        >
          {canEdit ? "Modifier" : "Consulter"} <ChevronRight size={14} />
        </Button>
        {canArchive && !record.archived && (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="party-archive-button"
            onClick={() => onArchive(record)}
          >
            <Archive size={14} /> Archiver
          </Button>
        )}
      </div>
    </article>
  );
}

export function PartyDirectoryPage({
  account,
  onLogout,
  type,
}: {
  account: AccountView;
  onLogout: () => void;
  type: PartyType;
}) {
  const [search, setSearch] = useState("");
  const [showArchived, setShowArchived] = useState(false);
  const [opened, setOpened] = useState<PartyRecord | null>(null);
  const [creating, setCreating] = useState(false);
  const [archiveTarget, setArchiveTarget] = useState<PartyRecord | null>(null);
  const [notice, setNotice] = useState("");
  const utils = api.useUtils();
  const writable = canWriteParties(account);
  const isPrincipal = account.role === "principal";
  const singularLabel = type === "client" ? "client" : "fournisseur";
  const pluralLabel = PARTY_LABELS[type];

  const list = api.parties.list.useQuery({ type, archived: showArchived });
  const save = api.parties.save.useMutation({
    onSuccess: () => {
      setCreating(false);
      setOpened(null);
      setNotice(`Fiche ${singularLabel} enregistrée.`);
      void utils.parties.list.invalidate();
    },
  });
  const archive = api.parties.archive.useMutation({
    onSuccess: () => {
      setArchiveTarget(null);
      setNotice(`Fiche ${singularLabel} archivée.`);
      void utils.parties.list.invalidate();
    },
  });

  const records = (list.data || []) as PartyRecord[];
  const filtered = useMemo(() => {
    const needle = search.trim().toLocaleLowerCase("fr");
    if (!needle) return records;
    return records.filter(record => {
      const data = record.data;
      return [
        record.reference,
        data.name,
        data.contactName,
        data.email,
        data.phone,
      ]
        .join(" ")
        .toLocaleLowerCase("fr")
        .includes(needle);
    });
  }, [records, search]);

  const closeEditor = () => {
    if (save.isPending) return;
    setCreating(false);
    setOpened(null);
    save.reset();
  };

  const openNew = () => {
    save.reset();
    setNotice("");
    setOpened(null);
    setCreating(true);
  };

  const openRecord = (record: PartyRecord) => {
    save.reset();
    setNotice("");
    setCreating(false);
    // Keep this snapshot stable while the modal is open: a background refetch
    // must not replace the version submitted by the user.
    setOpened({ ...record, data: { ...record.data } });
  };

  const requestArchive = (record: PartyRecord) => {
    archive.reset();
    setNotice("");
    setArchiveTarget({ ...record, data: { ...record.data } });
  };

  const submitArchive = () => {
    if (!archiveTarget || archive.isPending) return;
    archive.mutate({
      type,
      id: archiveTarget.id,
      version: archiveTarget.version,
    });
  };

  return (
    <PageFrame account={account} onLogout={onLogout}>
      <PageHeader
        eyebrow="RÉPERTOIRE COMMERCIAL"
        title={pluralLabel}
        description={`Retrouvez les fiches ${singularLabel}s partagées par l’équipe, sans les confondre avec des comptes de connexion AKW.`}
        action={
          writable && (
            <Button type="button" onClick={openNew}>
              <Plus size={16} /> Nouveau {singularLabel}
            </Button>
          )
        }
      />

      {notice && (
        <div className="party-success" role="status">
          <Check size={17} aria-hidden="true" /> {notice}
          <button
            type="button"
            aria-label="Fermer le message"
            onClick={() => setNotice("")}
          >
            <X size={15} />
          </button>
        </div>
      )}
      {list.error && (
        <ErrorBanner error={list.error} onRetry={() => void list.refetch()} />
      )}

      <section className="panel party-directory-panel">
        <div className="party-toolbar">
          <div className="searchbox party-searchbox">
            <Search size={17} aria-hidden="true" />
            <Input
              value={search}
              onChange={event => setSearch(event.target.value)}
              placeholder="Rechercher un nom, contact, e-mail, téléphone ou référence…"
              aria-label={`Rechercher dans ${pluralLabel.toLocaleLowerCase("fr")}`}
            />
          </div>
          <label className="party-archive-toggle">
            <input
              type="checkbox"
              checked={showArchived}
              onChange={event => setShowArchived(event.target.checked)}
            />
            Afficher les fiches archivées
          </label>
          <span className="toolbar-count">
            {filtered.length} fiche{filtered.length > 1 ? "s" : ""}
          </span>
        </div>

        {list.isLoading ? (
          <LoadingState />
        ) : list.error ? null : filtered.length === 0 ? (
          <div className="empty-state party-empty-state">
            <div className="empty-icon">
              <Building2 size={20} />
            </div>
            <h3>
              {records.length
                ? "Aucun résultat"
                : `Aucun ${singularLabel} enregistré`}
            </h3>
            <p>
              {records.length
                ? "Modifiez la recherche pour retrouver une fiche existante."
                : `Les fiches ${singularLabel}s créées par l’équipe apparaîtront ici.`}
            </p>
            {!records.length && writable && (
              <Button type="button" variant="outline" onClick={openNew}>
                <Plus size={15} /> Nouveau {singularLabel}
              </Button>
            )}
          </div>
        ) : (
          <div className="party-grid">
            {filtered.map(record => (
              <PartyCard
                key={record.id}
                record={record}
                canEdit={writable}
                canArchive={isPrincipal}
                onOpen={openRecord}
                onArchive={requestArchive}
              />
            ))}
          </div>
        )}
      </section>

      {archiveTarget && (
        <div
          className="party-confirmation"
          role="alertdialog"
          aria-modal="false"
          aria-labelledby="party-archive-title"
        >
          <div className="party-confirmation-icon">
            <Archive size={18} aria-hidden="true" />
          </div>
          <div className="party-confirmation-copy">
            <h2 id="party-archive-title">Archiver cette fiche ?</h2>
            <p>
              « {archiveTarget.data.name || archiveTarget.reference} » restera
              conservée dans l’historique et pourra être consultée avec le
              filtre des fiches archivées.
            </p>
          </div>
          {archive.error && (
            <p className="party-confirmation-error">
              {errorText(archive.error)}
            </p>
          )}
          <div className="party-confirmation-actions">
            <Button
              type="button"
              variant="outline"
              onClick={() => setArchiveTarget(null)}
              disabled={archive.isPending}
            >
              Annuler
            </Button>
            <Button
              type="button"
              variant="destructive"
              onClick={submitArchive}
              disabled={archive.isPending}
            >
              {archive.isPending ? "Archivage…" : "Archiver la fiche"}
            </Button>
          </div>
        </div>
      )}

      {(creating || opened) && (
        <PartyModal pending={save.isPending} onClose={closeEditor}>
          <PartyForm
            key={creating ? "new" : opened?.id}
            type={type}
            record={opened || undefined}
            pending={save.isPending}
            error={save.error ? errorText(save.error) : undefined}
            readOnly={!writable}
            onCancel={closeEditor}
            onSubmit={data => {
              if (save.isPending) return;
              save.reset();
              save.mutate({
                type,
                ...(opened ? { id: opened.id, version: opened.version } : {}),
                data,
              });
            }}
          />
        </PartyModal>
      )}
    </PageFrame>
  );
}
