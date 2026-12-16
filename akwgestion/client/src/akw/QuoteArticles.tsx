import { useMemo, useState } from "react";
import { Plus, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import type { AkwRecord } from "@shared/akw";
import type { CatalogArticle } from "@shared/catalog";
import { Link } from "wouter";
import { gnf, number, str } from "@shared/calculations";
import {
  MAX_QUOTE_LINES_PER_ADD,
  type QuoteLineInput,
} from "@shared/quoteLines";
import { money } from "./types";
import "./QuoteArticles.css";

type QuoteArticlesProps = {
  affair: AkwRecord;
  lines: AkwRecord[];
  onEdit?: (record: AkwRecord) => void;
  includeArchived?: boolean;
};

type DraftLine = {
  subject: string;
  quantity: string;
  unit: string;
  articleId: string;
  buyPrice: string;
  fees: string;
  sellPrice: string;
};

const emptyDraft = (): DraftLine => ({
  subject: "",
  quantity: "1",
  unit: "",
  articleId: "",
  buyPrice: "0",
  fees: "0",
  sellPrice: "",
});

const parseLocaleNumber = (value: string) => {
  const compact = value
    .trim()
    .replace(/\u00a0/g, "")
    .replace(/\s/g, "");
  const normalized =
    compact.includes(",") && compact.includes(".")
      ? compact.lastIndexOf(",") > compact.lastIndexOf(".")
        ? compact.replace(/\./g, "").replace(",", ".")
        : compact.replace(/,/g, "")
      : compact.replace(/,/g, ".");
  if (!normalized) return Number.NaN;
  return Number(normalized);
};

const validVatRate = (affair: AkwRecord) => {
  const raw = affair.data.quoteVatRate;
  if (typeof raw !== "number") return null;
  const rate = raw;
  return Number.isFinite(rate) && rate >= 0 && rate <= 100 ? rate : null;
};

const quoteLinesFor = (
  affair: AkwRecord,
  lines: AkwRecord[],
  includeArchived = false
) =>
  lines.filter(
    line =>
      (includeArchived || !line.archived) &&
      line.kind === "chiffrage" &&
      line.affairId === affair.id
  );

function lineTotal(record: AkwRecord) {
  return gnf(
    number(record.data, "quantity") * number(record.data, "sellPrice")
  );
}

export function QuoteArticles({
  affair,
  lines,
  onEdit,
  includeArchived = false,
}: QuoteArticlesProps) {
  const activeLines = useMemo(
    () => quoteLinesFor(affair, lines, includeArchived),
    [affair, lines, includeArchived]
  );
  const totalHT = useMemo(
    () => gnf(activeLines.reduce((total, line) => total + lineTotal(line), 0)),
    [activeLines]
  );
  const vatRate = validVatRate(affair);
  const vat = vatRate === null ? null : gnf((totalHT * vatRate) / 100);
  const ttc = vat === null ? null : totalHT + vat;

  return (
    <section className="quote-articles" aria-labelledby="quote-articles-title">
      <div className="quote-articles-heading">
        <div>
          <span className="eyebrow">ARTICLES DU DEVIS</span>
          <h2 id="quote-articles-title">Articles et prestations</h2>
          <p className="quote-articles-caption">
            Les coûts internes restent masqués et ne figurent pas dans ce
            tableau.
          </p>
        </div>
        <span className="quote-articles-count">
          {activeLines.length} article{activeLines.length === 1 ? "" : "s"}
        </span>
      </div>

      {activeLines.length === 0 ? (
        <p className="quote-articles-empty">
          Aucun article — Ajoutez les articles du devis
        </p>
      ) : (
        <div
          className="quote-articles-table"
          role="table"
          aria-label="Articles du devis"
        >
          <div className="quote-articles-row quote-articles-head" role="row">
            <span role="columnheader">Référence</span>
            <span role="columnheader">Désignation</span>
            <span role="columnheader">Qté / unité</span>
            <span role="columnheader">Prix vente HT</span>
            <span role="columnheader">Total HT</span>
            {onEdit && <span role="columnheader" aria-label="Actions" />}
          </div>
          {activeLines.map(line => {
            const subject = str(line.data, "subject");
            const unit = str(line.data, "unit");
            return (
              <div className="quote-articles-row" role="row" key={line.id}>
                <span
                  className="quote-article-reference"
                  data-label="Référence"
                  role="cell"
                >
                  {line.reference || "—"}
                </span>
                <span
                  className="quote-article-subject"
                  data-label="Désignation"
                  role="cell"
                >
                  {subject || "Désignation non renseignée"}
                </span>
                <span
                  className="quote-article-quantity"
                  data-label="Qté / unité"
                  role="cell"
                >
                  {number(line.data, "quantity")} {unit}
                </span>
                <span
                  className="quote-article-price"
                  data-label="Prix vente HT"
                  role="cell"
                >
                  {money(number(line.data, "sellPrice"))}
                </span>
                <span
                  className="quote-article-total"
                  data-label="Total HT"
                  role="cell"
                >
                  {money(lineTotal(line))}
                </span>
                {onEdit && (
                  <span className="quote-article-action" role="cell">
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={() => onEdit(line)}
                      aria-label={`Modifier ${subject || line.reference || "l’article"}`}
                    >
                      Modifier
                    </Button>
                  </span>
                )}
              </div>
            );
          })}
        </div>
      )}

      <div className="quote-articles-totals" aria-label="Totaux du devis">
        <div>
          <span>Total HT</span>
          <strong>{money(totalHT)}</strong>
        </div>
        <div>
          <span>
            {vatRate === null ? "TVA non renseignée" : `TVA (${vatRate} %)`}
          </span>
          <strong>{money(vat)}</strong>
        </div>
        <div className="quote-articles-grand-total">
          <span>Total TTC</span>
          <strong>{money(ttc)}</strong>
        </div>
      </div>
    </section>
  );
}

type AddQuoteArticlesFormProps = {
  affair: AkwRecord;
  onSubmit: (lines: QuoteLineInput[]) => void;
  onCancel: () => void;
  pending: boolean;
  error?: string;
  catalog?: CatalogArticle[];
  catalogLoading?: boolean;
  catalogError?: boolean;
};

const amountError = (label: string, value: string) => {
  if (!value.trim()) return `${label} est requis (saisir 0 si nécessaire).`;
  const parsed = parseLocaleNumber(value);
  if (!Number.isFinite(parsed)) return `${label} doit être un nombre valide.`;
  if (!Number.isInteger(parsed))
    return `${label} doit être un montant entier en GNF.`;
  if (parsed < 0) return `${label} ne peut pas être négatif.`;
  if (parsed > 1e12)
    return `${label} ne peut pas dépasser 1 000 000 000 000 GNF.`;
  return "";
};

const quantityError = (value: string) => {
  if (!value.trim()) return "La quantité est requise.";
  const parsed = parseLocaleNumber(value);
  if (!Number.isFinite(parsed))
    return "La quantité doit être un nombre valide.";
  if (parsed < 0.001 || parsed > 1e6)
    return "La quantité doit être comprise entre 0,001 et 1 000 000.";
  return "";
};

function validateDraft(draft: DraftLine) {
  const subject = draft.subject.trim();
  if (!subject) return "La désignation est obligatoire.";
  if (subject.length > 500)
    return "La désignation ne peut pas dépasser 500 caractères.";
  if (draft.unit.length > 500)
    return "L’unité ne peut pas dépasser 500 caractères.";
  const quantityMessage = quantityError(draft.quantity);
  if (quantityMessage) return quantityMessage;
  const buyMessage = amountError("Le coût d’achat HT", draft.buyPrice);
  if (buyMessage) return buyMessage;
  const feesMessage = amountError("Les frais internes", draft.fees);
  if (feesMessage) return feesMessage;
  return amountError("Le prix de vente HT", draft.sellPrice);
}

const draftTotal = (draft: DraftLine) => {
  const quantity = parseLocaleNumber(draft.quantity);
  const sellPrice = parseLocaleNumber(draft.sellPrice);
  if (!Number.isFinite(quantity) || !Number.isFinite(sellPrice)) return 0;
  return gnf(quantity * sellPrice);
};

export function AddQuoteArticlesForm({
  affair,
  onSubmit,
  onCancel,
  pending,
  error,
  catalog = [],
  catalogLoading,
  catalogError,
}: AddQuoteArticlesFormProps) {
  const [drafts, setDrafts] = useState<DraftLine[]>([emptyDraft()]);
  const [cardErrors, setCardErrors] = useState<string[]>([]);
  const [localError, setLocalError] = useState("");
  const totalNewLines = useMemo(
    () => gnf(drafts.reduce((total, draft) => total + draftTotal(draft), 0)),
    [drafts]
  );

  const updateDraft = (
    index: number,
    field: keyof DraftLine,
    value: string
  ) => {
    setDrafts(current =>
      current.map((draft, draftIndex) =>
        draftIndex === index ? { ...draft, [field]: value } : draft
      )
    );
    setCardErrors(current =>
      current.map((message, errorIndex) =>
        errorIndex === index ? "" : message
      )
    );
    setLocalError("");
  };

  const addDraft = () => {
    if (drafts.length < MAX_QUOTE_LINES_PER_ADD)
      setDrafts(current => [...current, emptyDraft()]);
  };

  const removeDraft = (index: number) => {
    if (drafts.length <= 1) return;
    setDrafts(current =>
      current.filter((_, draftIndex) => draftIndex !== index)
    );
    setCardErrors(current =>
      current.filter((_, errorIndex) => errorIndex !== index)
    );
  };

  const submit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (pending) return;
    setLocalError("");
    const errors = drafts.map(validateDraft);
    setCardErrors(errors);
    if (errors.some(Boolean)) return;
    if (drafts.length > MAX_QUOTE_LINES_PER_ADD) {
      setLocalError(
        `Vous ne pouvez ajouter que ${MAX_QUOTE_LINES_PER_ADD} articles par enregistrement.`
      );
      return;
    }
    onSubmit(
      drafts.map(draft => ({
        subject: draft.subject.trim(),
        quantity: parseLocaleNumber(draft.quantity),
        unit: draft.unit.trim() || undefined,
        articleId: draft.articleId || undefined,
        buyPrice: parseLocaleNumber(draft.buyPrice),
        fees: parseLocaleNumber(draft.fees),
        sellPrice: parseLocaleNumber(draft.sellPrice),
      }))
    );
  };

  return (
    <form className="quote-articles-form" onSubmit={submit}>
      <div className="quote-articles-form-heading">
        <div>
          <span className="eyebrow">NOUVEL AJOUT GROUPÉ</span>
          <h2>Ajouter des articles au devis</h2>
          <p>
            Les articles existants sont conservés. L’ajout remet le devis en
            brouillon, à soumettre ensuite au principal.
          </p>
        </div>
        <span className="quote-articles-form-count">
          {drafts.length} / {MAX_QUOTE_LINES_PER_ADD}
        </span>
      </div>

      <fieldset className="quote-articles-fieldset" disabled={pending}>
        <div className="quote-articles-cards">
          {drafts.map((draft, index) => {
            const errorMessage = cardErrors[index];
            const baseId = `quote-article-${index + 1}`;
            return (
              <article className="quote-articles-card" key={index}>
                <div className="quote-articles-card-heading">
                  <h3>Article {index + 1}</h3>
                  {drafts.length > 1 && (
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      className="quote-articles-remove"
                      onClick={() => removeDraft(index)}
                      aria-label={`Retirer l’article ${index + 1}`}
                    >
                      <Trash2 size={15} /> Retirer
                    </Button>
                  )}
                </div>
                <div className="field-group">
                  <Label htmlFor={`${baseId}-catalog`}>
                    Article du catalogue
                  </Label>
                  <select
                    id={`${baseId}-catalog`}
                    className="select-input"
                    value={draft.articleId}
                    onChange={event => {
                      const article = catalog.find(
                        item => item.id === event.target.value
                      );
                      setDrafts(current =>
                        current.map((item, position) =>
                          position !== index
                            ? item
                            : {
                                ...item,
                                articleId: article?.id || "",
                                ...(article
                                  ? {
                                      subject: article.data.name,
                                      unit: article.data.unit,
                                      buyPrice:
                                        article.data.buyPrice === null
                                          ? "0"
                                          : String(article.data.buyPrice),
                                      sellPrice:
                                        article.data.sellPrice === null
                                          ? ""
                                          : String(article.data.sellPrice),
                                    }
                                  : {}),
                              }
                        )
                      );
                      setCardErrors(current =>
                        current.map((message, position) =>
                          position === index ? "" : message
                        )
                      );
                    }}
                  >
                    <option value="">
                      Saisie libre / aucun article sélectionné
                    </option>
                    {catalog
                      .filter(item => !item.archived)
                      .map(item => (
                        <option key={item.id} value={item.id}>
                          {item.data.name} · {item.reference}
                        </option>
                      ))}
                  </select>
                  <span className="field-hint">
                    Prix indicatifs, à vérifier pour ce devis.{" "}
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
                  {catalogLoading && (
                    <span className="field-hint">Chargement du catalogue…</span>
                  )}
                  {catalogError && (
                    <span className="field-error">
                      Le catalogue n’a pas pu être chargé. Vous pouvez saisir
                      les articles librement.
                    </span>
                  )}
                </div>
                <div className="quote-articles-input-grid">
                  <div className="field-group quote-articles-field-wide">
                    <Label htmlFor={`${baseId}-subject`}>Désignation</Label>
                    <Input
                      id={`${baseId}-subject`}
                      value={draft.subject}
                      maxLength={500}
                      onChange={event =>
                        updateDraft(index, "subject", event.target.value)
                      }
                      aria-invalid={Boolean(errorMessage)}
                      aria-describedby={
                        errorMessage ? `${baseId}-error` : undefined
                      }
                    />
                  </div>
                  <div className="field-group">
                    <Label htmlFor={`${baseId}-quantity`}>Quantité</Label>
                    <Input
                      id={`${baseId}-quantity`}
                      type="text"
                      inputMode="decimal"
                      value={draft.quantity}
                      onChange={event =>
                        updateDraft(index, "quantity", event.target.value)
                      }
                      aria-invalid={Boolean(errorMessage)}
                    />
                    <span className="field-hint">0,001 à 1 000 000</span>
                  </div>
                  <div className="field-group">
                    <Label htmlFor={`${baseId}-unit`}>
                      Unité (facultative)
                    </Label>
                    <Input
                      id={`${baseId}-unit`}
                      value={draft.unit}
                      maxLength={500}
                      onChange={event =>
                        updateDraft(index, "unit", event.target.value)
                      }
                    />
                  </div>
                </div>

                <details className="quote-articles-internal">
                  <summary>Coûts internes, non imprimés</summary>
                  <p>
                    Les coûts sont estimés à compléter avant validation. Ne
                    renseignez pas un prix réel au hasard : saisissez 0
                    explicitement si l’information manque.
                  </p>
                  <div className="quote-articles-input-grid">
                    <div className="field-group">
                      <Label htmlFor={`${baseId}-buy-price`}>
                        Coût d’achat HT (GNF)
                      </Label>
                      <Input
                        id={`${baseId}-buy-price`}
                        type="text"
                        inputMode="numeric"
                        value={draft.buyPrice}
                        onChange={event =>
                          updateDraft(index, "buyPrice", event.target.value)
                        }
                        aria-invalid={Boolean(errorMessage)}
                      />
                    </div>
                    <div className="field-group">
                      <Label htmlFor={`${baseId}-fees`}>
                        Frais internes (GNF)
                      </Label>
                      <Input
                        id={`${baseId}-fees`}
                        type="text"
                        inputMode="numeric"
                        value={draft.fees}
                        onChange={event =>
                          updateDraft(index, "fees", event.target.value)
                        }
                        aria-invalid={Boolean(errorMessage)}
                      />
                    </div>
                  </div>
                </details>

                <div className="quote-articles-sale-fields">
                  <div className="field-group">
                    <Label htmlFor={`${baseId}-sell-price`}>
                      Prix unitaire vente HT (GNF)
                    </Label>
                    <Input
                      id={`${baseId}-sell-price`}
                      type="text"
                      inputMode="numeric"
                      value={draft.sellPrice}
                      onChange={event =>
                        updateDraft(index, "sellPrice", event.target.value)
                      }
                      aria-invalid={Boolean(errorMessage)}
                    />
                  </div>
                  <div className="quote-articles-draft-total">
                    <span>Total de cette ligne</span>
                    <strong>{money(draftTotal(draft))}</strong>
                  </div>
                </div>
                {errorMessage && (
                  <p
                    id={`${baseId}-error`}
                    className="quote-articles-card-error"
                    role="alert"
                  >
                    Article {index + 1} : {errorMessage}
                  </p>
                )}
              </article>
            );
          })}
        </div>

        <div className="quote-articles-form-tools">
          <Button
            type="button"
            variant="outline"
            onClick={addDraft}
            disabled={drafts.length >= MAX_QUOTE_LINES_PER_ADD}
          >
            <Plus size={16} /> Ajouter un article
          </Button>
          <span>
            Total des nouvelles lignes : <strong>{money(totalNewLines)}</strong>
          </span>
        </div>

        <p className="quote-articles-notice">
          Les coûts estimés sont à compléter avant validation du devis. Ils
          restent internes et ne seront pas imprimés pour le client.
        </p>
      </fieldset>

      {(localError || error) && (
        <p className="quote-articles-form-error" role="alert">
          {localError || error}
        </p>
      )}

      <div className="quote-articles-form-actions">
        <Button
          type="button"
          variant="outline"
          onClick={onCancel}
          disabled={pending}
        >
          Annuler
        </Button>
        <Button type="submit" disabled={pending}>
          {pending ? "Enregistrement…" : "Enregistrer les articles"}
        </Button>
      </div>
    </form>
  );
}
