import { useMemo } from "react";
import "./CommandLinesEditor.css";
import {
  commandLinesHT,
  parseCommandLines,
  type CommandLine,
} from "@shared/commandLines";

type CommandLinesEditorProps = {
  value: string | null | undefined;
  onChange: (value: string) => void;
  readOnly?: boolean;
  disabled?: boolean;
};

type DraftLine = {
  description: string;
  quantity: string;
  unit: string;
  unitPrice: string;
};

const emptyLine = (): DraftLine => ({
  description: "",
  quantity: "",
  unit: "",
  unitPrice: "",
});

function draftLines(value: string | null | undefined): DraftLine[] {
  if (!value || !value.trim()) return [];
  try {
    const lines = parseCommandLines(value);
    return lines.map(line => ({
      description: line.description,
      quantity: String(line.quantity),
      unit: line.unit,
      unitPrice: String(line.unitPrice),
    }));
  } catch {
    try {
      const raw = JSON.parse(value) as unknown;
      if (Array.isArray(raw) && raw.length) {
        return raw.map(item => {
          const line = (item || {}) as Record<string, unknown>;
          return {
            description: String(line.description ?? ""),
            quantity: String(line.quantity ?? ""),
            unit: String(line.unit ?? ""),
            unitPrice: String(line.unitPrice ?? ""),
          };
        });
      }
    } catch {
      // Keep one editable row while the controlled JSON is temporarily invalid.
    }
    return [emptyLine()];
  }
}

function jsonForDrafts(lines: DraftLine[]) {
  if (!lines.length) return "";
  return JSON.stringify(
    lines.map(line => ({
      description: line.description,
      quantity: line.quantity === "" ? "" : Number(line.quantity),
      unit: line.unit,
      unitPrice: line.unitPrice === "" ? "" : Number(line.unitPrice),
    }))
  );
}

function parsedDraftLines(lines: DraftLine[]): CommandLine[] {
  return lines.flatMap(line => {
    const quantity = Number(line.quantity);
    const unitPrice = Number(line.unitPrice);
    if (
      !line.description.trim() ||
      !Number.isFinite(quantity) ||
      quantity <= 0 ||
      !Number.isFinite(unitPrice) ||
      !Number.isInteger(unitPrice) ||
      unitPrice < 0
    )
      return [];
    return [
      {
        description: line.description.trim(),
        quantity,
        unit: line.unit.trim(),
        unitPrice,
      },
    ];
  });
}

export function CommandLinesEditor({
  value,
  onChange,
  readOnly = false,
  disabled = false,
}: CommandLinesEditorProps) {
  const lines = useMemo(() => draftLines(value), [value]);
  const canEdit = !readOnly && !disabled;
  const total = useMemo(() => {
    try {
      return commandLinesHT(parsedDraftLines(lines));
    } catch {
      return 0;
    }
  }, [lines]);

  const update = (index: number, key: keyof DraftLine, next: string) => {
    const nextLines = lines.map((line, lineIndex) =>
      lineIndex === index ? { ...line, [key]: next } : line
    );
    onChange(jsonForDrafts(nextLines));
  };

  const add = () => onChange(jsonForDrafts([...lines, emptyLine()]));
  const remove = (index: number) =>
    onChange(
      jsonForDrafts(lines.filter((_, lineIndex) => lineIndex !== index))
    );

  return (
    <section
      className="command-lines-editor"
      aria-label="Articles de la commande"
    >
      <div className="command-lines-editor-heading">
        <span className="eyebrow">ARTICLES DE LA COMMANDE</span>
        <p>
          {readOnly
            ? "Détail conservé de cette commande."
            : "Renseignez les articles, quantités et prix unitaires HT. Le montant de la commande est calculé à partir des lignes complètes."}
        </p>
      </div>
      {lines.length === 0 && (
        <p className="field-hint">
          Aucun détail d’article enregistré. Le montant HT saisi de la commande
          est conservé.
        </p>
      )}
      <div className="command-lines-editor-list">
        {lines.map((line, index) => {
          const number = index + 1;
          return (
            <fieldset
              className="command-lines-editor-line"
              key={number}
              disabled={disabled}
            >
              <legend>Article {number}</legend>
              <label>
                Désignation article {number}
                <input
                  type="text"
                  value={line.description}
                  readOnly={readOnly}
                  maxLength={500}
                  aria-label={`Désignation article ${number}`}
                  onChange={event =>
                    update(index, "description", event.target.value)
                  }
                />
              </label>
              <label>
                Quantité article {number}
                <input
                  type="text"
                  inputMode="decimal"
                  value={line.quantity}
                  readOnly={readOnly}
                  aria-label={`Quantité article ${number}`}
                  onChange={event =>
                    update(index, "quantity", event.target.value)
                  }
                />
              </label>
              <label>
                Unité article {number}
                <input
                  type="text"
                  value={line.unit}
                  readOnly={readOnly}
                  maxLength={100}
                  aria-label={`Unité article ${number}`}
                  onChange={event => update(index, "unit", event.target.value)}
                />
              </label>
              <label>
                Prix unitaire article {number}
                <input
                  type="text"
                  inputMode="numeric"
                  value={line.unitPrice}
                  readOnly={readOnly}
                  aria-label={`Prix unitaire article ${number}`}
                  onChange={event =>
                    update(index, "unitPrice", event.target.value)
                  }
                />
              </label>
              {!readOnly && (
                <button
                  type="button"
                  disabled={disabled}
                  onClick={() => remove(index)}
                  aria-label={`Retirer l’article ${number}`}
                >
                  Retirer
                </button>
              )}
            </fieldset>
          );
        })}
      </div>
      {!readOnly && (
        <button
          type="button"
          disabled={disabled || lines.length >= 100}
          onClick={add}
        >
          Ajouter un article à la commande
        </button>
      )}
      {lines.length > 0 && (
        <output aria-label="Total HT des articles de la commande">
          Total des articles HT : {new Intl.NumberFormat("fr-FR").format(total)}{" "}
          GNF
        </output>
      )}
    </section>
  );
}
