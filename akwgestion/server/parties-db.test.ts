import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
} from "vitest";
import { and, eq, inArray } from "drizzle-orm";
import { appRouter } from "./routers";
import type { TrpcContext } from "./_core/context";
import { getDb } from "./db";
import { akwAudit, akwRecords } from "../drizzle/akwSchema";
import { akwAccounts, akwInstallation } from "../drizzle/authSchema";
import { akwClients, akwSuppliers } from "../drizzle/partySchema";
import type { AccountView, AkwRole } from "../shared/akw";
import type { PartyType } from "../shared/parties";

const ACTIVE = process.env.MANUS_WEBDEV_TEST_ACTIVE === "1";
const suite = ACTIVE ? describe : describe.skip;
const ACCOUNT_IDS = {
  principal: 720001,
  operations: 720002,
  finance: 720003,
} as const;
const RECORD_ID = "20000000-0000-4000-8000-000000000001";
const PARTY_IDS = {
  client: "20000000-0000-4000-8000-000000000011",
  supplier: "20000000-0000-4000-8000-000000000012",
} as const;
const TEST_DATE = new Date("2026-12-14T12:00:00.000Z");

let db: NonNullable<Awaited<ReturnType<typeof getDb>>>;
let seedsAllowed = false;

function account(role: AkwRole): AccountView {
  const details = {
    principal: {
      id: ACCOUNT_IDS.principal,
      name: "Principal parties",
      email: "principal-parties@example.invalid",
    },
    operations: {
      id: ACCOUNT_IDS.operations,
      name: "Opérations parties",
      email: "operations-parties@example.invalid",
    },
    finance: {
      id: ACCOUNT_IDS.finance,
      name: "Finance parties",
      email: "finance-parties@example.invalid",
    },
    lecture: {
      id: 720004,
      name: "Lecture parties",
      email: "lecture-parties@example.invalid",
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

const partyData = (name: string) => ({
  name,
  contactName: "Contact",
  email: "contact@example.invalid",
  phone: "0102030405",
  address: "1 rue du Test",
  taxId: "FR123",
  notes: "Note de test",
});

async function cleanup() {
  if (!seedsAllowed) return;
  await db.delete(akwClients);
  await db.delete(akwSuppliers);
  await db.delete(akwAudit);
  await db.delete(akwRecords).where(eq(akwRecords.id, RECORD_ID));
  await db
    .delete(akwAccounts)
    .where(inArray(akwAccounts.id, Object.values(ACCOUNT_IDS)));
  await db.delete(akwInstallation).where(eq(akwInstallation.id, 1));
}

async function seedAccountsAndRecord() {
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
    reference: "AFF-PARTY-TEST",
    data: { date: "2026-12-14", client: "Conservation" },
    version: 1,
    archived: false,
    createdBy: ACCOUNT_IDS.operations,
    updatedBy: ACCOUNT_IDS.operations,
    createdAt: TEST_DATE,
    updatedAt: TEST_DATE,
  });
}

async function party(type: PartyType, id?: string) {
  const table = type === "client" ? akwClients : akwSuppliers;
  const targetId = id ?? PARTY_IDS[type];
  const rows = await db
    .select()
    .from(table)
    .where(eq(table.id, targetId))
    .limit(1);
  return rows[0];
}

suite("Parties — intégration SQL éphémère", () => {
  beforeAll(async () => {
    if (!process.env.DATABASE_URL)
      throw new Error("MANUS_WEBDEV_TEST_ACTIVE=1 exige DATABASE_URL.");
    db = (await getDb())!;
    if (!db) throw new Error("La base éphémère est indisponible.");
    const [clients, suppliers, accounts, installation, records, audits] =
      await Promise.all([
        db.select().from(akwClients),
        db.select().from(akwSuppliers),
        db.select().from(akwAccounts),
        db.select().from(akwInstallation),
        db.select().from(akwRecords),
        db.select().from(akwAudit),
      ]);
    if (
      clients.length ||
      suppliers.length ||
      accounts.length ||
      installation.length ||
      records.length ||
      audits.length
    )
      throw new Error(
        "Garde de sécurité: base non vide; aucun seed parties écrit."
      );
    seedsAllowed = true;
  });

  beforeEach(seedAccountsAndRecord);
  afterEach(cleanup);
  afterAll(async () => {
    if (db && seedsAllowed) await cleanup();
    const client = (db as unknown as { $client?: { end?: () => unknown } })
      ?.$client;
    if (client?.end) await client.end();
  });

  it("sépare les clients et fournisseurs, même avec le même nom, et liste pour tous les comptes authentifiés", async () => {
    const client = await caller("operations").parties.save({
      type: "client",
      data: partyData("Société commune"),
    });
    const supplier = await caller("finance").parties.save({
      type: "supplier",
      data: partyData("Société commune"),
    });
    expect(client.reference).toMatch(/^CLI-/);
    expect(supplier.reference).toMatch(/^FOU-/);
    expect(
      await caller("lecture").parties.list({ type: "client" })
    ).toHaveLength(1);
    expect(
      await caller("finance").parties.list({ type: "supplier" })
    ).toHaveLength(1);
    await expect(
      appRouter
        .createCaller({ ...context("operations"), account: null })
        .parties.list({ type: "client" })
    ).rejects.toMatchObject({ code: "UNAUTHORIZED" });
  });

  it("refuse les champs inconnus et les données invalides", async () => {
    await expect(
      caller("operations").parties.save({
        type: "client",
        data: { ...partyData("Valide"), unexpected: "nope" },
      } as never)
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });
    await expect(
      caller("operations").parties.save({
        type: "client",
        data: { ...partyData("Valide"), email: "not-an-email" },
      })
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });
    await expect(
      caller("operations").parties.save({
        type: "client",
        data: { ...partyData(" ") },
      })
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });
  });

  it("applique le CAS lors de deux modifications concurrentes", async () => {
    const created = await caller("operations").parties.save({
      type: "client",
      data: partyData("Initial"),
    });
    const results = await Promise.allSettled([
      caller("operations").parties.save({
        type: "client",
        id: created.id,
        version: created.version,
        data: partyData("A"),
      }),
      caller("operations").parties.save({
        type: "client",
        id: created.id,
        version: created.version,
        data: partyData("B"),
      }),
    ]);
    expect(
      results.filter(result => result.status === "fulfilled")
    ).toHaveLength(1);
    expect(results.find(result => result.status === "rejected")).toMatchObject({
      reason: { code: "CONFLICT" },
    });
    expect((await party("client", created.id))?.version).toBe(2);
  });

  it("réserve l’archivage au principal et ne modifie pas akw_records", async () => {
    const created = await caller("operations").parties.save({
      type: "client",
      data: partyData("À archiver"),
    });
    for (const role of ["operations", "finance", "lecture"] as const)
      await expect(
        caller(role).parties.archive({
          type: "client",
          id: created.id,
          version: created.version,
        })
      ).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(
      appRouter
        .createCaller({ ...context("operations"), account: null })
        .parties.archive({
          type: "client",
          id: created.id,
          version: created.version,
        })
    ).rejects.toMatchObject({ code: "UNAUTHORIZED" });
    const before = await db
      .select()
      .from(akwRecords)
      .where(eq(akwRecords.id, RECORD_ID));
    await caller("principal").parties.archive({
      type: "client",
      id: created.id,
      version: created.version,
    });
    expect((await party("client", created.id))?.archived).toBe(true);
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
