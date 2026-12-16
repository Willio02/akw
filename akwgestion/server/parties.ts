import { randomUUID } from "node:crypto";
import { and, asc, eq } from "drizzle-orm";
import { TRPCError } from "@trpc/server";
import { z } from "zod";
import type { AccountView } from "../shared/akw";
import type { PartyData, PartyRecord, PartyType } from "../shared/parties";
import {
  akwClients,
  akwSuppliers,
  type AkwClient,
  type AkwSupplier,
  type PartyTable,
} from "../drizzle/partySchema";
import { akwAudit } from "../drizzle/akwSchema";
import { getDb } from "./db";
import { requireAccount } from "./accounts";
import { publicProcedure, router } from "./_core/trpc";

type Db = NonNullable<Awaited<ReturnType<typeof getDb>>>;
type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];
type Executor = Db | Tx;
type PartyRow = AkwClient | AkwSupplier;

const partyTypeSchema = z.enum(["client", "supplier"]);
const blankOrEmail = z
  .string()
  .trim()
  .max(320)
  .refine(value => value === "" || /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value), {
    message: "L’adresse e-mail est invalide.",
  });

export const partyDataSchema = z
  .object({
    name: z.string().trim().min(1).max(200),
    contactName: z.string().trim().max(200).default(""),
    email: blankOrEmail.default(""),
    phone: z.string().trim().max(80).default(""),
    address: z.string().trim().max(2000).default(""),
    taxId: z.string().trim().max(120).default(""),
    notes: z.string().trim().max(4000).default(""),
  })
  .strict();

const listInput = z
  .object({
    type: partyTypeSchema,
    archived: z.boolean().default(false),
  })
  .strict();

const saveInput = z
  .object({
    type: partyTypeSchema,
    id: z.string().uuid().optional(),
    version: z.number().int().positive().optional(),
    data: partyDataSchema,
  })
  .strict();

const archiveInput = z
  .object({
    type: partyTypeSchema,
    id: z.string().uuid(),
    version: z.number().int().positive(),
  })
  .strict();

export function getPartyTable(type: PartyType): PartyTable {
  return type === "client" ? akwClients : akwSuppliers;
}

function fail(
  code: "BAD_REQUEST" | "NOT_FOUND" | "CONFLICT" | "FORBIDDEN",
  message: string
): never {
  throw new TRPCError({ code, message });
}

async function database(): Promise<Db> {
  const db = await getDb();
  if (!db)
    throw new TRPCError({
      code: "INTERNAL_SERVER_ERROR",
      message: "La base de données est indisponible.",
    });
  return db;
}

function reader(account: AccountView | null): AccountView {
  return requireAccount(account, "all", false);
}

function writer(account: AccountView | null): AccountView {
  const current = reader(account);
  if (current.role === "lecture")
    fail("FORBIDDEN", "Droit de modification insuffisant.");
  return current;
}

function rowToRecord(row: PartyRow, type: PartyType): PartyRecord {
  return { ...row, type };
}

function auditData(data: PartyData) {
  return { ...data };
}

async function findParty(
  executor: Executor,
  table: PartyTable,
  id: string,
  lock = false
): Promise<PartyRow | undefined> {
  const query = executor.select().from(table).where(eq(table.id, id)).limit(1);
  const rows = lock ? await query.for("update") : await query;
  return rows[0] as PartyRow | undefined;
}

function isDuplicate(error: unknown): boolean {
  const candidate = error as { code?: string; cause?: { code?: string } };
  return (
    candidate.code === "ER_DUP_ENTRY" ||
    candidate.cause?.code === "ER_DUP_ENTRY"
  );
}

function generatedReference(type: PartyType): string {
  return `${type === "client" ? "CLI" : "FOU"}-${randomUUID()}`;
}

