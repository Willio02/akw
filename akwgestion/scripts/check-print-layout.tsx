import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import path from "node:path";
import assert from "node:assert/strict";
import { PrintableSheet } from "../client/src/akw/PrintPage";
import type { ClientPrintDocument } from "../shared/documents";

// Racine de l'application, relative à ce fichier. Le script tourne depuis
// scripts/ ou, une fois assemblé par pnpm check:print, depuis .print-control/ :
// les deux dossiers sont à la racine de l'application.
const root = path.resolve(import.meta.dirname, "..");
const directory = root + "/.print-control";
mkdirSync(directory, { recursive: true });
const css = readFileSync(root + "/client/src/akw/print.css", "utf8");
const base: ClientPrintDocument = {
  type: "devis",
  title: "DEVIS",
  company: "AKW EQUIPMENT & TRADING SARL",
  reference: "CONTROLE-LOCAL-001",
  date: "2026-12-14",
  version: 4,
  affairReference: "CONTROLE-LOCAL",
  client: "Client de contrôle local",
  clientAddress: "Adresse de contrôle\nConakry",
  subject: "Contrôle isolé de la pagination A4",
  commandReference: null,
  validity: "2026-12-30",
  deadline: null,
  terms: "Conditions de contrôle uniquement. Aucune opération réelle.",
  publicNote: null,
  lines: Array.from({ length: 80 }, (_, i) => ({
    description: `Article ${String(i + 1).padStart(3, "0")} — désignation de contrôle de mise en page avec texte long et unité.`,
    quantity: 2,
    unit: "pièces",
    unitPrice: 100000,
    totalHT: 200000,
  })),
  totals: { ht: 16000000, vatRate: 0, vat: 0, ttc: 16000000 },
  approval: {
    name: "Principal (contrôle local)",
    date: "2026-12-14T12:00:00Z",
  },
};
for (const type of ["devis", "facture", "livraison", "commande"] as const) {
  const document: ClientPrintDocument =
    type === "devis"
      ? base
      : {
          ...base,
          type,
          title:
            type === "livraison"
              ? "BON DE LIVRAISON"
              : type === "commande"
                ? "COMMANDE CLIENT"
                : "FACTURE",
          reference: "CONTROLE-" + type,
          validity: type === "commande" ? null : base.validity,
          terms: type === "commande" ? null : base.terms,
          lines:
            type === "commande"
              ? [
                  {
                    description: base.subject,
                    quantity: null,
                    unit: "",
                    unitPrice: null,
                    totalHT: 200000,
                  },
                ]
              : base.lines.slice(0, 1),
          totals:
            type === "livraison" || type === "commande"
              ? null
              : { ht: 200000, vatRate: 0, vat: 0, ttc: 200000 },
          approval:
            type === "livraison" || type === "commande" ? null : base.approval,
          deadline: type === "facture" ? "2026-12-30" : null,
          commandDetails:
            type === "commande"
              ? {
                  sourceReference: "DEV-SOURCE-CONTROLE",
                  status: "À confirmer",
                  amountHT: 200000,
                }
              : undefined,
        };
  const markup = renderToStaticMarkup(<PrintableSheet document={document} />);
  assert(markup.includes(document.reference));
  assert(markup.includes(document.client));
  assert(!markup.includes("buyPrice"));
  assert(!markup.includes("commission"));
  if (type === "facture") assert(markup.includes("Échéance"));
  if (type === "livraison") {
    assert(!markup.includes("Prix unitaire"));
    assert(markup.includes("Réception client"));
    assert(!markup.includes("Total TTC"));
  }
  if (type === "commande") {
    assert(markup.includes("COMMANDE CLIENT"));
    assert(markup.includes("DEV-SOURCE-CONTROLE"));
    assert(markup.includes("À confirmer"));
    assert(markup.includes("Total commande HT"));
    assert(markup.includes("Pour AKW"));
    assert(!markup.includes("Prix unitaire"));
    assert(!markup.includes("TVA"));
    assert(!markup.includes("Total TTC"));
    assert(!markup.includes("Document validé"));
  }
  writeFileSync(
    `${directory}/${type}.html`,
    `<!doctype html><html lang="fr"><meta charset="UTF-8"><title>Contrôle local ${type}</title><style>*{box-sizing:border-box}body{margin:0}${css}</style><body><div class="client-print-page"><div class="client-print-toolbar">TOOLBAR-NE-DOIT-PAS-IMPRIMER</div>${markup}</div></body></html>\n`
  );
}
const detailedCommand: ClientPrintDocument = {
  ...base,
  type: "commande",
  title: "COMMANDE CLIENT",
  reference: "CONTROLE-ARTICLES",
  validity: null,
  terms: null,
  totals: null,
  approval: null,
  lines: [
    {
      description: "Gants de protection",
      quantity: 2,
      unit: "paire",
      unitPrice: 1500,
      totalHT: 3000,
    },
    {
      description: "Casques de chantier",
      quantity: 4,
      unit: "pièce",
      unitPrice: 2000,
      totalHT: 8000,
    },
  ],
  commandDetails: {
    sourceReference: "DEV-DETAIL",
    status: "À confirmer",
    amountHT: 11000,
  },
};
const detailedMarkup = renderToStaticMarkup(
  <PrintableSheet document={detailedCommand} />
);
assert(detailedMarkup.includes("Prix unitaire HT"));
assert(
  detailedMarkup.includes("Gants de protection") &&
    detailedMarkup.includes("Casques de chantier")
);
writeFileSync(
  `${directory}/commande-articles.html`,
  `<!doctype html><html lang="fr"><meta charset="UTF-8"><style>*{box-sizing:border-box}body{margin:0}${css}</style><body><div class="client-print-page">${detailedMarkup}</div></body></html>\n`
);
console.log(
  "Cinq rendus du composant réel sont contrôlés localement, sans accès à la base."
);
