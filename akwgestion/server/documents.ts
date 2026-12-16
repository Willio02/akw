import { TRPCError } from "@trpc/server";
import { z } from "zod";
import { getDb } from "./db";
import { requireAccount } from "./accounts";
import { router, publicProcedure } from "./_core/trpc";
import { akwRecords } from "../drizzle/akwSchema";
import type { AkwRecord } from "../shared/akw";
import type { ClientPrintDocument, PrintType } from "../shared/documents";
import { documentValues, gnf, number, str } from "../shared/calculations";
import {
  commandLinesHT,
  parseCommandLines,
  type CommandLine,
} from "../shared/commandLines";
import { isActiveRecord } from "../shared/cancellations";
import { assertConfirmed } from "./reviews";

const company = "AKW EQUIPMENT & TRADING SARL";
function refuse(message: string): never {
  throw new TRPCError({ code: "FORBIDDEN", message });
}
function missing(): never {
  throw new TRPCError({
    code: "NOT_FOUND",
    message: "Document ou affaire introuvable.",
  });
}
function commandDate(value: unknown): value is string {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value))
    return false;
  const [year, month, day] = value.split("-").map(Number);
  const parsed = new Date(Date.UTC(year, month - 1, day));
  return (
    parsed.getUTCFullYear() === year &&
    parsed.getUTCMonth() === month - 1 &&
    parsed.getUTCDate() === day
  );
}
function commandAmount(value: unknown): number {
  if (
    (typeof value !== "number" && typeof value !== "string") ||
    (typeof value === "string" && !value.trim())
  )
    refuse("La commande doit comporter un montant HT numérique.");
  const amount = Number(value);
  if (!Number.isFinite(amount) || amount < 0)
    refuse("Le montant HT de la commande doit être fini et positif ou nul.");
  return gnf(amount);
}

