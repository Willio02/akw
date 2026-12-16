import { TRPCError } from "@trpc/server";
import {
  FIELDS,
  type RecordData,
  type RecordKind,
  type AkwRecord,
} from "../shared/akw";
import { documentValues, number, str } from "../shared/calculations";
import {
  commandLinesHT,
  parseCommandLines,
  serializeCommandLines,
  type CommandLine,
  MAX_COMMAND_LINES_JSON_LENGTH,
} from "../shared/commandLines";
const bad = (message: string): never => {
  throw new TRPCError({ code: "BAD_REQUEST", message });
};
const iso = /^\d{4}-\d{2}-\d{2}$/;
export function validateRecordData(
  kind: RecordKind,
  source: RecordData
): RecordData {
  const data: RecordData = {};
  const fields = FIELDS[kind];
  for (const key of Object.keys(source))
    if (!fields.some(f => f.key === key)) bad(`Champ non autorisé : ${key}.`);
  let commandLines: CommandLine[] | null = null;
  if (
    kind === "commande" &&
    source.commandLines !== undefined &&
    source.commandLines !== null &&
    source.commandLines !== ""
  ) {
    if (typeof source.commandLines !== "string")
      bad("Articles de la commande : chaîne JSON attendue.");
    const rawCommandLines = source.commandLines as string;
    if (rawCommandLines.length > MAX_COMMAND_LINES_JSON_LENGTH)
      bad("Articles de la commande : texte trop long.");
    try {
      commandLines = parseCommandLines(rawCommandLines);
    } catch (error) {
      bad(
        error instanceof Error
          ? error.message
          : "Articles de la commande : valeur invalide."
      );
    }
  }
  for (const field of fields) {
    if (kind === "commande" && field.key === "commandLines") {
      data.commandLines = commandLines
        ? serializeCommandLines(commandLines)
        : null;
      continue;
    }
    if (kind === "commande" && field.key === "amountHT" && commandLines) {
      data.amountHT = commandLinesHT(commandLines);
      continue;
    }
    const value = source[field.key];
    if (field.type === "checkbox") {
      if (value !== undefined && value !== null && typeof value !== "boolean")
        bad(`${field.label} : valeur invalide.`);
      data[field.key] = Boolean(value);
      continue;
    }
    if (value === undefined || value === null || value === "") {
      if (field.required) bad(`${field.label} : champ obligatoire.`);
      data[field.key] = null;
      continue;
    }
    if (["number", "percent"].includes(field.type)) {
      if (typeof value !== "number" || !Number.isFinite(value))
        bad(`${field.label} : nombre attendu.`);
      const n = value as number;
      if (n < (field.min ?? -1e12) || n > (field.max ?? 1e12))
        bad(`${field.label} : valeur hors limite.`);
      if (
        field.type === "number" &&
        field.key !== "quantity" &&
        !Number.isInteger(n)
      )
        bad(`${field.label} : montant entier en GNF attendu.`);
      if (field.key === "quantity" && n > 1e6) bad("Quantité trop élevée.");
      data[field.key] = n;
      continue;
    }
    if (typeof value !== "string") bad(`${field.label} : texte attendu.`);
    const text = (value as string).trim();
    if (field.required && !text) bad(`${field.label} : champ obligatoire.`);
    if (
      text.length >
      (field.type === "textarea" ? 4000 : field.type === "url" ? 2000 : 500)
    )
      bad(`${field.label} : texte trop long.`);
    if (field.type === "date") {
      if (
        !iso.test(text) ||
        Number.isNaN(Date.parse(text)) ||
        new Date(text).toISOString().slice(0, 10) !== text
      )
        bad(`${field.label} : date invalide.`);
    }
    if (
      field.type === "select" &&
      field.options &&
      !field.options.includes(text)
    )
      bad(`${field.label} : choix invalide.`);
    if (field.type === "url") {
      try {
        const url = new URL(text);
        if (
          !["https:", "http:"].includes(url.protocol) ||
          url.username ||
          url.password
        )
          bad("Lien de justificatif non autorisé.");
      } catch {
        bad("Lien de justificatif invalide : utiliser une adresse HTTPS.");
      }
    }
    data[field.key] = text || null;
  }
  if (
    kind === "cotation" &&
    data.status === "Retenu" &&
    (!data.responseDate || data.buyPrice === null)
  )
    bad("Une offre retenue doit avoir une date de réponse et un prix.");
  if (kind === "factureClient" || kind === "factureFournisseur") {
    if (data.type === "Facture" && !data.deadline)
      bad("Une facture doit avoir une échéance.");
    if (data.deadline && str(data, "deadline") < str(data, "date"))
      bad("L’échéance ne peut pas précéder la date de facture.");
    if (kind === "factureFournisseur") {
      const r = { data } as AkwRecord;
      if (number(data, "nonRecoverableVAT") > documentValues(r).vat)
        bad("La TVA non récupérable ne peut pas dépasser la TVA calculée.");
    }
  }
  if (
    kind === "livraison" &&
    data.status === "Complet" &&
    (!data.date || !data.receipt)
  )
    bad(
      "Une livraison complète doit avoir une date réelle et une référence de preuve."
    );
  if (kind === "paiement") {
    if (number(data, "amount") === 0) bad("Un paiement ne peut pas être nul.");
    if (str(data, "date") > new Date().toISOString().slice(0, 10))
      bad(
        "Le paiement doit être un mouvement réellement effectué, pas une date future."
      );
  }
  if (kind === "commission") {
    if (data.mode === "Fixe" && data.fixed === null)
      bad("Le montant fixe est obligatoire.");
    if (data.mode !== "Fixe" && data.rate === null)
      bad("Le taux contractuel est obligatoire.");
  }
  return data;
}
