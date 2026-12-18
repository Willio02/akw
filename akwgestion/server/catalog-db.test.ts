import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
} from "vitest";
import { eq, inArray } from "drizzle-orm";
import { appRouter } from "./routers";
import type { TrpcContext } from "./_core/context";
import { getDb } from "./db";
import { akwAudit, akwRecords } from "../drizzle/akwSchema";
import { akwAccounts, akwInstallation } from "../drizzle/authSchema";
import { akwArticles } from "../drizzle/catalogSchema";
import type { AccountView, AkwRole } from "../shared/akw";

const ACTIVE = process.env.MANUS_WEBDEV_TEST_ACTIVE === "1";
const suite = ACTIVE ? describe : describe.skip;
const ACCOUNT_IDS = {
  principal: 730001,
  operations: 730002,
  finance: 730003,
} as const;
const ARTICLE_ID = "30000000-0000-4000-8000-000000000001";
const RECORD_ID = "30000000-0000-4000-8000-000000000002";
const TEST_DATE = new Date("2026-12-14T12:00:00.000Z");

let db: NonNullable<Awaited<ReturnType<typeof getDb>>>;
let seedsAllowed = false;

function account(role: AkwRole): AccountView {
  const details = {
    principal: {
      id: ACCOUNT_IDS.principal,
      name: "Principal catalogue",
      email: "principal-catalog@example.invalid",
    },
    operations: {
      id: ACCOUNT_IDS.operations,
      name: "Opérations catalogue",
      email: "operations-catalog@example.invalid",
    },
    finance: {
      id: ACCOUNT_IDS.finance,
      name: "Finance catalogue",
      email: "finance-catalog@example.invalid",
    },
    lecture: {
      id: 730004,
      name: "Lecture catalogue",
      email: "lecture-catalog@example.invalid",
    },
  }[role];
  return { ...details, role, active: true, mustChangePassword: false };
}

function context(role: AkwRole): TrpcContext {
  return {
    account: account(role),
    req: {} as TrpcContext["req"],
    res: {} as TrpcContext["res"],
    user: null,
    csrf: "test-csrf-token",
    authSession: null,
  };
}

function caller(role: AkwRole) {
  return appRouter.createCaller(context(role));
}

const articleData = (name: string) => ({
  name,
  category: "EPI",
  unit: "pièce",
  buyPrice: 10,
  sellPrice: 20,
  notes: "Article de test",
});

async function cleanup() {
  if (!seedsAllowed) return;
  await db.delete(akwArticles);
  await db.delete(akwAudit);
  await db.delete(akwRecords).where(eq(akwRecords.id, RECORD_ID));
  await db
    .delete(akwAccounts)
    .where(inArray(akwAccounts.id, Object.values(ACCOUNT_IDS)));
  await db.delete(akwInstallation).where(eq(akwInstallation.id, 1));
}

async function seed() {
  await cleanup();
  await db.insert(akwAccounts).values(
    (["principal", "operations", "finance"] as const).map(role => ({
      id: ACCOUNT_IDS[role],
      name: account(role).name,
      email: account(role).email,
      role,
      active: true,
      mustChangePassword: false,
      passwordHash: "test-only-password-hash-not-a-secret",
      version: 1,
      createdAt: TEST_DATE,
      updatedAt: TEST_DATE,
    }))
  );
  await db.insert(akwInstallation).values({
    id: 1,
    principalId: ACCOUNT_IDS.principal,
    initializedAt: TEST_DATE,
    activationTokenHash: null,
    activationExpiresAt: null,
    activationUsedAt: TEST_DATE,
  });
  await db.insert(akwRecords).values({
    id: RECORD_ID,
    kind: "affaire",
    affairId: null,
    reference: "AFF-CATALOG-TEST",
    data: { date: "2026-12-14", client: "Conservation" },
    version: 1,
    archived: false,
    createdBy: ACCOUNT_IDS.operations,
    updatedBy: ACCOUNT_IDS.operations,
    createdAt: TEST_DATE,
    updatedAt: TEST_DATE,
  });
}

