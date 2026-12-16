import type { AkwRecord } from "./akw";
import { isActiveRecord } from "./cancellations";

export type CommandLine = {
  description: string;
  quantity: number;
  unit: string;
  unitPrice: number;
};

export const MAX_COMMAND_LINES = 100;
export const MAX_COMMAND_LINES_JSON_LENGTH = 100_000;
export const MAX_COMMAND_LINE_TOTAL = 1_000_000_000_000;

const error = (message: string): never => {
  throw new Error(`Lignes de commande : ${message}`);
};

const lineTotal = (line: CommandLine) => line.quantity * line.unitPrice;

function validateArray(value: unknown): CommandLine[] {
  if (!Array.isArray(value)) error("un tableau JSON est attendu.");
  const array = value as unknown[];
  if (array.length < 1 || array.length > MAX_COMMAND_LINES)
    error(`le tableau doit contenir de 1 à ${MAX_COMMAND_LINES} lignes.`);

  const lines: CommandLine[] = array.map((raw: unknown, index: number) => {
    if (!raw || typeof raw !== "object" || Array.isArray(raw))
      error(`la ligne ${index + 1} doit être un objet.`);
    const object = raw as Record<string, unknown>;
    const keys = Object.keys(object).sort();
    const expected = ["description", "quantity", "unit", "unitPrice"];
    if (
      keys.length !== expected.length ||
      keys.some((key, keyIndex) => key !== expected[keyIndex])
    )
      error(`la ligne ${index + 1} contient des propriétés non autorisées.`);

    const rawDescription = object.description;
    if (typeof rawDescription !== "string")
      error(`la désignation de la ligne ${index + 1} doit être un texte.`);
    const description = (rawDescription as string).trim();
    if (description.length < 1 || description.length > 500)
      error(
        `la désignation de la ligne ${index + 1} doit contenir de 1 à 500 caractères.`
      );

    const rawUnit = object.unit;
    if (typeof rawUnit !== "string")
      error(`l’unité de la ligne ${index + 1} doit être un texte.`);
    const unit = (rawUnit as string).trim();
    if (unit.length > 100)
      error(
        `l’unité de la ligne ${index + 1} ne peut pas dépasser 100 caractères.`
      );

    const rawQuantity = object.quantity;
    if (
      typeof rawQuantity !== "number" ||
      !Number.isFinite(rawQuantity) ||
      rawQuantity <= 0 ||
      rawQuantity > 1e6
    )
      error(
        `la quantité de la ligne ${index + 1} doit être finie, strictement positive et au plus égale à 1 000 000.`
      );

    const rawUnitPrice = object.unitPrice;
    if (
      typeof rawUnitPrice !== "number" ||
      !Number.isFinite(rawUnitPrice) ||
      !Number.isInteger(rawUnitPrice) ||
      rawUnitPrice < 0 ||
      rawUnitPrice > MAX_COMMAND_LINE_TOTAL
    )
      error(
        `le prix unitaire de la ligne ${index + 1} doit être un entier GNF entre 0 et 1 000 000 000 000.`
      );

    const line: CommandLine = {
      description,
      quantity: rawQuantity as number,
      unit,
      unitPrice: rawUnitPrice as number,
    };
    if (Math.round(lineTotal(line)) > MAX_COMMAND_LINE_TOTAL)
      error(`le total de la ligne ${index + 1} dépasse 1 000 000 000 000 GNF.`);
    return line;
  });

  const total = lines.reduce(
    (sum: number, line: CommandLine) => sum + Math.round(lineTotal(line)),
    0
  );
  if (!Number.isFinite(total) || Math.round(total) > MAX_COMMAND_LINE_TOTAL)
    error("la somme des lignes ne peut pas dépasser 1 000 000 000 000 GNF.");
  return lines;
}

/**
 * Parses the persisted JSON field. Missing, null, and blank values represent
 * an old command without line detail; any other value must be strict JSON.
 */
export function parseCommandLines(value: unknown): CommandLine[] {
  if (value === undefined || value === null) return [];
  if (typeof value !== "string") error("la valeur doit être une chaîne JSON.");
  const text = value as string;
  if (!text.trim()) return [];
  if (text.length > MAX_COMMAND_LINES_JSON_LENGTH)
    error("la chaîne JSON ne peut pas dépasser 100 000 caractères.");

  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    error("la chaîne JSON est invalide.");
  }
  return validateArray(parsed);
}

/** Serializes validated lines; an empty editor is stored as an absent value. */
export function serializeCommandLines(lines: CommandLine[]): string {
  if (!Array.isArray(lines)) error("un tableau de lignes est attendu.");
  if (lines.length === 0) return "";
  const validated = validateArray(lines);
  const serialized = JSON.stringify(validated);
  if (serialized.length > MAX_COMMAND_LINES_JSON_LENGTH)
    error("la chaîne JSON ne peut pas dépasser 100 000 caractères.");
  return serialized;
}

export function commandLinesHT(lines: CommandLine[]): number {
  if (!Array.isArray(lines)) error("un tableau de lignes est attendu.");
  if (lines.length === 0) return 0;
  const total = validateArray(lines).reduce(
    (sum: number, line: CommandLine) => sum + Math.round(lineTotal(line)),
    0
  );
  return Math.round(total);
}

/** Copies only public selling fields from the active quote lines of an affair. */
export function quoteCommandLines(
  affairId: string,
  all: AkwRecord[]
): string | null {
  const lines = all
    .filter(
      record =>
        isActiveRecord(record) &&
        record.kind === "chiffrage" &&
        record.affairId === affairId
    )
    .sort((a, b) => {
      const referenceOrder = a.reference.localeCompare(b.reference);
      if (referenceOrder !== 0) return referenceOrder;
      return String(a.data.subject ?? "").localeCompare(
        String(b.data.subject ?? "")
      );
    })
    .map(record => ({
      description: record.data.subject,
      quantity: record.data.quantity,
      unit: record.data.unit ?? "",
      unitPrice: record.data.sellPrice,
    }));

  return lines.length
    ? serializeCommandLines(lines as unknown as CommandLine[])
    : null;
}
