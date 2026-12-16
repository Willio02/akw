import { randomUUID } from "node:crypto";
import { and, asc, eq } from "drizzle-orm";
import { TRPCError } from "@trpc/server";
import { z } from "zod";
import type { AccountView } from "../shared/akw";
import type { ArticleData, CatalogArticle } from "../shared/catalog";
import { akwArticles, type AkwArticle } from "../drizzle/catalogSchema";
import { akwAudit } from "../drizzle/akwSchema";
import { getDb } from "./db";
import { requireAccount } from "./accounts";
import { publicProcedure, router } from "./_core/trpc";

type Db = NonNullable<Awaited<ReturnType<typeof getDb>>>;
type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];
type Executor = Db | Tx;

const articleDataSchema = z
  .object({
    name: z.string().trim().min(1).max(500),
    category: z.string().trim().max(120).default(""),
    unit: z.string().trim().max(80).default(""),
    buyPrice: z.number().int().min(0).max(1e12).nullable().default(null),
    sellPrice: z.number().int().min(0).max(1e12).nullable().default(null),
    notes: z.string().trim().max(2000).default(""),
  })
  .strict();

export const catalogArticleDataSchema = articleDataSchema;

const listInput = z.object({ archived: z.boolean().default(false) }).strict();
const saveInput = z
  .object({
    id: z.string().uuid().optional(),
    version: z.number().int().positive().optional(),
    data: articleDataSchema,
  })
  .strict();
const archiveInput = z
  .object({
    id: z.string().uuid(),
    version: z.number().int().positive(),
  })
  .strict();

export function getArticleTable() {
  return akwArticles;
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

function auditData(data: ArticleData) {
  return { ...data };
}

async function findArticle(
  executor: Executor,
  id: string,
  lock = false
): Promise<AkwArticle | undefined> {
  const query = executor
    .select()
    .from(akwArticles)
    .where(eq(akwArticles.id, id))
    .limit(1);
  const rows = lock ? await query.for("update") : await query;
  return rows[0] as AkwArticle | undefined;
}

function isDuplicate(error: unknown): boolean {
  const candidate = error as { code?: string; cause?: { code?: string } };
  return (
    candidate.code === "ER_DUP_ENTRY" ||
    candidate.cause?.code === "ER_DUP_ENTRY"
  );
}

function generatedReference(): string {
  return `ART-${randomUUID()}`;
}

function asArticle(row: AkwArticle): CatalogArticle {
  return row;
}

export const catalogRouter = router({
  list: publicProcedure.input(listInput).query(async ({ ctx, input }) => {
    reader(ctx.account);
    const db = await database();
    const rows = await db
      .select()
      .from(akwArticles)
      .where(eq(akwArticles.archived, input.archived))
      .orderBy(asc(akwArticles.createdAt));
    return rows.map(asArticle).sort((left, right) => {
      const byName = left.data.name.localeCompare(right.data.name, "fr", {
        sensitivity: "base",
      });
      return byName || left.reference.localeCompare(right.reference, "en");
    });
  }),

  save: publicProcedure.input(saveInput).mutation(async ({ ctx, input }) => {
    const account = writer(ctx.account);
    const db = await database();
    if (input.id && input.version === undefined)
      fail(
        "BAD_REQUEST",
        "La version est obligatoire pour modifier un article."
      );

    try {
      return await db.transaction(async tx => {
        const old = input.id
          ? await findArticle(tx, input.id, true)
          : undefined;
        if (input.id && !old) fail("NOT_FOUND", "Article introuvable.");
        if (old?.archived)
          fail("CONFLICT", "Un article archivé ne peut pas être modifié.");
        const now = new Date();
        if (old) {
          if (old.version !== input.version)
            fail("CONFLICT", "L’article a été modifié. Rechargez-le.");
          const next: CatalogArticle = {
            ...old,
            data: input.data,
            version: old.version + 1,
            updatedBy: account.id,
            updatedAt: now,
          };
          const rawResult = (await tx
            .update(akwArticles)
            .set({
              data: next.data,
              version: next.version,
              updatedBy: next.updatedBy,
              updatedAt: next.updatedAt,
            })
            .where(
              and(
                eq(akwArticles.id, old.id),
                eq(akwArticles.version, old.version)
              )
            )) as unknown as
            | { affectedRows: number }
            | [{ affectedRows: number }, unknown];
          const result = Array.isArray(rawResult) ? rawResult[0] : rawResult;
          if (result.affectedRows !== 1)
            fail("CONFLICT", "L’article a été modifié. Rechargez-le.");
          await tx.insert(akwAudit).values({
            actorId: account.id,
            actorName: account.name.slice(0, 150),
            action: "Modification",
            kind: "article",
            reference: next.reference,
            recordId: next.id,
            affairId: null,
            beforeData: auditData(old.data) as Record<
              string,
              string | number | boolean | null
            >,
            afterData: auditData(next.data) as Record<
              string,
              string | number | boolean | null
            >,
          });
          return next;
        }

        const record: CatalogArticle = {
          id: input.id ?? randomUUID(),
          reference: generatedReference(),
          data: input.data,
          version: 1,
          archived: false,
          createdBy: account.id,
          updatedBy: account.id,
          createdAt: now,
          updatedAt: now,
        };
        await tx.insert(akwArticles).values(record);
        await tx.insert(akwAudit).values({
          actorId: account.id,
          actorName: account.name.slice(0, 150),
          action: "Création",
          kind: "article",
          reference: record.reference,
          recordId: record.id,
          affairId: null,
          beforeData: null,
          afterData: auditData(record.data) as Record<
            string,
            string | number | boolean | null
          >,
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
      return db.transaction(async tx => {
        const old = await findArticle(tx, input.id, true);
        if (!old) fail("NOT_FOUND", "Article introuvable.");
        if (old.version !== input.version)
          fail("CONFLICT", "L’article a été modifié. Rechargez-le.");
        if (old.archived) fail("CONFLICT", "L’article est déjà archivé.");
        const now = new Date();
        const next: CatalogArticle = {
          ...old,
          version: old.version + 1,
          archived: true,
          updatedBy: account.id,
          updatedAt: now,
        };
        const rawResult = (await tx
          .update(akwArticles)
          .set({
            archived: true,
            version: next.version,
            updatedBy: next.updatedBy,
            updatedAt: next.updatedAt,
          })
          .where(
            and(
              eq(akwArticles.id, old.id),
              eq(akwArticles.version, old.version)
            )
          )) as unknown as
          | { affectedRows: number }
          | [{ affectedRows: number }, unknown];
        const result = Array.isArray(rawResult) ? rawResult[0] : rawResult;
        if (result.affectedRows !== 1)
          fail("CONFLICT", "L’article a été modifié. Rechargez-le.");
        await tx.insert(akwAudit).values({
          actorId: account.id,
          actorName: account.name.slice(0, 150),
          action: "Archivage",
          kind: "article",
          reference: next.reference,
          recordId: next.id,
          affairId: null,
          beforeData: auditData(old.data) as Record<
            string,
            string | number | boolean | null
          >,
          afterData: auditData(next.data) as Record<
            string,
            string | number | boolean | null
          >,
        });
        return { success: true as const };
      });
    }),
});
