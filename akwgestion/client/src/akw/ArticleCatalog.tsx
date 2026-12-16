import { useEffect, useMemo, useState } from "react";
import type { FormEvent, ReactNode } from "react";
import {
  Archive,
  Check,
  FileText,
  Loader2,
  PackageSearch,
  Pencil,
  Plus,
  Search,
  ShieldAlert,
  X,
} from "lucide-react";
import type { AccountView } from "@shared/akw";
import {
  canWriteCatalog,
  emptyArticleData,
  type ArticleData,
  type CatalogArticle,
} from "@shared/catalog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { trpc } from "@/lib/trpc";
import { PageFrame, PageHeader } from "./pages";
import "./ArticleCatalog.css";

type ArticleFormProps = {
  record?: CatalogArticle;
  pending?: boolean;
  error?: string;
  readOnly?: boolean;
  onSubmit: (data: ArticleData) => void;
  onCancel: () => void;
};

type FormValues = {
  name: string;
  category: string;
  unit: string;
  buyPrice: string;
  sellPrice: string;
  notes: string;
};

type FormErrors = Partial<Record<keyof FormValues, string>>;

const MAX_PRICE = 1_000_000_000_000;
const numberFormatter = new Intl.NumberFormat("fr-FR", {
  maximumFractionDigits: 0,
});
const dateFormatter = new Intl.DateTimeFormat("fr-FR", {
  day: "2-digit",
  month: "short",
  year: "numeric",
});

function valuesFromRecord(record?: CatalogArticle): FormValues {
  const data = record?.data || emptyArticleData();
  return {
    name: data.name || "",
    category: data.category || "",
    unit: data.unit || "",
    buyPrice: data.buyPrice == null ? "" : String(data.buyPrice),
    sellPrice: data.sellPrice == null ? "" : String(data.sellPrice),
    notes: data.notes || "",
  };
}

function priceLabel(value: number | null) {
  return value == null ? "—" : `${numberFormatter.format(value)} GNF`;
}

function articleDate(value: Date | string) {
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime())
    ? "Date inconnue"
    : dateFormatter.format(date);
}

function validatePrice(
  raw: string,
  label: string
): { value: number | null; error?: string } {
  const value = raw.trim();
  if (!value) return { value: null };
  if (!/^\d+(?:[,.]\d+)?$/.test(value)) {
    return {
      value: null,
      error: `${label} doit être un montant entier en GNF.`,
    };
  }
  const normalized = value.replace(",", ".");
  const parsed = Number(normalized);
  if (!Number.isFinite(parsed) || !Number.isInteger(parsed)) {
    return {
      value: null,
      error: `${label} doit être un nombre entier, sans fraction.`,
    };
  }
  if (parsed < 0 || parsed > MAX_PRICE) {
    return {
      value: null,
      error: `${label} doit être compris entre 0 et 1 000 000 000 000 GNF.`,
    };
  }
  return { value: parsed };
}

function validateForm(values: FormValues): {
  errors: FormErrors;
  data?: ArticleData;
} {
  const errors: FormErrors = {};
  const name = values.name.trim();
  const category = values.category.trim();
  const unit = values.unit.trim();
  const notes = values.notes.trim();
  if (!name) errors.name = "Le nom de l’article est obligatoire.";
  else if (name.length > 500) errors.name = "500 caractères maximum.";
  if (category.length > 120) errors.category = "120 caractères maximum.";
  if (unit.length > 80) errors.unit = "80 caractères maximum.";
  if (notes.length > 2000) errors.notes = "2 000 caractères maximum.";

  const buy = validatePrice(values.buyPrice, "Le prix d’achat");
  const sell = validatePrice(values.sellPrice, "Le prix de vente");
  if (buy.error) errors.buyPrice = buy.error;
  if (sell.error) errors.sellPrice = sell.error;

  if (Object.keys(errors).length) return { errors };
  return {
    errors,
    data: {
      name,
      category,
      unit,
      buyPrice: buy.value,
      sellPrice: sell.value,
      notes,
    },
  };
}

function FormField({
  id,
  label,
  required,
  error,
  hint,
  children,
}: {
  id: string;
  label: string;
  required?: boolean;
  error?: string;
  hint?: string;
  children: ReactNode;
}) {
  return (
    <div className="article-catalog-field">
      <Label htmlFor={id}>
        {label}{" "}
        {required && <span className="article-catalog-required">*</span>}
      </Label>
      {children}
      {hint && !error && <span className="article-catalog-hint">{hint}</span>}
      {error && <span className="article-catalog-field-error">{error}</span>}
    </div>
  );
}

