import {
  index,
  int,
  mysqlEnum,
  mysqlTable,
  timestamp,
  varchar,
} from "drizzle-orm/mysql-core";

export const akwReviewNotifications = mysqlTable(
  "akw_review_notifications",
  {
    id: varchar("id", { length: 64 }).primaryKey(),
    recordId: varchar("recordId", { length: 36 }).notNull(),
    affairId: varchar("affairId", { length: 36 }).notNull(),
    submissionVersion: int("submissionVersion").notNull(),
    kind: mysqlEnum("kind", [
      "affaire",
      "factureClient",
      "factureFournisseur",
    ]).notNull(),
    reference: varchar("reference", { length: 200 }).notNull(),
    submittedBy: varchar("submittedBy", { length: 200 }).notNull(),
    submittedAt: varchar("submittedAt", { length: 40 }).notNull(),
    status: mysqlEnum("status", [
      "queued",
      "sending",
      "accepted",
      "failed",
      "uncertain",
      "obsolete",
    ])
      .notNull()
      .default("queued"),
    attempts: int("attempts").notNull().default(0),
    errorCode: varchar("errorCode", { length: 64 }),
    acceptedAt: timestamp("acceptedAt"),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
    updatedAt: timestamp("updatedAt").defaultNow().notNull(),
  },
  table => ({
    recordIndex: index("akw_review_notifications_record_idx").on(
      table.recordId,
      table.submissionVersion
    ),
  })
);
export type ReviewNotification = typeof akwReviewNotifications.$inferSelect;
