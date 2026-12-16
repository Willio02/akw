// Actual screens with only the API transport isolated; never part of production.
import React, { useState } from "react";
import { createRoot } from "react-dom/client";
import {
  JournalPage,
  AffairDetailPage,
  AffairsPage,
} from "../client/src/akw/pages";
import { CancellationsPage } from "../client/src/akw/CancellationsPage";
import { PrintPage } from "../client/src/akw/PrintPage";
import { affairId } from "./submission-trpc-fixture";
const g = window as any;
function Fixture() {
  const [mode, setMode] = useState("detail"),
    [role, setRole] = useState("principal");
  g.setSubmissionMode = setMode;
  g.setSubmissionRole = setRole;
  const account: any = {
    id: 1,
    name: "Contrôle local",
    email: "local@example.invalid",
    role,
    active: true,
    mustChangePassword: false,
  };
  if (mode === "cancellations")
    return (
      <CancellationsPage
        key={mode + role}
        account={account}
        onLogout={() => {}}
      />
    );
  if (mode === "affairs")
    return (
      <AffairsPage key={mode + role} account={account} onLogout={() => {}} />
    );
  if (mode === "print")
    return (
      <PrintPage type="commande" id="90000000-0000-4000-8000-000000000098" />
    );
  if (["factureClient", "factureFournisseur"].includes(mode))
    return (
      <JournalPage
        key={mode + role}
        account={account}
        kind={mode as "factureClient" | "factureFournisseur"}
        onLogout={() => {}}
      />
    );
  if (
    ["commands", "livraison", "frais", "paiement", "commission"].includes(mode)
  )
    return (
      <JournalPage
        key={mode + role}
        account={account}
        kind={
          mode === "commands"
            ? "commande"
            : (mode as "livraison" | "frais" | "paiement" | "commission")
        }
        onLogout={() => {}}
      />
    );
  return (
    <AffairDetailPage
      key={mode + role}
      account={account}
      id={affairId}
      onLogout={() => {}}
    />
  );
}
createRoot(document.getElementById("root")!).render(<Fixture />);