export function ArticleForm({
  record,
  pending = false,
  error,
  readOnly = false,
  onSubmit,
  onCancel,
}: ArticleFormProps) {
  const [values, setValues] = useState<FormValues>(() =>
    valuesFromRecord(record)
  );
  const [errors, setErrors] = useState<FormErrors>({});

  useEffect(() => {
    setValues(valuesFromRecord(record));
    setErrors({});
  }, [record?.id, record?.version]);

  const setValue = (key: keyof FormValues, value: string) => {
    setValues(current => ({ ...current, [key]: value }));
    setErrors(current => ({ ...current, [key]: undefined }));
  };

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (pending || readOnly) return;
    const result = validateForm(values);
    setErrors(result.errors);
    if (result.data) onSubmit(result.data);
  };

  return (
    <form className="article-catalog-form" onSubmit={submit} noValidate>
      <div className="article-catalog-modal-heading">
        <span className="eyebrow">CATALOGUE PARTAGÉ</span>
        <h2>
          {readOnly
            ? "Consulter l’article"
            : record
              ? "Modifier l’article"
              : "Nouvel article"}
        </h2>
        <p>
          Les prix sont indicatifs et peuvent être modifiés lors de la cotation
          ; ce catalogue ne constitue pas une gestion de stock.
        </p>
        {record && (
          <span className="article-catalog-version">
            Référence {record.reference} · version {record.version}
          </span>
        )}
      </div>

      {error && (
        <div className="article-catalog-form-error" role="alert">
          <ShieldAlert size={17} />
          <span>{error}</span>
        </div>
      )}

      <fieldset
        disabled={pending || readOnly}
        className="article-catalog-fieldset"
      >
        <div className="article-catalog-form-grid">
          <FormField
            id="article-name"
            label="Nom de l’article"
            required
            error={errors.name}
            hint={`${values.name.length}/500`}
          >
            <Input
              id="article-name"
              value={values.name}
              maxLength={500}
              onChange={event => setValue("name", event.target.value)}
              autoFocus={!readOnly}
            />
          </FormField>
          <FormField
            id="article-category"
            label="Catégorie"
            error={errors.category}
            hint={`${values.category.length}/120`}
          >
            <Input
              id="article-category"
              value={values.category}
              maxLength={120}
              onChange={event => setValue("category", event.target.value)}
            />
          </FormField>
          <FormField
            id="article-unit"
            label="Unité"
            error={errors.unit}
            hint={`${values.unit.length}/80`}
          >
            <Input
              id="article-unit"
              value={values.unit}
              maxLength={80}
              onChange={event => setValue("unit", event.target.value)}
              placeholder="pièce, m, forfait…"
            />
          </FormField>
          <div className="article-catalog-price-note">
            <FileText size={16} />
            <span>
              Montants en GNF, hors taxes. Laissez vide si le prix n’est pas
              encore connu.
            </span>
          </div>
          <FormField
            id="article-buy-price"
            label="Prix d’achat HT"
            error={errors.buyPrice}
            hint="Entier de 0 à 1 000 000 000 000"
          >
            <Input
              id="article-buy-price"
              type="text"
              inputMode="decimal"
              value={values.buyPrice}
              onChange={event => setValue("buyPrice", event.target.value)}
              placeholder="Non renseigné"
            />
          </FormField>
          <FormField
            id="article-sell-price"
            label="Prix de vente HT"
            error={errors.sellPrice}
            hint="Entier de 0 à 1 000 000 000 000"
          >
            <Input
              id="article-sell-price"
              type="text"
              inputMode="decimal"
              value={values.sellPrice}
              onChange={event => setValue("sellPrice", event.target.value)}
              placeholder="Non renseigné"
            />
          </FormField>
          <FormField
            id="article-notes"
            label="Notes"
            error={errors.notes}
            hint={`${values.notes.length}/2 000`}
          >
            <Textarea
              id="article-notes"
              value={values.notes}
              maxLength={2000}
              onChange={event => setValue("notes", event.target.value)}
              rows={4}
            />
          </FormField>
        </div>
      </fieldset>

      <div className="article-catalog-form-actions">
        <Button
          type="button"
          variant="ghost"
          onClick={onCancel}
          disabled={pending}
        >
          {readOnly ? "Fermer" : "Annuler"}
        </Button>
        {!readOnly && (
          <Button type="submit" disabled={pending}>
            {pending ? (
              <Loader2 className="animate-spin" size={16} />
            ) : (
              <Check size={16} />
            )}
            {pending
              ? "Enregistrement…"
              : record
                ? "Enregistrer"
                : "Créer l’article"}
          </Button>
        )}
      </div>
    </form>
  );
}

