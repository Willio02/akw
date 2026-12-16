import {
  boolean,
  index,
  int,
  mysqlEnum,
  mysqlTable,
  timestamp,
  uniqueIndex,
  varchar,
} from "drizzle-orm/mysql-core";

export const akwAccounts = mysqlTable(
  "akw_accounts",
  {
    id: int("id").autoincrement().primaryKey(),
    name: varchar("name", { length: 200 }).notNull(),
    email: varchar("email", { length: 320 }).notNull(),
    role: mysqlEnum("role", ["principal", "operations", "finance", "lecture"])
      .notNull()
      .default("lecture"),
    active: boolean("active").notNull().default(true),
    mustChangePassword: boolean("mustChangePassword").notNull().default(false),
    passwordHash: varchar("passwordHash", { length: 255 }).notNull(),
    version: int("version").notNull().default(1),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
    updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
  },
  table => ({
    emailUnique: uniqueIndex("akw_accounts_email_unique").on(table.email),
    roleIndex: index("akw_accounts_role_idx").on(table.role),
  })
);

export const akwSessions = mysqlTable(
  "akw_sessions",
  {
    id: int("id").autoincrement().primaryKey(),
    accountId: int("accountId").notNull(),
    tokenHash: varchar("tokenHash", { length: 64 }).notNull(),
    csrfTokenHash: varchar("csrfTokenHash", { length: 64 }).notNull(),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
    lastSeenAt: timestamp("lastSeenAt").defaultNow().notNull(),
    expiresAt: timestamp("expiresAt").notNull(),
    revokedAt: timestamp("revokedAt"),
  },
  table => ({
    tokenUnique: uniqueIndex("akw_sessions_token_unique").on(table.tokenHash),
    accountIndex: index("akw_sessions_account_idx").on(table.accountId),
    expirationIndex: index("akw_sessions_expiration_idx").on(table.expiresAt),
  })
);

export const akwLoginAttempts = mysqlTable(
  "akw_login_attempts",
  {
    id: int("id").autoincrement().primaryKey(),
    emailHash: varchar("emailHash", { length: 64 }).notNull(),
    ipHash: varchar("ipHash", { length: 64 }).notNull(),
    failureCount: int("failureCount").notNull().default(0),
    lockedUntil: timestamp("lockedUntil"),
    updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
  },
  table => ({
    keyUnique: uniqueIndex("akw_login_attempts_key_unique").on(
      table.emailHash,
      table.ipHash
    ),
    lockIndex: index("akw_login_attempts_locked_idx").on(table.lockedUntil),
  })
);

// Short aliases keep imports ergonomic while leaving the physical table names explicit.
export const accounts = akwAccounts;
export const authSessions = akwSessions;
export const authLoginAttempts = akwLoginAttempts;

export type AkwAccount = typeof akwAccounts.$inferSelect;
export type InsertAkwAccount = typeof akwAccounts.$inferInsert;
export type AkwSession = typeof akwSessions.$inferSelect;
export type InsertAkwSession = typeof akwSessions.$inferInsert;
export type AkwLoginAttempt = typeof akwLoginAttempts.$inferSelect;
export type InsertAkwLoginAttempt = typeof akwLoginAttempts.$inferInsert;
export const akwInstallation = mysqlTable("akw_installation", {
  id: int("id").primaryKey(),
  principalId: int("principalId"),
  initializedAt: timestamp("initializedAt"),
  activationTokenHash: varchar("activationTokenHash", { length: 64 }),
  activationExpiresAt: timestamp("activationExpiresAt"),
  activationUsedAt: timestamp("activationUsedAt"),
});