export const partiesRouter = router({
  list: publicProcedure.input(listInput).query(async ({ ctx, input }) => {
    reader(ctx.account);
    const db = await database();
    const table = getPartyTable(input.type);
    const rows = await db
      .select()
      .from(table)
      .where(eq(table.archived, input.archived))
      .orderBy(asc(table.createdAt));
    return rows
      .map(row => rowToRecord(row as PartyRow, input.type))
      .sort((left, right) => {
        const byName = left.data.name.localeCompare(right.data.name, "fr", {
          sensitivity: "base",
        });
        return byName || left.reference.localeCompare(right.reference, "en");
      });
  }),

  save: publicProcedure.input(saveInput).mutation(async ({ ctx, input }) => {
    const account = writer(ctx.account);
    const db = await database();
    const table = getPartyTable(input.type);
    if (input.id && input.version === undefined)
      fail(
        "BAD_REQUEST",
        "La version est obligatoire pour modifier une fiche."
      );

    try {
      return await db.transaction(async tx => {
        const old = input.id
          ? await findParty(tx, table, input.id, true)
          : undefined;
        if (input.id && !old) fail("NOT_FOUND", "Fiche introuvable.");
        if (old?.archived)
          fail("CONFLICT", "Une fiche archivée ne peut pas être modifiée.");
        const now = new Date();
        if (old) {
          if (old.version !== input.version)
            fail("CONFLICT", "La fiche a été modifiée. Rechargez-la.");
          const next: PartyRecord = {
            ...rowToRecord(old, input.type),
            data: input.data,
            version: old.version + 1,
            updatedBy: account.id,
            updatedAt: now,
          };
          const rawResult = (await tx
            .update(table)
            .set({
              data: next.data,
              version: next.version,
              updatedBy: next.updatedBy,
              updatedAt: next.updatedAt,
            })
            .where(
              and(eq(table.id, old.id), eq(table.version, old.version))
            )) as unknown as
            | { affectedRows: number }
            | [{ affectedRows: number }, unknown];
          const result = Array.isArray(rawResult) ? rawResult[0] : rawResult;
          if (result.affectedRows !== 1)
            fail("CONFLICT", "La fiche a été modifiée. Rechargez-la.");
          await tx.insert(akwAudit).values({
            actorId: account.id,
            actorName: account.name.slice(0, 150),
            action: "Modification",
            kind: input.type,
            reference: next.reference,
            recordId: next.id,
            affairId: null,
            beforeData: auditData(old.data),
            afterData: auditData(next.data),
          });
          return next;
        }

        const record: PartyRecord = {
          id: input.id ?? randomUUID(),
          type: input.type,
          reference: generatedReference(input.type),
          data: input.data,
          version: 1,
          archived: false,
          createdBy: account.id,
          updatedBy: account.id,
          createdAt: now,
          updatedAt: now,
        };
        await tx.insert(table).values({
          id: record.id,
          reference: record.reference,
          data: record.data,
          version: record.version,
          archived: record.archived,
          createdBy: record.createdBy,
          updatedBy: record.updatedBy,
          createdAt: record.createdAt,
          updatedAt: record.updatedAt,
        });
        await tx.insert(akwAudit).values({
          actorId: account.id,
          actorName: account.name.slice(0, 150),
          action: "Création",
          kind: input.type,
          reference: record.reference,
          recordId: record.id,
          affairId: null,
          beforeData: null,
          afterData: auditData(record.data),
        });
        return record;
      });
    } catch (error) {
      if (error instanceof TRPCError) throw error;
      if (isDuplicate(error))
        throw new TRPCError({
          code: "CONFLICT",
          message: "Cette référence existe déjà.",
        });
      throw error;
    }
  }),

  archive: publicProcedure
    .input(archiveInput)
    .mutation(async ({ ctx, input }) => {
      const account = requireAccount(ctx.account, "team", true);
      const db = await database();
      const table = getPartyTable(input.type);
      return db.transaction(async tx => {
        const old = await findParty(tx, table, input.id, true);
        if (!old) fail("NOT_FOUND", "Fiche introuvable.");
        if (old.version !== input.version)
          fail("CONFLICT", "La fiche a été modifiée. Rechargez-la.");
        if (old.archived) fail("CONFLICT", "La fiche est déjà archivée.");
        const now = new Date();
        const next: PartyRecord = {
          ...rowToRecord(old, input.type),
          version: old.version + 1,
          archived: true,
          updatedBy: account.id,
          updatedAt: now,
        };
        const rawResult = (await tx
          .update(table)
          .set({
            archived: true,
            version: next.version,
            updatedBy: next.updatedBy,
            updatedAt: next.updatedAt,
          })
          .where(
            and(eq(table.id, old.id), eq(table.version, old.version))
          )) as unknown as
          | { affectedRows: number }
          | [{ affectedRows: number }, unknown];
        const result = Array.isArray(rawResult) ? rawResult[0] : rawResult;
        if (result.affectedRows !== 1)
          fail("CONFLICT", "La fiche a été modifiée. Rechargez-la.");
        await tx.insert(akwAudit).values({
          actorId: account.id,
          actorName: account.name.slice(0, 150),
          action: "Archivage",
          kind: input.type,
          reference: next.reference,
          recordId: next.id,
          affairId: null,
          beforeData: auditData(old.data),
          afterData: auditData(next.data),
        });
        return { success: true as const };
      });
    }),
});