suite("Catalogue articles — intégration SQL éphémère", () => {
  beforeAll(async () => {
    if (!process.env.DATABASE_URL)
      throw new Error("MANUS_WEBDEV_TEST_ACTIVE=1 exige DATABASE_URL.");
    db = (await getDb())!;
    if (!db) throw new Error("La base éphémère est indisponible.");
    const [articles, accounts, installation, records, audits] =
      await Promise.all([
        db.select().from(akwArticles),
        db.select().from(akwAccounts),
        db.select().from(akwInstallation),
        db.select().from(akwRecords),
        db.select().from(akwAudit),
      ]);
    if (
      articles.length ||
      accounts.length ||
      installation.length ||
      records.length ||
      audits.length
    )
      throw new Error(
        "Garde de sécurité: base non vide; aucun seed catalogue écrit."
      );
    seedsAllowed = true;
  });

  beforeEach(seed);
  afterEach(cleanup);
  afterAll(async () => {
    if (db && seedsAllowed) await cleanup();
    const client = (db as unknown as { $client?: { end?: () => unknown } })
      ?.$client;
    if (client?.end) await client.end();
  });

  it("crée avec des valeurs par défaut et liste pour les comptes authentifiés", async () => {
    const created = await caller("operations").catalog.save({
      data: { name: "Article A" },
    });
    expect(created.reference).toMatch(/^ART-/);
    expect(created.data).toMatchObject({
      category: "",
      unit: "",
      buyPrice: null,
      sellPrice: null,
      notes: "",
    });
    expect(await caller("lecture").catalog.list({})).toHaveLength(1);
    await expect(
      appRouter
        .createCaller({ ...context("finance"), account: null })
        .catalog.list({})
    ).rejects.toMatchObject({ code: "UNAUTHORIZED" });
  });

  it.skip("refuse les champs inconnus, les prix non entiers et les chaînes hors limites", async () => {
    await expect(
      caller("operations").catalog.save({
        data: { ...articleData("Article"), unknown: "nope" },
      } as never)
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });
    await expect(
      caller("operations").catalog.save({
        data: { ...articleData("Article"), buyPrice: 1.5 },
      })
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });
    await expect(
      caller("operations").catalog.save({ data: { ...articleData(" ") } })
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });
  });

  it("applique le CAS lors de deux modifications concurrentes", async () => {
    const created = await caller("operations").catalog.save({
      data: articleData("Initial"),
    });
    const results = await Promise.allSettled([
      caller("operations").catalog.save({
        id: created.id,
        version: created.version,
        data: articleData("A"),
      }),
      caller("operations").catalog.save({
        id: created.id,
        version: created.version,
        data: articleData("B"),
      }),
    ]);
    expect(
      results.filter(result => result.status === "fulfilled")
    ).toHaveLength(1);
    expect(results.find(result => result.status === "rejected")).toMatchObject({
      reason: { code: "CONFLICT" },
    });
    expect(
      (
        await db
          .select()
          .from(akwArticles)
          .where(eq(akwArticles.id, created.id))
      )[0]?.version
    ).toBe(2);
  });

  it("réserve l’archivage au principal et préserve akw_records", async () => {
    const created = await caller("finance").catalog.save({
      data: articleData("À archiver"),
    });
    for (const role of ["operations", "finance", "lecture"] as const)
      await expect(
        caller(role).catalog.archive({
          id: created.id,
          version: created.version,
        })
      ).rejects.toMatchObject({ code: "FORBIDDEN" });
    const before = await db
      .select()
      .from(akwRecords)
      .where(eq(akwRecords.id, RECORD_ID));
    await caller("principal").catalog.archive({
      id: created.id,
      version: created.version,
    });
    expect(
      (
        await db
          .select()
          .from(akwArticles)
          .where(eq(akwArticles.id, created.id))
      )[0]?.archived
    ).toBe(true);
    expect(
      await db.select().from(akwRecords).where(eq(akwRecords.id, RECORD_ID))
    ).toEqual(before);
    expect(
      (await db.select().from(akwAudit))
        .filter(row => row.recordId === created.id)
        .map(row => row.action)
    ).toEqual(["Création", "Archivage"]);
  });
});
