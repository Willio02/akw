import {
  boolean,
  index,
  int,
  json,
  mysqlTable,
  timestamp,
  uniqueIndex,
  varchar,
} from "drizzle-orm/mysql-core";
import type { ArticleData } from "../shared/catalog";

export const akwArticles = mysqlTable(
  "akw_articles",
  {
    id: varchar("id", { length: 36 }).primaryKey(),
    reference: varchar("reference", { length: 100 }).notNull(),
    data: json("data").$type<ArticleData>().notNull(),
    version: int("version").notNull().default(1),
    archived: boolean("archived").notNull().default(false),
    createdBy: int("createdBy").notNull(),
    updatedBy: int("updatedBy").notNull(),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
    updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
  },
  table => [
    uniqueIndex("akw_articles_reference_unique").on(table.reference),
    index("akw_articles_archived_idx").on(table.archived),
  ]
);

export type AkwArticle = typeof akwArticles.$inferSelect;
export type InsertAkwArticle = typeof akwArticles.$inferInsert;
