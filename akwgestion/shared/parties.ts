import type { AccountView, RecordData, RecordKind } from "./akw";

export type PartyType = "client" | "supplier";
export type PartyData = {
  name: string;
  contactName: string;
  email: string;
  phone: string;
  address: string;
  taxId: string;
  notes: string;
};
export type PartyRecord = {
  id: string;
  type: PartyType;
  reference: string;
  data: PartyData;
  version: number;
  archived: boolean;
  createdBy: number;
  updatedBy: number;
  createdAt: Date;
  updatedAt: Date;
};
export const PARTY_LABELS = {
  client: "Clients",
  supplier: "Fournisseurs",
} as const;
export const emptyPartyData = (): PartyData => ({
  name: "",
  contactName: "",
  email: "",
  phone: "",
  address: "",
  taxId: "",
  notes: "",
});
export const canWriteParties = (account: AccountView) =>
  account.role !== "lecture";
export type PartyBinding = {
  type: PartyType;
  idKey: "clientId" | "supplierId";
  nameKey: "client" | "supplier" | "party";
  addressKey?: "clientAddress";
};
export function partyBinding(
  kind: RecordKind,
  data: RecordData
): PartyBinding | null {
  if (kind === "affaire")
    return {
      type: "client",
      idKey: "clientId",
      nameKey: "client",
      addressKey: "clientAddress",
    };
  if (kind === "factureClient")
    return {
      type: "client",
      idKey: "clientId",
      nameKey: "party",
      addressKey: "clientAddress",
    };
  if (kind === "cotation" || kind === "chiffrage")
    return { type: "supplier", idKey: "supplierId", nameKey: "supplier" };
  if (kind === "factureFournisseur")
    return { type: "supplier", idKey: "supplierId", nameKey: "party" };
  if (kind === "commande" && data.type === "Client")
    return { type: "client", idKey: "clientId", nameKey: "party" };
  if (kind === "commande" && data.type === "Fournisseur")
    return { type: "supplier", idKey: "supplierId", nameKey: "party" };
  return null;
}
