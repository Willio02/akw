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
import type { PartyData } from "../shared/parties";

const partyColumns = {
  id: varchar("id", { length: 36 }).primaryKey(),
  reference: varchar("reference", { length: 100 }).notNull(),
  data: json("data").$type<PartyData>().notNull(),
  version: int("version").notNull().default(1),
  archived: boolean("archived").notNull().default(false),
  createdBy: int("createdBy").notNull(),
  updatedBy: int("updatedBy").notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
};

export const akwClients = mysqlTable("akw_clients", partyColumns, table => [
  uniqueIndex("akw_clients_reference_unique").on(table.reference),
  index("akw_clients_archived_idx").on(table.archived),
]);

export const akwSuppliers = mysqlTable("akw_suppliers", partyColumns, table => [
  uniqueIndex("akw_suppliers_reference_unique").on(table.reference),
  index("akw_suppliers_archived_idx").on(table.archived),
]);

export type AkwClient = typeof akwClients.$inferSelect;
export type InsertAkwClient = typeof akwClients.$inferInsert;
export type AkwSupplier = typeof akwSuppliers.$inferSelect;
export type InsertAkwSupplier = typeof akwSuppliers.$inferInsert;

export type PartyTable = typeof akwClients | typeof akwSuppliers;
