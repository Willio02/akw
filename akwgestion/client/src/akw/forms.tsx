import { useEffect, useMemo, useState } from "react";
import type { ChangeEvent, FormEvent } from "react";
import {
  ArrowRight,
  Eye,
  EyeOff,
  KeyRound,
  LockKeyhole,
  Mail,
  Save,
  TriangleAlert,
} from "lucide-react";
import {
  FIELDS,
  KIND_LABELS,
  type AccountView,
  type AkwRecord,
  type FieldDef,
  type RecordData,
  type RecordKind,
} from "@shared/akw";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";
import { recordLabel } from "./types";
import { trpc } from "@/lib/trpc";
import { partyBinding } from "@shared/parties";
import { Link } from "wouter";
import { computeSummary } from "@shared/calculations";
import { VatChoice } from "./VatChoice";
import { CommandLinesEditor } from "./CommandLinesEditor";
import { CancellationAction } from "./CancellationAction";
import { parseCommandLines, commandLinesHT } from "@shared/commandLines";
import { isActiveRecord } from "@shared/cancellations";
import {
  isManagedReference,
  managedReferenceSeries,
  referenceYear,
} from "@shared/numbering";

export function LoginPage({
  onLogin,
  error,
  pending,
}: {
  onLogin: (email: string, password: string) => void;
  error?: string;
  pending?: boolean;
}) {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [show, setShow] = useState(false);
  return (
    <div className="auth-page">
      <div className="auth-panel">
        <div className="auth-brand">
          <div className="auth-mark">AKW</div>
          <div>
            <b>AKW Gestion</b>
            <span>Le point commun pour suivre chaque marché</span>
          </div>
        </div>
        <div className="auth-heading">
          <span className="eyebrow">ESPACE SÉCURISÉ</span>
          <h1>Rentrer dans le flux.</h1>
          <p>
            Connectez-vous avec les identifiants AKW remis par l’administrateur
            principal.
          </p>
        </div>
        <form
          className="auth-form"
          onSubmit={event => {
            event.preventDefault();
            onLogin(email, password);
          }}
        >
          <div className="field-group">
            <Label htmlFor="login-email">Adresse e-mail</Label>
            <div className="input-with-icon">
              <Mail size={17} />
              <Input
                id="login-email"
                type="email"
                autoComplete="username"
                required
                value={email}
                onChange={e => setEmail(e.target.value)}
                placeholder="vous@entreprise.com"
              />
            </div>
          </div>
          <div className="field-group">
            <Label htmlFor="login-password">Mot de passe</Label>
            <div className="input-with-icon">
              <LockKeyhole size={17} />
              <Input
                id="login-password"
                type={show ? "text" : "password"}
                autoComplete="current-password"
                required
                value={password}
                onChange={e => setPassword(e.target.value)}
                placeholder="Votre mot de passe"
              />
              <button
                type="button"
                className="password-toggle"
                onClick={() => setShow(v => !v)}
                aria-label={
                  show ? "Masquer le mot de passe" : "Afficher le mot de passe"
                }
              >
                {show ? <EyeOff size={16} /> : <Eye size={16} />}
              </button>
            </div>
          </div>
          {error && (
            <div className="error-callout">
              <TriangleAlert size={17} />
              <span>{error}</span>
            </div>
          )}
          <Button className="auth-submit" type="submit" disabled={pending}>
            {pending ? "Connexion…" : "Ouvrir la session"}
            <ArrowRight size={17} />
          </Button>
        </form>
        <p className="auth-footnote">
          Compte d’équipe bloqué ou accès perdu ? Contactez l’administrateur
          principal. Aucun e-mail automatique n’est envoyé.
        </p>
      </div>
      <div className="auth-aside">
        <span className="aside-index">01 / AKW GESTION</span>
        <div>
          <h2>
            Suivre l’affaire,
            <br />
            <em>pas le bruit.</em>
          </h2>
          <p>
            Un registre partagé pour les demandes, commandes, livraisons et flux
            financiers. Les montants sont suivis en GNF, sans action bancaire
            réelle.
          </p>
        </div>
        <div className="aside-rule" />
        <small>CONFIDENTIEL · OUTIL DE GESTION INTERNE</small>
      </div>
    </div>
  );
}