function ArticleModal({
  children,
  pending,
  onClose,
}: {
  children: ReactNode;
  pending: boolean;
  onClose: () => void;
}) {
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !pending) onClose();
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [onClose, pending]);

  const close = () => {
    if (!pending) onClose();
  };

  return (
    <div className="article-catalog-modal" role="dialog" aria-modal="true">
      <button
        className="article-catalog-modal-scrim"
        aria-label="Fermer"
        onClick={close}
        disabled={pending}
      />
      <div className="article-catalog-modal-card">
        <button
          className="article-catalog-modal-close"
          type="button"
          onClick={close}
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

function CatalogLoading() {
  return (
    <div className="article-catalog-loading">
      <Loader2 className="animate-spin" size={18} /> Chargement du catalogue…
    </div>
  );
}

function CatalogError({ error }: { error: unknown }) {
  const message = (error as { message?: string } | null)?.message;
  return (
    <div className="article-catalog-error" role="alert">
      <ShieldAlert size={18} />
      <span>
        {message || "Le catalogue ne peut pas être chargé pour le moment."}
      </span>
    </div>
  );
}

export function ArticleCatalogPage({
  account,
  onLogout,
}: {
  account: AccountView;
  onLogout: () => void;
}) {
  const utils = trpc.useUtils();
  const writable = canWriteCatalog(account);
  const principal = account.role === "principal";
  const [search, setSearch] = useState("");
  const [showArchived, setShowArchived] = useState(false);
  const [editor, setEditor] = useState<{
    record?: CatalogArticle;
    version?: number;
    readOnly: boolean;
  } | null>(null);
  const [formError, setFormError] = useState("");
  const [archiveError, setArchiveError] = useState("");

  const list = trpc.catalog.list.useQuery({ archived: showArchived });
  const save = trpc.catalog.save.useMutation({
    onSuccess: async () => {
      await utils.catalog.list.invalidate({ archived: showArchived });
      setEditor(null);
      setFormError("");
    },
    onError: error =>
      setFormError(
        error.message ||
          "L’enregistrement a échoué. Vos saisies sont conservées."
      ),
  });
  const archive = trpc.catalog.archive.useMutation({
    onSuccess: async () => {
      setArchiveError("");
      await utils.catalog.list.invalidate({ archived: showArchived });
    },
    onError: error => setArchiveError(error.message || "L’archivage a échoué."),
  });

  const articles = (list.data || []) as CatalogArticle[];
  const filtered = useMemo(() => {
    const needle = search.trim().toLocaleLowerCase("fr");
    if (!needle) return articles;
    return articles.filter(article =>
      `${article.reference} ${article.data.name} ${article.data.category}`
        .toLocaleLowerCase("fr")
        .includes(needle)
    );
  }, [articles, search]);

  const openCreate = () => {
    save.reset();
    setFormError("");
    setEditor({ readOnly: false });
  };

  const openEdit = (record: CatalogArticle) => {
    save.reset();
    setFormError("");
    setEditor({
      record,
      version: record.version,
      readOnly: !writable || record.archived,
    });
  };

  const closeEditor = () => {
    if (!save.isPending) setEditor(null);
  };

  const confirmArchive = (record: CatalogArticle) => {
    if (!principal || archive.isPending) return;
    if (
      window.confirm(
        `Archiver l’article « ${record.data.name} » (${record.reference}) ?`
      )
    ) {
      setArchiveError("");
      archive.mutate({ id: record.id, version: record.version });
    }
  };

  return (
    <PageFrame account={account} onLogout={onLogout}>
      <PageHeader
        eyebrow="RÉFÉRENTIEL COMMERCIAL"
        title="Catalogue d’articles"
        description="Un référentiel partagé pour retrouver rapidement les articles et leurs prix indicatifs."
        action={
          writable && (
            <Button onClick={openCreate}>
              <Plus size={16} /> Nouvel article
            </Button>
          )
        }
      />

      {archiveError && (
        <div className="article-catalog-error" role="alert">
          <ShieldAlert size={18} /> <span>{archiveError}</span>
        </div>
      )}
      {list.error && <CatalogError error={list.error} />}

      <section className="panel article-catalog-panel">
        <div className="article-catalog-toolbar">
          <div className="article-catalog-search">
            <Search size={17} />
            <Input
              value={search}
              onChange={event => setSearch(event.target.value)}
              placeholder="Rechercher un nom, une référence ou une catégorie…"
              aria-label="Rechercher dans le catalogue"
            />
          </div>
          <label className="article-catalog-archive-toggle">
            <input
              type="checkbox"
              checked={showArchived}
              onChange={event => setShowArchived(event.target.checked)}
            />
            <span>Afficher les archives</span>
          </label>
          <span className="article-catalog-count">
            {filtered.length} article{filtered.length === 1 ? "" : "s"}
          </span>
        </div>

        {list.isLoading ? (
          <CatalogLoading />
        ) : filtered.length === 0 ? (
          <div className="article-catalog-empty">
            <div className="article-catalog-empty-icon">
              <PackageSearch size={21} />
            </div>
            <h2>
              {articles.length
                ? "Aucun résultat"
                : showArchived
                  ? "Aucun article archivé"
                  : "Le catalogue est vide"}
            </h2>
            <p>
              {articles.length
                ? "Modifiez votre recherche pour retrouver un article."
                : showArchived
                  ? "Les articles archivés apparaîtront ici après une action d’archivage."
                  : "Aucun article de démonstration n’est préchargé. Créez un article réel pour commencer."}
            </p>
            {writable && !articles.length && !showArchived && (
              <Button
                className="article-catalog-empty-action"
                onClick={openCreate}
              >
                <Plus size={15} /> Créer le premier article
              </Button>
            )}
          </div>
        ) : (
          <div
            className="article-catalog-table"
            role="table"
            aria-label="Articles du catalogue"
          >
            <div
              className="article-catalog-row article-catalog-head"
              role="row"
            >
              <span>Référence</span>
              <span>Article</span>
              <span>Catégorie</span>
              <span>Unité</span>
              <span>Prix indicatifs HT</span>
              <span />
            </div>
            {filtered.map(article => (
              <div className="article-catalog-row" role="row" key={article.id}>
                <span
                  className="article-catalog-reference"
                  data-label="Référence"
                >
                  {article.reference}
                </span>
                <span className="article-catalog-name" data-label="Article">
                  <strong>{article.data.name}</strong>
                  <small>Mis à jour le {articleDate(article.updatedAt)}</small>
                </span>
                <span
                  className="article-catalog-category"
                  data-label="Catégorie"
                >
                  {article.data.category || "—"}
                </span>
                <span className="article-catalog-unit" data-label="Unité">
                  {article.data.unit || "—"}
                </span>
                <span
                  className="article-catalog-prices"
                  data-label="Prix indicatifs HT"
                >
                  <span>
                    Achat <b>{priceLabel(article.data.buyPrice)}</b>
                  </span>
                  <span>
                    Vente <b>{priceLabel(article.data.sellPrice)}</b>
                  </span>
                </span>
                <span className="article-catalog-actions">
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => openEdit(article)}
                  >
                    {writable && !article.archived ? (
                      <Pencil size={14} />
                    ) : (
                      <FileText size={14} />
                    )}
                    {writable && !article.archived ? "Modifier" : "Consulter"}
                  </Button>
                  {principal && !article.archived && (
                    <Button
                      size="sm"
                      variant="ghost"
                      className="article-catalog-archive-button"
                      onClick={() => confirmArchive(article)}
                      disabled={archive.isPending}
                    >
                      <Archive size={14} /> Archiver
                    </Button>
                  )}
                  {article.archived && (
                    <span className="article-catalog-archived-badge">
                      Archivé
                    </span>
                  )}
                </span>
              </div>
            ))}
          </div>
        )}
      </section>

      {editor && (
        <ArticleModal pending={save.isPending} onClose={closeEditor}>
          <ArticleForm
            record={editor.record}
            pending={save.isPending}
            error={formError || (save.error ? save.error.message : undefined)}
            readOnly={editor.readOnly}
            onCancel={closeEditor}
            onSubmit={data => {
              if (save.isPending) return;
              setFormError("");
              save.mutate({
                ...(editor.record
                  ? { id: editor.record.id, version: editor.version }
                  : {}),
                data,
              });
            }}
          />
        </ArticleModal>
      )}
    </PageFrame>
  );
}
