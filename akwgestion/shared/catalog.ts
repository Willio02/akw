import type { AccountView } from "./akw";

export type ArticleData = {
  name: string;
  category: string;
  unit: string;
  buyPrice: number | null;
  sellPrice: number | null;
  notes: string;
};
export type CatalogArticle = {
  id: string;
  reference: string;
  data: ArticleData;
  version: number;
  archived: boolean;
  createdBy: number;
  updatedBy: number;
  createdAt: Date;
  updatedAt: Date;
};
export const emptyArticleData = (): ArticleData => ({
  name: "",
  category: "",
  unit: "",
  buyPrice: null,
  sellPrice: null,
  notes: "",
});
export const canWriteCatalog = (account: AccountView) =>
  account.role !== "lecture";