export function PasswordChange({
  account,
  onChange,
  pending,
  error,
  success,
  mandatory = false,
}: {
  account: AccountView;
  onChange: (currentPassword: string, newPassword: string) => void;
  pending?: boolean;
  error?: string;
  success?: string;
  mandatory?: boolean;
}) {
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmation, setConfirmation] = useState("");
  const [show, setShow] = useState(false);
  const mismatch = confirmation.length > 0 && newPassword !== confirmation;
  useEffect(() => {
    if (success) {
      setCurrentPassword("");
      setNewPassword("");
      setConfirmation("");
      setShow(false);
    }
  }, [success]);
  return (
    <div
      className={cn("password-page", mandatory && "password-page-mandatory")}
    >
      <div className="password-card">
        <div className="password-icon">
          <KeyRound size={23} />
        </div>
        <span className="eyebrow">SÉCURITÉ DU COMPTE</span>
        <h1>
          {mandatory
            ? "Un nouveau mot de passe est requis"
            : "Changer le mot de passe"}
        </h1>
        <p>
          {mandatory
            ? "Votre accès provisoire est actif. Choisissez un mot de passe personnel avant de consulter les affaires."
            : "Mettez à jour votre accès sans quitter l’espace de travail."}
        </p>
        {success && (
          <div className="success-banner mt-5" role="status">
            {success}
          </div>
        )}
        <form
          onSubmit={event => {
            event.preventDefault();
            if (!mismatch) onChange(currentPassword, newPassword);
          }}
          className="space-y-4 mt-7"
        >
          <div className="field-group">
            <Label htmlFor="current-password">Mot de passe actuel</Label>
            <Input
              id="current-password"
              type={show ? "text" : "password"}
              autoComplete="current-password"
              required
              minLength={12}
              value={currentPassword}
              onChange={e => setCurrentPassword(e.target.value)}
            />
          </div>
          <div className="field-group">
            <Label htmlFor="new-password">Nouveau mot de passe</Label>
            <Input
              id="new-password"
              type={show ? "text" : "password"}
              autoComplete="new-password"
              required
              minLength={12}
              value={newPassword}
              onChange={e => setNewPassword(e.target.value)}
            />
            <span className="field-hint">
              12 caractères minimum. Évitez un mot déjà utilisé ailleurs.
            </span>
          </div>
          <div className="field-group">
            <Label htmlFor="confirm-password">
              Confirmer le nouveau mot de passe
            </Label>
            <Input
              id="confirm-password"
              type={show ? "text" : "password"}
              autoComplete="new-password"
              required
              minLength={12}
              value={confirmation}
              onChange={e => setConfirmation(e.target.value)}
              aria-invalid={mismatch}
            />
            {mismatch && (
              <span className="field-error">
                Les deux mots de passe doivent être identiques.
              </span>
            )}
          </div>
          <label className="check-row">
            <input
              type="checkbox"
              checked={show}
              onChange={e => setShow(e.target.checked)}
            />{" "}
            Afficher les caractères saisis
          </label>
          {error && (
            <div className="error-callout">
              <TriangleAlert size={17} />
              {error}
            </div>
          )}
          <Button
            type="submit"
            className="w-full"
            disabled={pending || mismatch}
          >
            {pending
              ? "Enregistrement…"
              : "Enregistrer le nouveau mot de passe"}
            <Save size={16} />
          </Button>
        </form>
        {mandatory && (
          <p className="password-contact">
            Vous ne pouvez pas récupérer seul un compte d’équipe. Demandez au
            principal de confirmer votre identité et de réinitialiser l’accès.
          </p>
        )}
      </div>
    </div>
  );
}