// Return an explicit client DTO, never the source JSON or a spread of internal data.
export function buildClientPrintDocument(
  type: PrintType,
  id: string,
  all: AkwRecord[]
): ClientPrintDocument {
  const record = all.find(r => r.id === id && isActiveRecord(r));
  if (!record) missing();
  const affair =
    type === "devis"
      ? record
      : all.find(
          r =>
            r.id === record.affairId &&
            r.kind === "affaire" &&
            isActiveRecord(r)
        );
  if (!affair || affair.kind !== "affaire") missing();
  const base: ClientPrintDocument = {
    type,
    title: "",
    company,
    reference: record.reference,
    date: "",
    version: record.version,
    affairReference: affair.reference,
    client: str(affair.data, "client"),
    clientAddress: str(affair.data, "clientAddress"),
    subject: str(affair.data, "subject"),
    commandReference: null,
    validity: null,
    deadline: null,
    terms: null,
    publicNote: null,
    lines: [],
    totals: null,
    approval: null,
  };
  if (type === "devis") {
    if (record.kind !== "affaire")
      refuse("Le devis doit être ouvert depuis son dossier d’affaire.");
    assertConfirmed(record, all);
    const lines = all
      .filter(
        r => isActiveRecord(r) && r.kind === "chiffrage" && r.affairId === id
      )
      .sort((a, b) => a.reference.localeCompare(b.reference));
    if (
      !lines.length ||
      !record.data.quoteReference ||
      !record.data.quoteDate ||
      record.data.quoteVatRate === null ||
      record.data.quoteVatRate === undefined
    )
      refuse(
        "Le devis doit comporter une référence, une date, un taux TVA explicite et au moins une ligne."
      );
    base.title = "DEVIS";
    base.reference = str(record.data, "quoteReference");
    base.date = str(record.data, "quoteDate");
    base.validity = str(record.data, "quoteValidity") || null;
    base.terms = str(record.data, "quoteTerms") || null;
    base.lines = lines.map(line => ({
      description: str(line.data, "subject"),
      quantity: number(line.data, "quantity"),
      unit: str(line.data, "unit"),
      unitPrice: number(line.data, "sellPrice"),
      totalHT: gnf(
        number(line.data, "quantity") * number(line.data, "sellPrice")
      ),
    }));
    const ht = gnf(
      base.lines.reduce((sum, line) => sum + (line.totalHT ?? 0), 0)
    );
    const vatRate = number(record.data, "quoteVatRate");
    const vat = gnf((ht * vatRate) / 100);
    base.totals = { ht, vatRate, vat, ttc: ht + vat };
  } else if (type === "commande") {
    if (record.kind !== "commande" || record.data.type !== "Client")
      refuse("Seules les commandes clients peuvent être imprimées.");
    if (!commandDate(record.data.date))
      refuse("La commande doit comporter une date valide.");
    const commandClient = str(record.data, "party").trim();
    const affairClient = str(affair.data, "client").trim();
    const effectiveClient = commandClient || affairClient;
    let commandLines: CommandLine[] = [];
    try {
      commandLines = parseCommandLines(record.data.commandLines);
    } catch (error) {
      refuse(
        error instanceof Error
          ? error.message
          : "Les articles de la commande sont invalides."
      );
    }
    const amountHT = commandLines.length
      ? commandLinesHT(commandLines)
      : commandAmount(record.data.amountHT);
    base.title = "COMMANDE CLIENT";
    base.date = record.data.date;
    base.client = effectiveClient;
    base.clientAddress =
      effectiveClient && effectiveClient === affairClient
        ? str(affair.data, "clientAddress")
        : "";
    base.subject = str(record.data, "subject");
    base.lines = commandLines.length
      ? commandLines.map(line => ({
          description: line.description,
          quantity: line.quantity,
          unit: line.unit,
          unitPrice: line.unitPrice,
          totalHT: Math.round(line.quantity * line.unitPrice),
        }))
      : [
          {
            description: base.subject,
            quantity: null,
            unit: "",
            unitPrice: null,
            totalHT: amountHT,
          },
        ];
    base.commandDetails = {
      sourceReference: str(record.data, "source"),
      status: str(record.data, "status"),
      amountHT,
    };
  } else if (type === "facture") {
    if (record.kind !== "factureClient")
      refuse(
        "Seules les factures clients et leurs avoirs peuvent être imprimés pour le client."
      );
    assertConfirmed(record, all);
    const values = documentValues(record);
    const credit = record.data.type === "Avoir";
    base.title = credit ? "AVOIR" : "FACTURE";
    base.client = str(record.data, "party");
    base.clientAddress = str(record.data, "clientAddress");
    base.date = str(record.data, "date");
    base.deadline = str(record.data, "deadline") || null;
    base.subject = str(record.data, "subject");
    base.terms = str(record.data, "paymentTerms") || null;
    base.publicNote = str(record.data, "publicNote") || null;
    base.lines = [
      {
        description: base.subject,
        quantity: null,
        unit: "",
        unitPrice: null,
        totalHT: values.signedHT,
      },
    ];
    base.totals = {
      ht: values.signedHT,
      vatRate: number(record.data, "vatRate"),
      vat: credit ? -values.vat : values.vat,
      ttc: values.ttc,
    };
  } else {
    if (
      record.kind !== "livraison" ||
      !["Livraison client", "Prestation réalisée"].includes(
        str(record.data, "flow")
      ) ||
      ["Annulé", "Prévu"].includes(str(record.data, "status")) ||
      !record.data.date
    )
      refuse(
        "Un bon client exige une livraison ou prestation réellement effectuée, datée et non annulée."
      );
    const command = all.find(
      r =>
        r.id === record.data.commandId &&
        r.kind === "commande" &&
        isActiveRecord(r) &&
        r.affairId === record.affairId &&
        r.data.type === "Client"
    );
    if (!command)
      refuse("La commande client liée est introuvable ou incohérente.");
    base.title =
      record.data.flow === "Prestation réalisée"
        ? "BON DE PRESTATION"
        : "BON DE LIVRAISON";
    base.client = str(command.data, "party") || base.client;
    base.reference = str(record.data, "receipt") || record.reference;
    base.date = str(record.data, "date");
    base.subject = str(record.data, "subject");
    base.commandReference = command.reference;
    base.publicNote = str(record.data, "publicNote") || null;
    base.lines = [
      {
        description: base.subject,
        quantity: number(record.data, "quantity"),
        unit: str(record.data, "unit"),
        unitPrice: null,
        totalHT: null,
      },
    ];
  }
  if (type === "devis" || type === "facture")
    base.approval = {
      name: str(record.data, "_reviewBy"),
      date: str(record.data, "_reviewDate"),
    };
  if (type === "facture" && record.data.commandId) {
    const command = all.find(
      r =>
        r.id === record.data.commandId &&
        r.kind === "commande" &&
        isActiveRecord(r) &&
        r.affairId === record.affairId &&
        r.data.type === "Client"
    );
    if (!command)
      refuse("La commande client liée est introuvable ou incohérente.");
    base.commandReference = command.reference;
  }
  return base;
}

export const documentsRouter = router({
  printable: publicProcedure
    .input(
      z.object({
        type: z.enum(["devis", "facture", "livraison", "commande"]),
        id: z.string().uuid(),
      })
    )
    .query(async ({ ctx, input }) => {
      requireAccount(
        ctx.account,
        input.type === "facture" ? "finance" : "operations",
        false
      );
      const db = await getDb();
      if (!db)
        throw new TRPCError({
          code: "INTERNAL_SERVER_ERROR",
          message: "Base de données indisponible.",
        });
      const all = (await db.select().from(akwRecords)) as AkwRecord[];
      return buildClientPrintDocument(input.type, input.id, all);
    }),
});
