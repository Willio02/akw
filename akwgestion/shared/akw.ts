export type AkwRole = "principal" | "operations" | "finance" | "lecture";
export type AccountView = {
  id: number;
  name: string;
  email: string;
  role: AkwRole;
  active: boolean;
  mustChangePassword: boolean;
};
export const KIND_LABELS = {
  affaire: "Affaires",
  cotation: "Cotations fournisseurs",
  chiffrage: "Chiffrage & devis",
  commande: "Commandes",
  livraison: "Livraisons",
  factureClient: "Factures clients",
  factureFournisseur: "Factures fournisseurs",
  frais: "Frais",
  paiement: "Paiements",
  commission: "Commissions",
} as const;
export type RecordKind = keyof typeof KIND_LABELS;
export type RecordData = Record<string, string | number | boolean | null>;
export type AkwRecord = {
  id: string;
  kind: RecordKind;
  affairId: string | null;
  reference: string;
  data: RecordData;
  version: number;
  archived: boolean;
  createdBy: number;
  updatedBy: number;
  createdAt: Date;
  updatedAt: Date;
};
export const OPERATIONS_KINDS: RecordKind[] = [
  "affaire",
  "cotation",
  "chiffrage",
  "commande",
  "livraison",
];
export const FINANCE_KINDS: RecordKind[] = [
  "factureClient",
  "factureFournisseur",
  "frais",
  "paiement",
  "commission",
];
export const ACTIVITIES = [
  "Commerce / import-export",
  "Transport / logistique",
  "EPI",
  "Pièces de rechange",
  "Prestations de services",
  "Autre",
];
export const STAGES = [
  "Demande reçue",
  "Consultation fournisseurs",
  "Chiffrage",
  "Devis envoyé",
  "Commande reçue",
  "Achat en cours",
  "Livraison en cours",
  "Livré",
  "Facturé",
  "Clôturé",
  "Perdu",
  "Annulé",
];
export type FieldDef = {
  key: string;
  label: string;
  type:
    | "text"
    | "textarea"
    | "number"
    | "date"
    | "select"
    | "percent"
    | "checkbox"
    | "url";
  required?: boolean;
  options?: string[];
  hint?: string;
  min?: number;
  max?: number;
  linkKind?: RecordKind;
  linkKinds?: RecordKind[];
  hidden?: boolean;
};
export const FIELDS: Record<RecordKind, FieldDef[]> = {
  affaire: [
    { key: "date", label: "Date de la demande", type: "date", required: true },
    { key: "client", label: "Client", type: "text", required: true },
    { key: "clientId", label: "Fiche client", type: "text", hidden: true },
    {
      key: "clientAddress",
      label: "Adresse client (impression)",
      type: "textarea",
    },
    {
      key: "activity",
      label: "Activité",
      type: "select",
      options: ACTIVITIES,
      required: true,
    },
    {
      key: "subject",
      label: "Objet / prestation",
      type: "textarea",
      required: true,
    },
    { key: "responsible", label: "Responsable", type: "text" },
    {
      key: "stage",
      label: "Étape",
      type: "select",
      options: STAGES,
      required: true,
    },
    { key: "deadline", label: "Réponse attendue le", type: "date" },
    { key: "clientRequest", label: "Référence demande client", type: "text" },
    { key: "quoteReference", label: "Référence devis client", type: "text" },
    { key: "quoteDate", label: "Date du devis client", type: "date" },
    { key: "quoteValidity", label: "Validité du devis", type: "date" },
    {
      key: "quoteVatRate",
      label: "TVA du devis (%) — explicite avant soumission",
      type: "percent",
      min: 0,
      max: 100,
    },
    {
      key: "quoteTerms",
      label: "Conditions du devis (texte client)",
      type: "textarea",
    },
    { key: "introducer", label: "Un apporteur intervient", type: "checkbox" },
    { key: "attachment", label: "Lien du dossier", type: "url" },
    { key: "notes", label: "Observations", type: "textarea" },
  ],
  cotation: [
    {
      key: "date",
      label: "Date de consultation",
      type: "date",
      required: true,
    },
    { key: "supplier", label: "Fournisseur", type: "text", required: true },
    {
      key: "supplierId",
      label: "Fiche fournisseur",
      type: "text",
      hidden: true,
    },
    {
      key: "articleId",
      label: "Article du catalogue",
      type: "text",
      hidden: true,
    },
    {
      key: "subject",
      label: "Article / prestation",
      type: "text",
      required: true,
    },
    {
      key: "quantity",
      label: "Quantité",
      type: "number",
      required: true,
      min: 0.001,
    },
    { key: "unit", label: "Unité", type: "text" },
    { key: "deadline", label: "Réponse attendue", type: "date" },
    { key: "responseDate", label: "Date de réponse", type: "date" },
    {
      key: "supplierQuote",
      label: "Référence offre fournisseur",
      type: "text",
    },
    {
      key: "buyPrice",
      label: "Prix unitaire achat HT (GNF)",
      type: "number",
      min: 0,
    },
    { key: "fees", label: "Frais estimés (GNF)", type: "number", min: 0 },
    { key: "validity", label: "Validité offre", type: "date" },
    {
      key: "status",
      label: "Statut",
      type: "select",
      options: ["Demandé", "Offre reçue", "Retenu", "Non retenu", "Expiré"],
      required: true,
    },
    { key: "attachment", label: "Lien offre / justificatif", type: "url" },
  ],
  chiffrage: [
    {
      key: "subject",
      label: "Article / prestation",
      type: "text",
      required: true,
    },
    {
      key: "quantity",
      label: "Quantité",
      type: "number",
      required: true,
      min: 0.001,
    },
    { key: "unit", label: "Unité", type: "text" },
    { key: "supplier", label: "Fournisseur retenu", type: "text" },
    {
      key: "supplierId",
      label: "Fiche fournisseur",
      type: "text",
      hidden: true,
    },
    {
      key: "articleId",
      label: "Article du catalogue",
      type: "text",
      hidden: true,
    },
    { key: "supplierQuote", label: "Référence offre retenue", type: "text" },
    {
      key: "buyPrice",
      label: "Prix unitaire achat HT (GNF)",
      type: "number",
      required: true,
      min: 0,
    },
    {
      key: "fees",
      label: "Frais affectés à cette ligne (GNF)",
      type: "number",
      required: true,
      min: 0,
      hint: "Ne compter ce budget qu’une fois.",
    },
    {
      key: "sellPrice",
      label: "Prix unitaire vente HT (GNF)",
      type: "number",
      required: true,
      min: 0,
    },
    { key: "attachment", label: "Lien devis", type: "url" },
  ],
  commande: [
    { key: "date", label: "Date commande", type: "date", required: true },
    {
      key: "type",
      label: "Type",
      type: "select",
      options: ["Client", "Fournisseur"],
      required: true,
    },
    {
      key: "party",
      label: "Client / fournisseur",
      type: "text",
      required: true,
    },
    { key: "clientId", label: "Fiche client", type: "text", hidden: true },
    {
      key: "supplierId",
      label: "Fiche fournisseur",
      type: "text",
      hidden: true,
    },
    { key: "source", label: "Référence devis / offre", type: "text" },
    { key: "subject", label: "Objet / lot", type: "textarea", required: true },
    {
      key: "amountHT",
      label: "Montant HT (GNF)",
      type: "number",
      required: true,
      min: 0,
    },
    {
      key: "commandLines",
      label: "Articles de la commande",
      type: "textarea",
      hidden: true,
    },
    { key: "deadline", label: "Livraison prévue", type: "date" },
    {
      key: "status",
      label: "Statut",
      type: "select",
      options: ["À confirmer", "Confirmée", "En cours", "Exécutée", "Annulée"],
      required: true,
    },
    { key: "attachment", label: "Lien bon de commande", type: "url" },
  ],
  livraison: [
    {
      key: "commandId",
      label: "Commande liée",
      type: "select",
      linkKind: "commande",
      required: true,
    },
    {
      key: "flow",
      label: "Flux",
      type: "select",
      options: [
        "Réception fournisseur",
        "Livraison client",
        "Prestation réalisée",
      ],
      required: true,
    },
    {
      key: "subject",
      label: "Article / prestation",
      type: "text",
      required: true,
    },
    {
      key: "quantity",
      label: "Quantité de ce mouvement",
      type: "number",
      required: true,
      min: 0.001,
    },
    { key: "unit", label: "Unité", type: "text" },
    { key: "deadline", label: "Date prévue", type: "date" },
    { key: "date", label: "Date réelle", type: "date" },
    { key: "receipt", label: "Référence BL / réception", type: "text" },
    {
      key: "status",
      label: "Statut",
      type: "select",
      options: ["Prévu", "Partiel", "Complet", "Avec réserves", "Annulé"],
      required: true,
    },
    { key: "notes", label: "Réserves / observations", type: "textarea" },
    {
      key: "publicNote",
      label: "Réserves / mention à imprimer pour le client",
      type: "textarea",
    },
    { key: "attachment", label: "Lien preuve", type: "url" },
  ],
  factureClient: [
    { key: "party", label: "Client", type: "text", required: true },
    { key: "clientId", label: "Fiche client", type: "text", hidden: true },
    {
      key: "clientAddress",
      label: "Adresse client (impression)",
      type: "textarea",
    },
    {
      key: "subject",
      label: "Désignation facturée (texte client)",
      type: "textarea",
    },
    {
      key: "paymentTerms",
      label: "Conditions de paiement (texte client)",
      type: "textarea",
    },
    { key: "publicNote", label: "Mention client à imprimer", type: "textarea" },
    { key: "date", label: "Date document", type: "date", required: true },
    { key: "deadline", label: "Échéance", type: "date" },
    {
      key: "type",
      label: "Type de document",
      type: "select",
      options: ["Facture", "Avoir"],
      required: true,
    },
    {
      key: "commandId",
      label: "Commande liée (facultatif)",
      type: "select",
      linkKind: "commande",
    },
    {
      key: "amountHT",
      label: "Montant HT positif (GNF)",
      type: "number",
      required: true,
      min: 0,
    },
    {
      key: "vatRate",
      label: "Taux TVA (%) — renseigner 0 si applicable",
      type: "percent",
      required: true,
      min: 0,
      max: 100,
    },
    { key: "attachment", label: "Lien facture / avoir", type: "url" },
    { key: "notes", label: "Observations", type: "textarea" },
  ],
  factureFournisseur: [
    { key: "party", label: "Fournisseur", type: "text", required: true },
    {
      key: "supplierId",
      label: "Fiche fournisseur",
      type: "text",
      hidden: true,
    },
    { key: "date", label: "Date document", type: "date", required: true },
    { key: "deadline", label: "Échéance", type: "date" },
    {
      key: "type",
      label: "Type de document",
      type: "select",
      options: ["Facture", "Avoir"],
      required: true,
    },
    {
      key: "commandId",
      label: "Commande liée (facultatif)",
      type: "select",
      linkKind: "commande",
    },
    {
      key: "amountHT",
      label: "Montant HT positif (GNF)",
      type: "number",
      required: true,
      min: 0,
    },
    {
      key: "vatRate",
      label: "Taux TVA (%) — explicite",
      type: "percent",
      required: true,
      min: 0,
      max: 100,
    },
    {
      key: "nonRecoverableVAT",
      label: "TVA non récupérable positive (GNF)",
      type: "number",
      required: true,
      min: 0,
      hint: "Saisir 0 explicitement si aucune, selon votre comptable.",
    },
    { key: "attachment", label: "Lien facture / avoir", type: "url" },
    { key: "notes", label: "Observations", type: "textarea" },
  ],
  frais: [
    { key: "date", label: "Date pièce", type: "date", required: true },
    { key: "subject", label: "Nature du frais", type: "text", required: true },
    { key: "party", label: "Bénéficiaire", type: "text", required: true },
    {
      key: "cost",
      label: "Coût de gestion retenu (GNF)",
      type: "number",
      required: true,
      min: 0,
    },
    {
      key: "amountDue",
      label: "Montant à payer (GNF)",
      type: "number",
      required: true,
      min: 0,
    },
    {
      key: "source",
      label: "Référence justificatif",
      type: "text",
      required: true,
      hint: "Ne pas ressaisir une facture fournisseur.",
    },
    { key: "attachment", label: "Lien justificatif", type: "url" },
  ],
  paiement: [
    {
      key: "date",
      label: "Date réelle du mouvement",
      type: "date",
      required: true,
    },
    {
      key: "nature",
      label: "Nature",
      type: "select",
      options: ["Client", "Fournisseur", "Frais", "Commission"],
      required: true,
    },
    {
      key: "documentId",
      label: "Document / commission à régler",
      type: "select",
      linkKinds: ["factureClient", "factureFournisseur", "frais", "commission"],
      required: true,
    },
    {
      key: "party",
      label: "Tiers / bénéficiaire",
      type: "text",
      required: true,
    },
    {
      key: "amount",
      label: "Montant GNF signé",
      type: "number",
      required: true,
      hint: "Positif pour une opération habituelle, négatif pour un remboursement justifié.",
    },
    {
      key: "method",
      label: "Moyen",
      type: "select",
      options: ["Virement", "Espèces", "Chèque", "Mobile money", "Autre"],
      required: true,
    },
    {
      key: "transaction",
      label: "Référence transaction",
      type: "text",
      required: true,
    },
    { key: "attachment", label: "Lien preuve du paiement", type: "url" },
  ],
  commission: [
    {
      key: "party",
      label: "Apporteur de marché",
      type: "text",
      required: true,
    },
    {
      key: "mode",
      label: "Mode de commission",
      type: "select",
      options: ["Fixe", "% CA HT", "% marge avant commission"],
      required: true,
    },
    {
      key: "rate",
      label: "Taux contractuel (%)",
      type: "percent",
      min: 0,
      max: 100,
    },
    { key: "fixed", label: "Forfait (GNF)", type: "number", min: 0 },
    {
      key: "condition",
      label: "Condition contractuelle de paiement",
      type: "textarea",
      required: true,
    },
    {
      key: "agreement",
      label: "Référence / lien de l’accord",
      type: "text",
      required: true,
    },
    { key: "notes", label: "Observations", type: "textarea" },
  ],
};
export const ROLE_LABELS: Record<AkwRole, string> = {
  principal: "Administrateur principal",
  operations: "Opérations",
  finance: "Finance",
  lecture: "Lecture seule",
};
export function canReadFinance(account: AccountView) {
  return account.role !== "operations";
}
export function canWriteKind(account: AccountView, kind: RecordKind) {
  return (
    account.role === "principal" ||
    (account.role === "operations" && OPERATIONS_KINDS.includes(kind)) ||
    (account.role === "finance" && FINANCE_KINDS.includes(kind))
  );
}