type RecordFormProps = {
  kind: RecordKind;
  record?: AkwRecord;
  affairId?: string;
  linkedRecords: AkwRecord[];
  onSubmit?: (payload: {
    reference: string;
    affairId?: string;
    data: RecordData;
  }) => void;
  onCancel?: () => void;
  pending?: boolean;
  error?: string;
  readOnly?: boolean;
  /** Compte connecté : requis pour proposer « Annuler l’affaire ». */
  account?: AccountView;
  /** Appelé après l’annulation réussie de l’affaire depuis ce formulaire. */
  onCancelled?: () => void;
};
const paymentMap: Record<string, RecordKind[]> = {
  Client: ["factureClient"],
  Fournisseur: ["factureFournisseur"],
  Frais: ["frais"],
  Commission: ["commission"],
};

export function RecordForm({
  kind,
  record,
  affairId,
  linkedRecords,
  onSubmit,
  onCancel,
  pending,
  error,
  readOnly = false,
  account,
  onCancelled,
}: RecordFormProps) {
  const [reference, setReference] = useState(record?.reference || "");
  const [form, setForm] = useState<RecordData>(record?.data || {});
  const [localError, setLocalError] = useState("");
  const [selectedAffairId, setSelectedAffairId] = useState(
    record?.affairId || affairId || ""
  );
  const automaticReference = isManagedReference(kind);
  const referenceExample = `${managedReferenceSeries(kind)}-AKW-${referenceYear(String(form.date || ""))}-0001`;
  const fields = FIELDS[kind];
  const binding = partyBinding(kind, form);
  const parties = trpc.parties.list.useQuery(
    { type: binding?.type ?? "client", archived: false },
    { enabled: Boolean(binding) && !readOnly, refetchInterval: 30000 }
  );
  const usesCatalog = kind === "cotation" || kind === "chiffrage";
  const catalog = trpc.catalog.list.useQuery(
    { archived: false },
    { enabled: usesCatalog && !readOnly, refetchInterval: 30000 }
  );
  const vatAmountHT =
    kind === "affaire"
      ? record
        ? computeSummary(record, linkedRecords).quoteHT
        : 0
      : typeof form.amountHT === "number"
        ? form.amountHT
        : null;
  useEffect(() => {
    setReference(record?.reference || "");
    setForm(record?.data || {});
    setSelectedAffairId(record?.affairId || affairId || "");
    setLocalError("");
  }, [record, kind, affairId]);
  const selectedNature = String(form.nature || "");
  const selectedFlow = String(form.flow || "");
  const hasCommandLines = Boolean(
    kind === "commande" && form.commandLines && form.commandLines !== "[]"
  );
  const affairs = useMemo(
    () =>
      linkedRecords.filter(
        item => (readOnly || isActiveRecord(item)) && item.kind === "affaire"
      ),
    [linkedRecords, readOnly]
  );
  const availableLinks = useMemo(
    () =>
      linkedRecords.filter(
        item =>
          (readOnly || isActiveRecord(item)) &&
          (!selectedAffairId || item.affairId === selectedAffairId)
      ),
    [linkedRecords, selectedAffairId, readOnly]
  );
  const optionsFor = (field: FieldDef) => {
    if (field.key === "documentId" && kind === "paiement" && selectedNature)
      return availableLinks.filter(item =>
        (paymentMap[selectedNature] || []).includes(item.kind)
      );
    if (field.key === "commandId" && field.linkKind === "commande") {
      const expectedType =
        kind === "factureClient"
          ? "Client"
          : kind === "factureFournisseur" ||
              (kind === "livraison" && selectedFlow === "Réception fournisseur")
            ? "Fournisseur"
            : kind === "livraison" && selectedFlow === "Livraison client"
              ? "Client"
              : undefined;
      return availableLinks.filter(
        item =>
          item.kind === "commande" &&
          (!expectedType || item.data.type === expectedType)
      );
    }
    if (field.linkKinds)
      return availableLinks.filter(item =>
        field.linkKinds?.includes(item.kind)
      );
    if (field.linkKind)
      return availableLinks.filter(item => item.kind === field.linkKind);
    return [];
  };
  const setValue = (key: string, value: string | number | boolean | null) =>
    setForm(current => {
      const next = { ...current, [key]: value };
      const link = partyBinding(kind, current);
      if (link && key === link.nameKey) next[link.idKey] = null;
      if (kind === "commande" && key === "type") {
        next.clientId = null;
        next.supplierId = null;
        next.party = "";
      }
      if (
        key === "commandId" &&
        (kind === "factureClient" || kind === "factureFournisseur")
      ) {
        const command = optionsFor(
          fields.find(field => field.key === "commandId")!
        ).find(item => item.id === value && item.affairId === selectedAffairId);
        if (
          command &&
          (typeof command.data.amountHT === "number" ||
            (typeof command.data.amountHT === "string" &&
              command.data.amountHT.trim() !== "")) &&
          Number.isFinite(Number(command.data.amountHT)) &&
          Number(command.data.amountHT) >= 0
        )
          next.amountHT = Number(command.data.amountHT);
      }
      if (
        (key === "flow" && kind === "livraison") ||
        ((key === "type" || key === "nature") &&
          (kind === "factureClient" ||
            kind === "factureFournisseur" ||
            kind === "paiement"))
      ) {
        next.commandId = null;
        if (kind === "paiement") next.documentId = null;
      }
      return next;
    });
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setLocalError("");
    if (readOnly || pending || !onSubmit) return;
    if (!automaticReference && !reference.trim()) {
      setLocalError("La référence est obligatoire et doit rester unique.");
      return;
    }
    if (kind !== "affaire" && !selectedAffairId) {
      setLocalError("Choisissez l’affaire liée avant d’enregistrer.");
      return;
    }
    const allowedKeys = new Set(FIELDS[kind].map(field => field.key));
    const data = Object.fromEntries(
      Object.entries(form).filter(([key]) => allowedKeys.has(key))
    ) as RecordData;
    onSubmit({
      reference: reference.trim(),
      affairId: kind === "affaire" ? undefined : selectedAffairId,
      data,
    });
  };
  return (
    <form className="record-form" onSubmit={submit}>
      <div className="record-form-top">
        <div>
          <span className="eyebrow">
            {readOnly
              ? "CONSULTATION"
              : record
                ? "MODIFICATION"
                : "NOUVEL ENREGISTREMENT"}
          </span>
          <h2>
            {readOnly
              ? `Consulter ${recordLabel({ kind })}`
              : record
                ? `Modifier ${recordLabel(record)}`
                : `Créer ${KIND_LABELS[kind].toLowerCase()}`}
          </h2>
        </div>
        <div className="version-note">
          {record ? `Version ${record.version}` : "Référence stable"}
        </div>
      </div>
      <fieldset
        disabled={pending}
        style={{ minWidth: 0, padding: 0, margin: 0, border: 0 }}
      >
        <div className="form-grid">
          {binding && !readOnly && (
            <div className="field-group field-span-2">
              <Label htmlFor="record-party-directory">
                {binding.type === "client"
                  ? "Choisir un client enregistré"
                  : "Choisir un fournisseur enregistré"}
              </Label>
              <select
                id="record-party-directory"
                className="select-input"
                value={String(form[binding.idKey] || "")}
                onChange={event => {
                  const id = event.target.value;
                  const party = parties.data?.find(item => item.id === id);
                  setForm(current => {
                    const next = { ...current, [binding.idKey]: id || null };
                    if (party) {
                      next[binding.nameKey] = party.data.name;
                      if (binding.addressKey)
                        next[binding.addressKey] = party.data.address || null;
                    }
                    return next;
                  });
                }}
              >
                <option value="">
                  Saisie libre / aucune fiche sélectionnée
                </option>
                {form[binding.idKey] &&
                  !parties.data?.some(
                    item => item.id === form[binding.idKey]
                  ) && (
                    <option value={String(form[binding.idKey])}>
                      Fiche liée conservée —{" "}
                      {String(form[binding.nameKey] || "")}
                    </option>
                  )}
                {parties.data?.map(item => (
                  <option key={item.id} value={item.id}>
                    {item.data.name} · {item.reference}
                  </option>
                ))}
              </select>
              <span className="field-hint">
                Le nom et l’adresse sont copiés dans ce document.{" "}
                <Link
                  className="text-link"
                  href={
                    binding.type === "client" ? "/clients" : "/fournisseurs"
                  }
                >
                  Ajouter une nouvelle fiche au répertoire
                </Link>
                .
              </span>
              {parties.isLoading && (
                <span className="field-hint">Chargement du répertoire…</span>
              )}
              {parties.error && (
                <span className="field-error">
                  Le répertoire n’a pas pu être chargé. La saisie libre reste
                  disponible.{" "}
                  <button
                    type="button"
                    className="text-link"
                    onClick={() => parties.refetch()}
                  >
                    Réessayer
                  </button>
                </span>
              )}
            </div>
          )}
          {usesCatalog && !readOnly && (
            <div className="field-group field-span-2">
              <Label htmlFor="record-article-catalog">
                Choisir un article du catalogue
              </Label>
              <select
                id="record-article-catalog"
                className="select-input"
                value={String(form.articleId || "")}
                onChange={event => {
                  const article = catalog.data?.find(
                    item => item.id === event.target.value
                  );
                  setForm(current => ({
                    ...current,
                    articleId: article?.id || null,
                    ...(article
                      ? {
                          subject: article.data.name,
                          unit: article.data.unit,
                          buyPrice: article.data.buyPrice,
                          ...(kind === "chiffrage"
                            ? { sellPrice: article.data.sellPrice }
                            : {}),
                        }
                      : {}),
                  }));
                }}
              >
                <option value="">
                  Saisie libre / aucun article sélectionné
                </option>
                {form.articleId &&
                  !catalog.data?.some(item => item.id === form.articleId) && (
                    <option value={String(form.articleId)}>
                      Article lié conservé — {String(form.subject || "")}
                    </option>
                  )}
                {catalog.data?.map(item => (
                  <option key={item.id} value={item.id}>
                    {item.data.name} · {item.reference}
                  </option>
                ))}
              </select>
              <span className="field-hint">
                La désignation, l’unité et les prix disponibles sont préremplis
                et restent ajustables.{" "}
                <Link
                  className="text-link"
                  href="/articles"
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  Ajouter un nouvel article au catalogue
                </Link>
                .
              </span>
              {catalog.isLoading && (
                <span className="field-hint">Chargement du catalogue…</span>
              )}
              {catalog.error && (
                <span className="field-error">
                  Le catalogue n’a pas pu être chargé. La saisie libre reste
                  disponible.{" "}
                  <button
                    type="button"
                    className="text-link"
                    onClick={() => catalog.refetch()}
                  >
                    Réessayer
                  </button>
                </span>
              )}
            </div>
          )}
          <div className="field-group">
            <Label htmlFor="record-reference">
              Référence{" "}
              {!automaticReference && <span className="required-star">*</span>}
            </Label>
            <Input
              id="record-reference"
              required={!automaticReference}
              value={reference}
              readOnly={readOnly || automaticReference}
              onChange={e => setReference(e.target.value)}
              placeholder={
                automaticReference
                  ? "Attribuée automatiquement à l’enregistrement"
                  : "Référence de la pièce"
              }
            />
            <span className="field-hint">
              {automaticReference
                ? record
                  ? "Référence conservée et non modifiable, y compris pour les anciennes pièces."
                  : `Numéro unique attribué par le serveur, au format ${referenceExample}. L’exemple n’est pas une réservation.`
                : "Unique dans le registre. Utilisez un repère compréhensible par l’équipe."}
            </span>
          </div>
          {kind !== "affaire" && (
            <div className="field-group">
              <Label htmlFor="record-affair">
                Affaire liée <span className="required-star">*</span>
              </Label>
              {record || readOnly ? (
                <Input
                  id="record-affair"
                  value={
                    affairs.find(item => item.id === selectedAffairId)
                      ?.reference || selectedAffairId
                  }
                  readOnly
                  className="bg-slate-50"
                />
              ) : (
                <select
                  id="record-affair"
                  className="select-input"
                  required
                  value={selectedAffairId}
                  onChange={event => {
                    setSelectedAffairId(event.target.value);
                    setForm(current => ({
                      ...current,
                      commandId: null,
                      documentId: null,
                    }));
                  }}
                >
                  <option value="">Sélectionner une affaire…</option>
                  {affairs.map(affair => (
                    <option key={affair.id} value={affair.id}>
                      {affair.reference} ·{" "}
                      {String(affair.data.client || "Client")}
                    </option>
                  ))}
                </select>
              )}
              <span className="field-hint">
                Les commandes et documents liés sont filtrés par cette affaire.
              </span>
            </div>
          )}
          {fields
            .filter(field => !field.hidden)
            .map(field =>
              field.key === "quoteReference" ||
              (kind === "livraison" && field.key === "receipt") ? (
                <div className="field-group" key={field.key}>
                  <Label htmlFor={`field-${field.key}`}>{field.label}</Label>
                  <Input
                    id={`field-${field.key}`}
                    readOnly
                    value={String(form[field.key] || "")}
                    placeholder="Attribuée automatiquement à l’enregistrement"
                  />
                  <span className="field-hint">
                    {form[field.key]
                      ? "Référence enregistrée conservée."
                      : "Numérotation automatique, sans saisie manuelle."}
                  </span>
                </div>
              ) : field.key === "quoteVatRate" || field.key === "vatRate" ? (
                <VatChoice
                  key={field.key}
                  fieldKey={field.key}
                  value={form[field.key]}
                  onChange={value => setValue(field.key, value)}
                  required={field.required}
                  readOnly={readOnly}
                  amountHT={vatAmountHT}
                  creditNote={kind !== "affaire" && form.type === "Avoir"}
                />
              ) : (
                <FieldInput
                  key={field.key}
                  field={
                    field.options &&
                    ((["commande", "livraison"].includes(kind) &&
                      field.key === "status") ||
                      (kind === "affaire" && field.key === "stage"))
                      ? {
                          ...field,
                          options: field.options.filter(
                            value =>
                              !["Annulé", "Annulée"].includes(value) ||
                              form[field.key] === value
                          ),
                          hint: "Pour annuler avec motif et traçabilité, utilisez l’action réservée au principal.",
                        }
                      : field
                  }
                  value={form[field.key]}
                  onChange={value => setValue(field.key, value)}
                  linked={optionsFor(field)}
                  readOnly={
                    readOnly || (field.key === "amountHT" && hasCommandLines)
                  }
                />
              )
            )}
        </div>
        {kind === "commande" && (
          <CommandLinesEditor
            value={
              typeof form.commandLines === "string" ? form.commandLines : null
            }
            readOnly={readOnly}
            disabled={pending}
            onChange={value => {
              setForm(current => {
                const next: RecordData = { ...current, commandLines: value };
                try {
                  const lines = parseCommandLines(value);
                  if (lines.length) next.amountHT = commandLinesHT(lines);
                } catch {
                  /* Incomplete rows stay editable; server validates on save. */
                }
                return next;
              });
            }}
          />
        )}
      </fieldset>
      {(localError || error) && (
        <div className="error-callout mt-5">
          <TriangleAlert size={17} />
          <span>{error || localError}</span>
        </div>
      )}
      {readOnly ? (
        <div className="record-form-actions">
          <Button type="button" variant="outline" onClick={onCancel}>
            Fermer
          </Button>
        </div>
      ) : (
        <div className="record-form-actions">
          {kind === "affaire" &&
            record &&
            isActiveRecord(record) &&
            account &&
            onCancelled && (
              <CancellationAction
                account={account}
                record={record}
                target="affaire"
                disabled={pending}
                onChanged={onCancelled}
              />
            )}
          <Button
            type="button"
            variant="outline"
            onClick={onCancel}
            disabled={pending}
          >
            Annuler
          </Button>
          <Button type="submit" disabled={pending}>
            {pending
              ? "Enregistrement…"
              : record
                ? "Enregistrer la version"
                : "Créer l’enregistrement"}
            <Save size={16} />
          </Button>
        </div>
      )}
    </form>
  );
}

