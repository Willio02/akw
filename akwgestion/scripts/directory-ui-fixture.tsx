// Local UI-only fixture: no authentication bypass, database access or email.
import React, { useState } from "react";
import { createRoot } from "react-dom/client";
import { PartyDirectoryPage } from "../client/src/akw/PartyDirectory";
import { ArticleCatalogPage } from "../client/src/akw/ArticleCatalog";
import { RecordForm } from "../client/src/akw/forms";
import { AddQuoteArticlesForm } from "../client/src/akw/QuoteArticles";
import { stores } from "./directory-trpc-fixture";
const g = window as any;
const affair: any = {
  id: "90000000-0000-4000-8000-000000000099",
  kind: "affaire",
  reference: "AFF-LOCAL",
  data: { client: "Client libre", quoteVatRate: 0 },
  version: 1,
  archived: false,
};
function Fixture() {
  const [mode, setMode] = useState("clients"),
    [role, setRole] = useState("principal");
  g.setDirectoryMode = setMode;
  g.setDirectoryRole = setRole;
  const account: any = {
    id: 1,
    name: "Contrôle local",
    email: "local@example.invalid",
    active: true,
    role,
    mustChangePassword: false,
  };
  if (mode === "clients" || mode === "suppliers")
    return (
      <PartyDirectoryPage
        key={mode + role}
        account={account}
        onLogout={() => {}}
        type={mode === "clients" ? "client" : "supplier"}
      />
    );
  if (mode === "catalog")
    return (
      <ArticleCatalogPage
        key={mode + role}
        account={account}
        onLogout={() => {}}
      />
    );
  if (mode.startsWith("vat-")) {
    const invoice = mode === "vat-client" || mode === "vat-supplier";
    const kind =
      mode === "vat-client"
        ? "factureClient"
        : mode === "vat-supplier"
          ? "factureFournisseur"
          : "affaire";
    const record: any = {
      ...affair,
      kind,
      affairId: invoice ? affair.id : null,
      data: invoice
        ? {
            party: "Contact de contrôle",
            subject: "Prestation",
            date: "2026-12-14",
            deadline: "2026-12-30",
            type: "Facture",
            amountHT: 100000,
            vatRate: null,
            nonRecoverableVAT: 0,
          }
        : {
            ...affair.data,
            date: "2026-12-14",
            activity: "Autre",
            subject: "Prestation",
            stage: "Chiffrage",
            quoteVatRate:
              mode === "vat-legacy" ? 5 : mode === "vat-readonly" ? 18 : null,
          },
    };
    const line: any = {
      id: "local-line",
      kind: "chiffrage",
      affairId: affair.id,
      archived: false,
      data: { quantity: 2, sellPrice: 1500, buyPrice: 700, fees: 0 },
    };
    return (
      <div style={{ padding: 16, maxWidth: 1100, margin: "auto" }}>
        <RecordForm
          key={mode}
          kind={kind}
          record={record}
          affairId={affair.id}
          linkedRecords={[affair, line]}
          readOnly={mode === "vat-readonly"}
          onCancel={() => {}}
          onSubmit={data => {
            g.capturedDocument = data;
          }}
        />
      </div>
    );
  }
  return (
    <div style={{ padding: 16, maxWidth: 1100, margin: "auto" }}>
      {mode === "quote" ? (
        <AddQuoteArticlesForm
          affair={affair}
          catalog={stores.article}
          pending={false}
          onCancel={() => {}}
          onSubmit={data => {
            g.capturedQuote = data;
          }}
        />
      ) : (
        <RecordForm
          key={mode}
          kind={mode === "affair" ? "affaire" : "cotation"}
          affairId={affair.id}
          linkedRecords={[affair]}
          onCancel={() => {}}
          onSubmit={data => {
            g.capturedDocument = data;
          }}
        />
      )}
    </div>
  );
}
createRoot(document.getElementById("root")!).render(<Fixture />);
