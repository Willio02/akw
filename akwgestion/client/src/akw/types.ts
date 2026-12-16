import type {
  AkwRecord,
  AccountView,
  AffairSummary,
  RecordKind,
} from "@shared/akw";

export type AuthMe = {
  account: AccountView | null;
  csrf: string;
  ready: boolean;
};
export type TeamMember = AccountView & { version: number; createdAt: Date };
export type DashboardData = {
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

export const dateFormatter = new Intl.DateTimeFormat("fr-FR", {
  dateStyle: "medium",
});
export const numberFormatter = new Intl.NumberFormat("fr-FR", {
  maximumFractionDigits: 0,
});
export const money = (value: number | null | undefined) =>
  value == null ? "—" : `${numberFormatter.format(value)} GNF`;
export const compactMoney = (value: number | null | undefined) =>
  value == null ? "—" : `${numberFormatter.format(value)} GNF`;
export const frenchDate = (value: Date | string | null | undefined) => {
  if (!value) return "—";
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? "—" : dateFormatter.format(date);
};
export const initials = (name: string) =>
  name
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map(part => part[0])
    .join("")
    .toUpperCase() || "AK";
export const recordLabel = (record: Pick<AkwRecord, "kind">) =>
  (
    ({
      affaire: "Affaire",
      cotation: "Cotation fournisseur",
      chiffrage: "Chiffrage & devis",
      commande: "Commande",
      livraison: "Livraison",
      factureClient: "Facture client",
      factureFournisseur: "Facture fournisseur",
      frais: "Frais",
      paiement: "Paiement",
      commission: "Commission",
    }) as Record<RecordKind, string>
  )[record.kind];
export const asString = (value: unknown) =>
  value == null ? "" : String(value);
export const isNotFound = (error: unknown) =>
  String(
    (
      error as {
        data?: { code?: string };
        shape?: { code?: string };
        message?: string;
      }
    )?.data?.code ||
      (error as { shape?: { code?: string } })?.shape?.code ||
      (error as { message?: string })?.message ||
      ""
  )
    .toUpperCase()
    .includes("NOT_FOUND");