function FieldInput({
  field,
  value,
  onChange,
  linked,
  readOnly,
}: {
  field: FieldDef;
  value: unknown;
  onChange: (value: string | number | boolean | null) => void;
  linked: AkwRecord[];
  readOnly?: boolean;
}) {
  const id = `field-${field.key}`;
  const handleChange = (
    event: ChangeEvent<
      HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement
    >
  ) =>
    onChange(
      field.type === "number" || field.type === "percent"
        ? event.target.value === ""
          ? null
          : Number(event.target.value)
        : event.target.value
    );
  const common = {
    id,
    required: field.required,
    name: field.key,
    value: value == null ? "" : String(value),
    disabled: readOnly,
    onChange: handleChange,
  };
  const safeUrl =
    field.type === "url" &&
    typeof value === "string" &&
    /^https?:\/\//i.test(value)
      ? value
      : null;
  if (field.type === "checkbox")
    return (
      <label className="check-card">
        <input
          type="checkbox"
          id={id}
          checked={Boolean(value)}
          disabled={readOnly}
          onChange={e => onChange(e.target.checked)}
        />
        <span>
          <b>{field.label}</b>
          {field.hint && <small>{field.hint}</small>}
        </span>
      </label>
    );
  if (field.type === "textarea")
    return (
      <div className="field-group field-span-2">
        <Label htmlFor={id}>
          {field.label}
          {field.required && <span className="required-star"> *</span>}
        </Label>
        <Textarea
          {...common}
          rows={3}
          placeholder="Saisir une information claire…"
        />
        {field.hint && <span className="field-hint">{field.hint}</span>}
      </div>
    );
  if (field.type === "select" || field.linkKind || field.linkKinds) {
    const selectOptions =
      field.linkKind || field.linkKinds
        ? linked
        : (field.options || []).map(
            item =>
              ({
                id: item,
                reference: item,
                kind: field.key as RecordKind,
              }) as AkwRecord
          );
    return (
      <div className="field-group">
        <Label htmlFor={id}>
          {field.label}
          {field.required && <span className="required-star"> *</span>}
        </Label>
        <select {...common} className="select-input">
          <option value="">Sélectionner…</option>
          {selectOptions.map(option => (
            <option
              key={option.id}
              value={
                field.linkKind || field.linkKinds ? option.id : option.reference
              }
            >
              {field.linkKind || field.linkKinds
                ? `${option.reference} · ${KIND_LABELS[option.kind]}`
                : option.reference}
            </option>
          ))}
        </select>
        {field.hint && <span className="field-hint">{field.hint}</span>}
      </div>
    );
  }
  return (
    <div className="field-group">
      <Label htmlFor={id}>
        {field.label}
        {field.required && <span className="required-star"> *</span>}
      </Label>
      <Input
        {...common}
        type={field.type === "percent" ? "number" : field.type}
        min={field.min}
        max={field.max}
        step={
          field.type === "number" || field.type === "percent"
            ? "any"
            : undefined
        }
        placeholder={field.type === "url" ? "https://…" : undefined}
      />
      {safeUrl && (
        <a
          className="text-link"
          href={safeUrl}
          target="_blank"
          rel="noopener noreferrer"
        >
          Ouvrir le justificatif
        </a>
      )}
      {field.hint && <span className="field-hint">{field.hint}</span>}
    </div>
  );
}
