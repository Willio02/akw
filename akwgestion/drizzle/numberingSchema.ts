import { int, mysqlTable, varchar } from "drizzle-orm/mysql-core";

// One database row per document series/year; no in-process or client-side counter.
export const akwDocumentSequences = mysqlTable("akw_document_sequences", {
  id: varchar("id", { length: 20 }).primaryKey(),
  value: int("value").notNull().default(0),
});