export type AffairSummary = {
  id: string;
  reference: string;
  client: string;
  subject: string;
  activity: string;
  stage: string;
  quoteHT: number;
  quoteCost: number;
  revenueHT: number | null;
  costs: number | null;
  commission: number | null;
  marginBefore: number | null;
  marginAfter: number | null;
  marginRate: number | null;
  billedClientTTC: number | null;
  received: number | null;
  clientBalance: number | null;
  supplierTTC: number | null;
  supplierPaid: number | null;
  supplierBalance: number | null;
  feeBalance: number | null;
  commissionApproved: number | null;
  commissionPaid: number | null;
  commissionBalance: number | null;
  cashFlow: number | null;
  alerts: string[];
};
export type DashboardResult = {
  affairs: AffairSummary[];
  totals: {
    count: number;
    open: number;
    quoteHT: number;
    revenueHT: number | null;
    costs: number | null;
    marginAfter: number | null;
    clientDue: number | null;
    supplierDue: number | null;
    commissionsDue: number | null;
    cashFlow: number | null;
  };
  alerts: { affairId: string; reference: string; message: string }[];
  activities: {
    activity: string;
    count: number;
    revenueHT: number | null;
    marginAfter: number | null;
  }[];
};
export type AuditView = {
  id: number;
  actorName: string;
  action: string;
  kind: string;
  reference: string;
  affairId: string | null;
  createdAt: Date;
  reason?: string | null;
};
export type AffairDetail = {
  affair: AkwRecord;
  records: AkwRecord[];
  summary: AffairSummary;
  audit: AuditView[];
};
export type RecordMetric = {
  id: string;
  total?: number;
  revenue?: number;
  cost?: number;
  margin?: number;
  vat?: number;
  signedHT?: number;
  ttc?: number;
  paid?: number;
  balance?: number;
  overdueDays?: number;
  calculated?: number;
  approved?: number;
  commissionPaid?: number;
  remaining?: number;
};
