import { Label } from "@/components/ui/label";
import { documentValues } from "@shared/calculations";
import { money } from "./types";

type VatChoiceProps = {
  fieldKey: "quoteVatRate" | "vatRate";
  value: unknown;
  onChange: (rate: number | null) => void;
  required?: boolean;
  readOnly?: boolean;
  amountHT: number | null;
  creditNote?: boolean;
  inputId?: string;
};

export function VatChoice({
  fieldKey,
  value,
  onChange,
  required,
  readOnly,
  amountHT,
  creditNote = false,
  inputId,
}: VatChoiceProps) {
  const rate =
    typeof value === "number" && Number.isFinite(value) ? value : null;
  const legacy = rate !== null && rate !== 0 && rate !== 18;
  const totals =
    rate !== null && amountHT !== null && Number.isFinite(amountHT)
      ? documentValues({
          data: {
            amountHT,
            vatRate: rate,
            type: creditNote ? "Avoir" : "Facture",
          },
        })
      : null;
  const id = inputId || `field-${fieldKey}`;
  return (
    <div className="field-group field-span-2">
      <Label htmlFor={id}>
        {fieldKey === "quoteVatRate" ? "TVA du devis" : "TVA de la facture"}
        {required && <span className="required-star"> *</span>}
      </Label>
      <select
        id={id}
        name={fieldKey}
        className="select-input"
        required={required}
        disabled={readOnly}
        value={rate === null ? "" : String(rate)}
        onChange={event =>
          onChange(
            event.target.value === "18"
              ? 18
              : event.target.value === "0"
                ? 0
                : null
          )
        }
      >
        <option value="">Choisir Oui ou Non…</option>
        <option value="18">Oui — TVA à 18 %</option>
        <option value="0">Non — sans TVA (0 %)</option>
        {legacy && (
          <option value={String(rate)} disabled>
            Taux existant : {rate} % (conservé)
          </option>
        )}
      </select>
      <span className="field-hint">
        Oui applique 18 %, Non applique 0 %. Aucun choix n’est appliqué sans
        votre sélection.
      </span>
      {legacy && (
        <span className="field-hint">
          Le taux de ce document existant reste inchangé. Choisissez Oui ou Non
          seulement pour le remplacer.
        </span>
      )}
      {totals && (
        <div
          className="grid grid-cols-1 gap-2 rounded-md border p-3 sm:grid-cols-3"
          aria-label="Totaux estimés avec TVA"
        >
          <div>
            <span className="field-hint">Total HT</span>
            <strong className="block">{money(totals.signedHT)}</strong>
          </div>
          <div>
            <span className="field-hint">TVA ({rate} %)</span>
            <strong className="block">
              {money(creditNote ? -totals.vat : totals.vat)}
            </strong>
          </div>
          <div>
            <span className="field-hint">
              Total TTC{creditNote ? " de l’avoir" : ""}
            </span>
            <strong className="block">{money(totals.ttc)}</strong>
          </div>
        </div>
      )}
    </div>
  );
}
